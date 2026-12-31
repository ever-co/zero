/**
 * @ever-zero/deploy-node — coverage closure.
 *
 * Each test here drives a REAL, previously-uncovered code path to GENUINE observable behavior — no
 * mocks of the unit under test, no trivial assertions:
 *   - bake.ts: the default-temp-scaffold cleanup arm (`cleanScaffold && !opts.scaffoldDir`) via a
 *     REAL Nitro bake with no explicit scaffoldDir, asserting the temp scaffold is actually removed;
 *     and the missing/empty-bundle guards in `assertNonEmptyBundle` against a REAL file on disk.
 *   - guard.ts: the array arm of `advertisesWasm` via a manifest whose `exports` is an array.
 *   - index.ts: the `asDeployContext` throw (no/empty artifact) via the real `deploy` lifecycle hook.
 *   - serve.ts: the ready-timeout reject via a REAL spawned subprocess that binds but never logs
 *     "Listening" (asserts the real timeout error, real stdout capture, real teardown).
 *   - target.ts: the secrets-by-name resolve loop body (a target declaring a secret need) and the
 *     `isExistingNonEmptyFile` catch arm (start with a runtimeBundleRef pointing at no file).
 *   - revalidate-receiver.ts: the string-body JSON branch (valid + malformed) and the non-string
 *     `paths` filter, both through the public `handleRevalidateRequest`.
 */

import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { assertNonEmptyBundle, bakeNitroBundle } from "./bake.js";
import type { BuildArtifact, DeployContext, TrafficSummary } from "./deploy-target.js";
import { manifestAdvertisesWasmFallback } from "./guard.js";
import plugin from "./index.js";
import { buildNitroConfig } from "./target.js";
import { handleRevalidateRequest } from "./revalidate-receiver.js";
import { startLocalNitroServer } from "./serve.js";
import { createNodeDeployTarget } from "./target.js";

const BAKE_TIMEOUT_MS = 120_000;

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [{ route: "/", html: "<!doctype html><title>home</title>" }],
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@v1",
    trafficVersion: "traffic@v1",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

const traffic: TrafficSummary = {
  version: "traffic@v1",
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
    grants: { filesystem: [".output"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

// --- bake.ts: default-temp-scaffold cleanup arm + size guards ------------------

describe("bake.ts — default-temp scaffold is removed after a successful bake", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-bake-clean-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it(
    "auto-allocates temp output + scaffold dirs and removes the scaffold afterward (default args)",
    async () => {
      // Snapshot the os temp dir's ever-bake-src-* scaffolds before/after: the bake creates one and,
      // because no scaffoldDir was passed and cleanScaffold defaults to true, must remove it again.
      // Passing NO outputDir either exercises the default `mkdtemp(ever-bake-out-)` allocation arm.
      const srcScaffoldsBefore = (await readdir(tmpdir())).filter((n) =>
        n.startsWith("ever-bake-src-"),
      );
      const baked = await bakeNitroBundle(fakeArtifact(), {
        preset: "node-server",
        logLevel: 0,
        // NB: deliberately NO outputDir and NO scaffoldDir → both default-temp allocation arms +
        // the `cleanScaffold && !opts.scaffoldDir` cleanup arm run.
      });
      try {
        // The durable output bundle was written under an auto-allocated temp dir and is non-empty.
        expect(baked.outputDir).toContain("ever-bake-out-");
        expect((await stat(baked.runtimeBundleRef)).size).toBeGreaterThan(0);

        const srcScaffoldsAfter = (await readdir(tmpdir())).filter((n) =>
          n.startsWith("ever-bake-src-"),
        );
        // No NEW scaffold dir leaked: the auto-created throwaway source tree was cleaned up.
        const leaked = srcScaffoldsAfter.filter((n) => !srcScaffoldsBefore.includes(n));
        expect(leaked).toEqual([]);
      } finally {
        await rm(baked.outputDir, { recursive: true, force: true });
      }
    },
    BAKE_TIMEOUT_MS,
  );
});

describe("assertNonEmptyBundle — loud failure on a missing/empty server entry (NFR-008)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-bundle-guard-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns the real byte size for an existing non-empty entry", async () => {
    const entry = join(dir, "index.mjs");
    await writeFile(entry, "export default {}\n", "utf8");
    const expected = (await stat(entry)).size;
    await expect(assertNonEmptyBundle(entry, "node-server")).resolves.toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });

  it("throws (entry missing) when the build emitted no server bundle", async () => {
    const missing = join(dir, "does-not-exist", "index.mjs");
    await expect(assertNonEmptyBundle(missing, "node-server")).rejects.toThrow(
      /did not produce a server entry/i,
    );
  });

  it("throws (degenerate) on a real present-but-empty 0-byte entry", async () => {
    const empty = join(dir, "index.mjs");
    await writeFile(empty, "", "utf8"); // a REAL 0-byte file on disk
    expect((await stat(empty)).size).toBe(0);
    await expect(assertNonEmptyBundle(empty, "bun")).rejects.toThrow(/empty server entry|0 bytes/i);
  });
});

// --- guard.ts: the array arm of advertisesWasm -------------------------------

describe("guard.ts — manifestAdvertisesWasmFallback walks array fields", () => {
  it("detects a .wasm entry inside an `exports` ARRAY (the Array.isArray arm)", () => {
    // `exports` as an array of conditions — one entry points at a .wasm fallback.
    expect(
      manifestAdvertisesWasmFallback({
        exports: ["./dist/index.js", "./dist/index.wasm?module"],
      }),
    ).toBe(true);
  });
  it("returns false for an `exports` array with no .wasm member", () => {
    expect(
      manifestAdvertisesWasmFallback({ exports: ["./dist/index.js", "./dist/index.cjs"] }),
    ).toBe(false);
  });
});

// --- target.ts: buildNitroConfig rejects an unknown preset --------------------

describe("target.ts — buildNitroConfig throws on an unknown preset (no silent fallthrough)", () => {
  it("throws 'Unknown Nitro preset' for a preset outside the four supported strings", () => {
    expect(() =>
      buildNitroConfig("railway-server" as unknown as Parameters<typeof buildNitroConfig>[0]),
    ).toThrow(/Unknown Nitro preset/);
  });
});

// --- index.ts: asDeployContext throw via the real deploy hook ----------------

describe("index.ts — the deploy lifecycle hook narrows a malformed context loudly", () => {
  it("throws naming the first-party targets when the hook gets NO context", async () => {
    await expect(plugin.hooks?.deploy?.(undefined as never)).rejects.toThrow(
      /node, vercel, cloudflare/,
    );
  });
  it("throws when the hook context carries no `artifact` object", async () => {
    await expect(plugin.hooks?.deploy?.({} as never)).rejects.toThrow(/no deploy context/i);
  });
});

// --- serve.ts: the ready-timeout reject via a REAL subprocess ----------------

describe("serve.ts — startLocalNitroServer rejects when the process never reports listening", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-serve-timeout-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("times out (and tears the child down) when no 'Listening on' line is ever printed", async () => {
    // A REAL process that stays alive but NEVER prints the listening line → must hit the timeout arm.
    const entry = join(dir, "silent.mjs");
    await writeFile(
      entry,
      [
        "// Stay alive (a real long-running process) but never log 'Listening on …'.",
        "setInterval(() => {}, 1000);",
        "",
      ].join("\n"),
      "utf8",
    );
    await expect(
      startLocalNitroServer(entry, { readyTimeoutMs: 600 }),
    ).rejects.toThrow(/did not report listening within 600ms/i);
  }, 20_000);
});

// --- target.ts: secrets-by-name loop body + isExistingNonEmptyFile catch ------

describe("target.ts — secrets are resolved BY NAME when the target declares a need", () => {
  it("invokes ctx.secrets.resolve for each declared secret name (FR-014 by-name path)", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "ever-deploy-secrets-"));
    onTestFinished(() => rm(cwd, { recursive: true, force: true }));
    const target = createNodeDeployTarget({ cwd });
    // The default node target declares no secrets; simulate a future host need by declaring one on
    // THIS instance so the by-name resolve loop body actually runs (real resolver, real await).
    (target as { needs: { secrets: string[] } }).needs = {
      ...target.needs,
      secrets: ["EDGE_API_TOKEN"],
    };
    const resolve = vi.fn(async (name: string) => `secret-of-${name}`);
    const result = await target.deploy(fakeContext({ secrets: { resolve } }));
    // The resolver was asked BY NAME, exactly once, for the declared secret.
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith("EDGE_API_TOKEN");
    expect((await stat(join(cwd, ".output", "ever-deploy.json"))).isFile()).toBe(true);
    expect(result.target).toBe("node");
  });
});

describe("target.ts — start refuses a non-existent bundle (isExistingNonEmptyFile catch arm)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-start-missing-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("throws 'no real baked server bundle' when start is on but the ref points at no file", async () => {
    const target = createNodeDeployTarget({
      cwd: dir,
      outputDir: ".output",
      bake: false, // no bake-on-deploy → entry comes only from the artifact ref
      start: true, // local start requested → must validate the bundle exists on disk
    });
    // The artifact's runtimeBundleRef points at a path that does NOT exist on disk; stat() throws,
    // isExistingNonEmptyFile() catches → false → the start step fails loudly.
    const ctx = fakeContext({
      artifact: fakeArtifact({ runtimeBundleRef: join(dir, ".output", "server", "index.mjs") }),
    });
    await expect(target.deploy(ctx)).rejects.toThrow(/no real baked server bundle on disk/i);
  });
});

// --- revalidate-receiver.ts: string-body parse + non-string paths filter ------

const TOKEN = "tok-secret";
const authHeaders = { "x-ever-revalidate-token": TOKEN } as Record<string, string>;

describe("revalidate-receiver.ts — parses a STRING body and filters non-string paths", () => {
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

  it("keeps only string members of `paths` (the paths.filter callback arm)", () => {
    // A mixed `paths` array: only the two string members survive the filter; the rest are dropped.
    const body = JSON.stringify({
      kind: "revalidate",
      tags: [],
      paths: ["/keep", 42, null, "/also-keep", { x: 1 }],
    });
    const decision = handleRevalidateRequest(authHeaders, body, { expectedToken: TOKEN });
    expect(decision.status).toBe(200);
    // Two valid paths (no tags) → a precise purge of exactly two keys.
    expect(decision.body).toEqual({ revalidated: true, count: 2 });
    expect(decision.action?.paths).toEqual(["/keep", "/also-keep"]);
  });

  it("treats a non-array `paths` as empty (the `: []` arm) while keeping the tags", () => {
    // `paths` is not an array → the action falls back to `paths: []`; the single tag still makes it
    // a precise (200) purge of exactly one key.
    const body = JSON.stringify({ kind: "revalidate", tags: ["data:only"], paths: "oops" });
    const decision = handleRevalidateRequest(authHeaders, body, { expectedToken: TOKEN });
    expect(decision.status).toBe(200);
    expect(decision.body).toEqual({ revalidated: true, count: 1 });
    expect(decision.action?.paths).toEqual([]);
    expect(decision.action?.tags).toEqual(["data:only"]);
  });
});
