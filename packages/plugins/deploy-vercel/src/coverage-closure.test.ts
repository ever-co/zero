/**
 * @ever-zero/deploy-vercel — coverage closure.
 *
 * Each test drives a REAL, previously-uncovered code path to GENUINE observable behavior:
 *   - bake.ts: the default-temp-scaffold cleanup arm + the default-temp output arm via a REAL Nitro
 *     `vercel`-preset bake with NO outputDir/scaffoldDir; and the missing/empty-bundle guards in
 *     `assertNonEmptyBundle` against a REAL file on disk.
 *   - analytics.ts: the "existing route had no recency, a later event supplies one" merge arm.
 *   - target.ts: the `readUploadedDeployUrl` catch (an unparseable VERCEL_URL → pending/upload-failed)
 *     via the REAL `deploy()` (which writes a real `.vercel/output/` tree under a temp cwd).
 *   - revalidate-receiver.ts: the string-body JSON branch (valid + malformed) + non-array paths arm.
 *   - build-output.ts: the `normalizeRoute` no-leading-slash arm via `planBuildOutput`.
 */

import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { aggregateAnalyticsEvents } from "./analytics.js";
import { assertNonEmptyBundle, bakeVercelBundle } from "./bake.js";
import { planBuildOutput } from "./build-output.js";
import type { BuildArtifact, DeployContext, TrafficSummary } from "./contract.js";
import { handleRevalidateRequest, REVALIDATE_TOKEN_HEADER } from "./revalidate-receiver.js";
import { VERCEL_TIERS } from "./tiers.js";
import { VERCEL_DEPLOY_URL_ENV, vercelTarget } from "./target.js";

const BAKE_TIMEOUT_MS = 120_000;

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [{ route: "/", html: "<!doctype html><title>home</title>" }],
    runtimeBundleRef: "nitro://.vercel/output/functions/render.func/index.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

const traffic: TrafficSummary = {
  version: "traffic@def",
  routes: [{ route: "/", demand: 10, recency: 1, tierHits: 5, genCost: 2 }],
  source: "in-repo-log",
};

function fakeContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "fs" },
    secrets: { resolve: vi.fn(async (name: string) => `value-of-${name}`) },
    grants: { filesystem: [".vercel/output"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

// --- bake.ts: default-temp arms + size guards --------------------------------

describe("bake.ts — default-temp output + scaffold dirs are allocated and the scaffold is cleaned", () => {
  it(
    "auto-allocates temp dirs (no outputDir/scaffoldDir) and removes the throwaway scaffold",
    async () => {
      // Redirect THIS bake's default temp allocation into a private, test-owned tmp root so the
      // scaffold listing observes only our own bake. Asserting over the shared global tmpdir() is
      // racy: sibling test files (bake.test.ts also calls bakeVercelBundle) run in parallel and leave
      // their own transient `ever-vercel-bake-src-*` dirs in the shared tmp during this test's window.
      // `os.tmpdir()` (used by bake.ts) honors TMPDIR/TEMP/TMP at call time, so a scoped override
      // isolates us while exercising the identical default-temp + cleanup behavior.
      const privateTmp = await mkdtemp(join(tmpdir(), "ever-vercel-bake-priv-"));
      // Snapshot the three temp-root env vars and restore EXACTLY — restoring an originally-absent
      // var by assignment would coerce it to the string "undefined" (then os.tmpdir() → "undefined"),
      // so absent vars must be `delete`d, not reassigned.
      const TMP_KEYS = ["TMPDIR", "TEMP", "TMP"] as const;
      const saved = new Map(TMP_KEYS.map((k) => [k, process.env[k]] as const));
      const restoreTmpEnv = () => {
        for (const k of TMP_KEYS) {
          const v = saved.get(k);
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      };
      for (const k of TMP_KEYS) process.env[k] = privateTmp;
      let baked;
      try {
        baked = await bakeVercelBundle(fakeArtifact(), { logLevel: 0 });
      } finally {
        restoreTmpEnv();
      }
      try {
        expect(baked.outputDir).toContain("ever-vercel-bake-out-");
        expect((await stat(baked.runtimeBundleRef)).size).toBeGreaterThan(0);
        // Only our own bake allocated under the private tmp; its throwaway src scaffold is cleaned
        // (best-effort cleanup arm), leaving just the durable out- tree.
        const leftover = (await readdir(privateTmp)).filter((n) => n.startsWith("ever-vercel-bake-src-"));
        expect(leftover).toEqual([]);
      } finally {
        await rm(baked.outputDir, { recursive: true, force: true });
        await rm(privateTmp, { recursive: true, force: true });
      }
    },
    BAKE_TIMEOUT_MS,
  );
});

describe("assertNonEmptyBundle — loud failure on a missing/empty handler entry (NFR-008)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-vercel-bundle-guard-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns the real byte size for an existing non-empty handler entry", async () => {
    const entry = join(dir, "index.mjs");
    await writeFile(entry, "export default () => new Response('ok')\n", "utf8");
    const expected = (await stat(entry)).size;
    await expect(assertNonEmptyBundle(entry)).resolves.toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });

  it("throws (entry missing) when the build emitted no handler bundle", async () => {
    await expect(assertNonEmptyBundle(join(dir, "nope", "index.mjs"))).rejects.toThrow(
      /did not produce a handler entry/i,
    );
  });

  it("throws (degenerate) on a real present-but-empty 0-byte handler entry", async () => {
    const empty = join(dir, "index.mjs");
    await writeFile(empty, "", "utf8");
    expect((await stat(empty)).size).toBe(0);
    await expect(assertNonEmptyBundle(empty)).rejects.toThrow(/empty handler entry|0 bytes/i);
  });
});

// --- analytics.ts: existing-route recency back-fill arm ----------------------

describe("aggregateAnalyticsEvents — back-fills recency when a later event supplies it", () => {
  it("sets recency from a later timestamped event for a route first seen WITHOUT a timestamp", () => {
    // First event for "/p" has NO timestamp → existing.recency stays undefined; the second event
    // carries a timestamp → the `existing.recency === undefined ? row.recency` arm runs.
    const out = aggregateAnalyticsEvents([
      { route: "/p" }, // no timestamp
      { route: "/p", timestamp: 1700 }, // supplies recency
    ]);
    const row = out.find((r) => r.route === "/p");
    expect(row?.demand).toBe(2);
    expect(row?.recency).toBe(1700);
  });
});

// --- target.ts: readUploadedDeployUrl catch (unparseable VERCEL_URL) ----------

describe("target.ts — an unparseable VERCEL_URL surfaces pending/upload-failed (never fabricated)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-vercel-url-"));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("treats a malformed VERCEL_URL as pending (the new URL() catch arm), not a guessed host", async () => {
    // A VERCEL_URL whose value, even prefixed with https://, fails URL parsing → the catch returns
    // undefined → provisioning is `pending` with reason `upload-failed` (the env var IS set).
    vi.stubEnv(VERCEL_DEPLOY_URL_ENV, "https://exa mple .com:notaport");
    const target = vercelTarget({ cwd: dir });
    const result = await target.deploy(fakeContext());
    expect(result.url).toBeUndefined();
    expect(result.provisioning).toEqual({ status: "pending", reason: "upload-failed" });
  });
});

// --- revalidate-receiver.ts: string-body parse + non-array paths --------------

const TOKEN = "tok-secret";
const authHeaders = { [REVALIDATE_TOKEN_HEADER]: TOKEN } as Record<string, string>;

describe("revalidate-receiver.ts — parses a STRING body and tolerates a non-array paths field", () => {
  it("200 on a valid JSON STRING body (the typeof body === 'string' parse arm)", () => {
    const body = JSON.stringify({ kind: "revalidate", tags: ["data:x"], paths: ["/a"] });
    const decision = handleRevalidateRequest(authHeaders, body, { expectedToken: TOKEN });
    expect(decision.status).toBe(200);
    expect(decision.body).toEqual({ revalidated: true, count: 2 });
  });

  it("400 on a malformed JSON STRING body (parse throws → undefined → empty purge)", () => {
    const decision = handleRevalidateRequest(authHeaders, "{not json", { expectedToken: TOKEN });
    expect(decision.status).toBe(400);
  });

  it("400 on malformed Uint8Array BYTES (the bytes-decode catch arm → undefined)", () => {
    // Raw bytes that do not decode to valid JSON → the `instanceof Uint8Array` parse catch returns
    // undefined → an empty purge → 400 (never throws out of the receiver).
    const bytes = new TextEncoder().encode("\xff not json bytes {");
    const decision = handleRevalidateRequest(authHeaders, bytes, { expectedToken: TOKEN });
    expect(decision.status).toBe(400);
  });

  it("treats a non-array `paths` as empty while keeping the tags (the `: []` arm)", () => {
    const body = JSON.stringify({ kind: "revalidate", tags: ["data:only"], paths: 5 });
    const decision = handleRevalidateRequest(authHeaders, body, { expectedToken: TOKEN });
    expect(decision.status).toBe(200);
    expect(decision.body).toEqual({ revalidated: true, count: 1 });
    expect(decision.action?.paths).toEqual([]);
  });
});

// --- build-output.ts: normalizeRoute no-leading-slash arm ---------------------

describe("build-output.ts — planBuildOutput normalizes a route lacking a leading slash", () => {
  it("prefixes a missing leading slash when building the route src regex", () => {
    // A Tier-0 route given WITHOUT a leading slash → normalizeRoute's `: `/${route}`` arm runs; the
    // emitted route source regex must anchor on the normalized "/about" path.
    const artifact = fakeArtifact({
      tier0Routes: [{ route: "about", html: "<!doctype html><title>about</title>" }],
    });
    const plan = planBuildOutput(artifact, VERCEL_TIERS);
    const serialized = JSON.stringify(plan);
    expect(serialized).toContain("/about");
    expect(serialized).not.toContain('"^about$"');
  });
});
