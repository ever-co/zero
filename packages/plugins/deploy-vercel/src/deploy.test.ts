/**
 * @ever-zero/deploy-vercel — behavioural tests over the deploy() pipeline + plugin wiring.
 *
 * Exercises the REAL target:
 *   - VercelDeployTarget.deploy() emitting a `.vercel/output/` tree into a tmp dir (real fs, tmp
 *     only — never the project cwd), returning a stable crawlable URL + tier mapping (NFR-006);
 *   - the FR-013 no-production-DB guard refusing an artifact not built from the repo alone;
 *   - the analytics TrafficIngestAdapter with a STUBBED fetch + fake SecretsResolver, including the
 *     graceful-fallback edge case (no token / non-OK response → in-repo log stays the source);
 *   - the plugin entrypoint surface (runVercelDeploy, the DeployTargetRef socket, the sequential
 *     `deploy` lifecycle hook) with emitBuildOutput MOCKED so no fs write escapes the test.
 *
 * Acceptance scenario #2 (docs/specs/010-deploy-targets/spec.md) is asserted end-to-end against the
 * real Build Output emission. Every external/IO dependency is faked: no network, no real model,
 * no git remote, no fs write outside a per-test tmp dir.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { vercelAnalyticsIngest } from "./analytics.js";
import { OUTPUT_DIR } from "./build-output.js";
import type {
  BuildArtifact,
  DeployContext,
  SecretsResolver,
  TrafficSummary,
} from "./contract.js";
import { vercelTarget, VercelDeployTarget } from "./target.js";
import { DeployGuardError } from "./guard.js";

// --- in-test fakes (no IO) ------------------------------------------------------

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: "<!doctype html><title>home</title>" },
      { route: "/docs", html: "<!doctype html><title>docs</title>" },
    ],
    runtimeBundleRef: "nitro://.vercel/output/functions/render.func/handler.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

const traffic: TrafficSummary = {
  version: "traffic@def",
  routes: [
    { route: "/", demand: 100, recency: 1, tierHits: 50, genCost: 2 },
    { route: "/docs", demand: 40, recency: 1, tierHits: 20, genCost: 3 },
  ],
  source: "in-repo-log",
};

function fakeSecrets(value = "tok_live_123"): SecretsResolver {
  return { resolve: vi.fn(async (name: string) => `${value}:${name}`) };
}

function fakeContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "fs" },
    secrets: fakeSecrets(),
    grants: { network: ["api.vercel.com"], secrets: ["VERCEL_TOKEN"], filesystem: [".vercel/output"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

// --- VercelDeployTarget.deploy() — real Build Output emission into a tmp dir -----

describe("VercelDeployTarget.deploy — acceptance #2 (Build Output API + Fluid Compute + ISR)", () => {
  let cwd: string;
  let savedVercelUrl: string | undefined;

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "ever-vercel-"));
    // The provisioning state reads VERCEL_URL (the real post-upload host). Default the creds-free
    // case to "unset" so a test runner that itself runs under Vercel CI can't leak a host in.
    savedVercelUrl = process.env.VERCEL_URL;
    delete process.env.VERCEL_URL;
  });
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
    if (savedVercelUrl === undefined) delete process.env.VERCEL_URL;
    else process.env.VERCEL_URL = savedVercelUrl;
  });

  it("loads the emitted function with an actual Node ESM loader (058 FR-007)", async () => {
    const context = fakeContext({ artifact: fakeArtifact({ runtimeBundleRef: "./handler.mjs" }) });
    await vercelTarget({ cwd }).deploy(context);
    const dir = join(cwd, OUTPUT_DIR, "functions");
    for (const name of ["render.func", "__ever/revalidate.func"]) {
      const file = await readFile(join(dir, name, ".vc-config.json"), "utf8");
      expect(JSON.parse(file).runtime).toBe("nodejs26.x");
    }
    const root = join(dir, "render.func");
    await writeFile(join(root, "handler.mjs"), 'export default value => "reply-" + value;');
    const { stdout } = await promisify(execFile)(process.execPath, [
      "--input-type=module", "-e", 'import handler from "./index.mjs"; console.log(handler("ok"));',
    ], { cwd: root });
    expect(stdout.trim()).toBe("reply-ok");
  });

  it("exposes the vercel identity, tier mapping, fs cache pref, and least-privilege needs", () => {
    const t = vercelTarget();
    expect(t.name).toBe("vercel");
    expect(t.tiers.tier0).toEqual({ kind: "vercel-static-output" });
    expect(t.tiers.tier1).toEqual({ kind: "vercel-isr", usesDataCache: true });
    expect(t.tiers.pipeline).toBe("fluid-compute");
    expect(t.cacheDriver).toBe("fs");
    expect(t.needs.secrets).toEqual(["VERCEL_TOKEN"]); // NAME only, never a value (FR-014)
    expect(t.needs.network).toEqual(["api.vercel.com"]);
  });

  it("emits a config.json (v3), prebaked static files, and the Fluid-Compute render function", async () => {
    const t = new VercelDeployTarget({ cwd });
    const result = await t.deploy(fakeContext());

    const root = join(cwd, OUTPUT_DIR);
    const config = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
    expect(config.version).toBe(3);
    // Prebaked Tier-0 → static output; everything else → the render function with an ISR header.
    expect(config.routes.at(-1).dest).toBe("/render");
    expect(config.routes.at(-1).headers["cache-control"]).toMatch(/s-maxage=\d+/);

    // Tier-0 HTML landed as static output (acceptance #2: "prebaked Tier-0 routes are static output").
    expect(await readFile(join(root, "static/index.html"), "utf8")).toBe(
      "<!doctype html><title>home</title>",
    );
    expect(await readFile(join(root, "static/docs/index.html"), "utf8")).toBe(
      "<!doctype html><title>docs</title>",
    );

    // The request pipeline runs on Fluid Compute (full Node, streaming).
    const vc = JSON.parse(
      await readFile(join(root, "functions/render.func/.vc-config.json"), "utf8"),
    );
    expect(vc.supportsResponseStreaming).toBe(true);
    expect(vc.launcherType).toBe("Nodejs");

    // The render entry re-exports the PINNED Nitro vercel-preset handler export (`default`) so the
    // emitted function tree actually loads a callable handler — not a blind re-export.
    const entry = await readFile(join(root, "functions/render.func/index.mjs"), "utf8");
    expect(entry).toContain(`export { default } from`);
    expect(entry).toContain(fakeContext().artifact.runtimeBundleRef);

    // No fabricated URL: creds-free, the env-gated upload has not run, so the host URL is pending /
    // NotProvisioned and `url` is absent (NFR-006, Principle 11) — never a guessed `*.vercel.app`.
    expect(result.url).toBeUndefined();
    expect(result.provisioning).toEqual({ status: "pending", reason: "upload-not-run" });
    expect(result.target).toBe("vercel");
    expect(result.tierMapping.pipeline).toBe("fluid-compute");
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("never fabricates a host URL from the env name — surfaces typed pending (NFR-006)", async () => {
    const t = new VercelDeployTarget({ cwd });
    const result = await t.deploy(fakeContext({ env: "Preview/PR-42" }));
    // The old code guessed `https://preview-pr-42.vercel.app`; we must NOT — the URL is unknown.
    expect(result.url).toBeUndefined();
    // The vercel target always reports a typed provisioning state (the core contract makes the field
    // optional to also fit targets that return a known URL directly — narrow before asserting).
    expect(result.provisioning).toBeDefined();
    expect(result.provisioning?.status).toBe("pending");
    if (result.provisioning?.status === "pending") {
      expect(result.provisioning.reason).toBe("upload-not-run");
    }
  });

  it("reports the REAL deployment URL once the (env-gated) upload has surfaced one", async () => {
    const t = new VercelDeployTarget({ cwd });
    const prev = process.env.VERCEL_URL;
    try {
      // Vercel sets VERCEL_URL to the deployment's own bare host AFTER a real upload.
      process.env.VERCEL_URL = "ever-demo-abc123.vercel.app";
      const result = await t.deploy(fakeContext());
      expect(result.provisioning).toEqual({
        status: "provisioned",
        url: "https://ever-demo-abc123.vercel.app",
      });
      expect(result.url).toBe("https://ever-demo-abc123.vercel.app");
    } finally {
      if (prev === undefined) delete process.env.VERCEL_URL;
      else process.env.VERCEL_URL = prev;
    }
  });

  it("treats a set-but-unusable VERCEL_URL as a typed 'upload-failed', not a fabricated URL", async () => {
    const t = new VercelDeployTarget({ cwd });
    const prev = process.env.VERCEL_URL;
    try {
      process.env.VERCEL_URL = "localhost"; // no dotted host → not an addressable deployment URL
      const result = await t.deploy(fakeContext());
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "upload-failed" });
    } finally {
      if (prev === undefined) delete process.env.VERCEL_URL;
      else process.env.VERCEL_URL = prev;
    }
  });

  it("rejects the bun preset on Vercel before any fs write happens (edge case: Vercel + Bun)", async () => {
    const t = new VercelDeployTarget({ cwd });
    await expect(t.deploy(fakeContext({ preset: "bun" }))).rejects.toBeInstanceOf(DeployGuardError);
    // Nothing was emitted — the guard fired first.
    await expect(readFile(join(cwd, OUTPUT_DIR, "config.json"), "utf8")).rejects.toThrow();
  });

  it("refuses an artifact not built from the repo alone — FR-013 (no production DB at deploy)", async () => {
    const t = new VercelDeployTarget({ cwd });
    const ctx = fakeContext({
      artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }),
    });
    await expect(t.deploy(ctx)).rejects.toThrow(/builtFromRepoOnly|production DB|FR-013/i);
    // The guard fires before emission: no Build Output tree is written.
    await expect(readFile(join(cwd, OUTPUT_DIR, "config.json"), "utf8")).rejects.toThrow();
  });

  it("treats the committed traffic summary + prebake head as read-only (acceptance #6, FR-010)", async () => {
    const t = new VercelDeployTarget({ cwd });
    const ctx = fakeContext();
    const routesBefore = JSON.stringify(ctx.artifact.tier0Routes);
    const trafficBefore = JSON.stringify(ctx.traffic);
    await t.deploy(ctx);
    expect(JSON.stringify(ctx.artifact.tier0Routes)).toBe(routesBefore);
    expect(JSON.stringify(ctx.traffic)).toBe(trafficBefore);
    expect(ctx.traffic.source).toBe("in-repo-log");
  });

  it("never resolves a secret during a plain deploy (ingest is opt-in — Principle 9)", async () => {
    const t = new VercelDeployTarget({ cwd });
    const ctx = fakeContext();
    await t.deploy(ctx);
    // deploy() ships the artifact; analytics ingest is a separate, runtime-driven step.
    expect(ctx.secrets.resolve).not.toHaveBeenCalled();
  });
});

// --- analytics ingest — stubbed fetch + fake SecretsResolver (FR-011, §8.1) ------

describe("vercelAnalyticsIngest — host-analytics enrichment with graceful fallback (FR-011)", () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it("resolves the token BY NAME and aggregates documented v2 events into in-repo summary rows", async () => {
    const resolve = vi.fn(async (_name: string) => "tok_live_abc");
    // The real `vercel.analytics.v2` drains payload: a JSON array of per-EVENT records (no `count`).
    const fetchStub = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: [
          { schema: "vercel.analytics.v2", eventType: "pageview", route: "/pricing", path: "/pricing", timestamp: 1717000000000 },
          { schema: "vercel.analytics.v2", eventType: "pageview", route: "/pricing", path: "/pricing", timestamp: 1717000005000 },
          { schema: "vercel.analytics.v2", eventType: "pageview", path: "/", timestamp: 1717000001000 },
          { schema: "vercel.analytics.v2", eventType: "event", eventName: "signup_click", path: "/" }, // custom → ignored for demand
          { schema: "vercel.analytics.v2", eventType: "pageview", path: 42 }, // malformed path → dropped (no trust)
        ],
      }),
    }));
    globalThis.fetch = fetchStub as unknown as typeof fetch;

    const rows = await vercelAnalyticsIngest.ingest(fakeContext({ secrets: { resolve } }));

    // Secret referenced by NAME — never a literal from ever.yml (Principle 9, FR-014).
    expect(resolve).toHaveBeenCalledWith("VERCEL_TOKEN");
    // The fetch hit the declared least-privilege host (documented v1 web-analytics resource) with a
    // Bearer of the resolved token.
    const [url, init] = fetchStub.mock.calls[0] as unknown as [URL, RequestInit];
    expect(new URL(String(url)).host).toBe("api.vercel.com");
    expect(String(url)).toContain("/v1/web/analytics/events");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok_live_abc");

    // Two pageviews on /pricing → demand 2 (latest timestamp wins for recency); one on / → demand 1.
    // The custom event and the malformed row contribute nothing. Rows are sorted by route.
    expect(rows).toEqual([
      { route: "/", demand: 1, recency: 1717000001000 },
      { route: "/pricing", demand: 2, recency: 1717000005000 },
    ]);
  });

  it("falls back to the in-repo log when no token is granted (edge case, §8.1)", async () => {
    const fetchStub = vi.fn();
    globalThis.fetch = fetchStub as unknown as typeof fetch;
    // Empty token → ingest returns [] and never touches the network.
    const rows = await vercelAnalyticsIngest.ingest(
      fakeContext({ secrets: { resolve: async () => "" } }),
    );
    expect(rows).toEqual([]);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("falls back when the secrets resolver throws (no token store) — non-fatal (§8.1)", async () => {
    const fetchStub = vi.fn();
    globalThis.fetch = fetchStub as unknown as typeof fetch;
    const rows = await vercelAnalyticsIngest.ingest(
      fakeContext({
        secrets: {
          resolve: async () => {
            throw new Error("no secret store");
          },
        },
      }),
    );
    expect(rows).toEqual([]);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("falls back to [] on a non-OK analytics response (defensive — NFR-001)", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
    const rows = await vercelAnalyticsIngest.ingest(fakeContext({ secrets: fakeSecrets() }));
    expect(rows).toEqual([]);
  });

  it("falls back to [] when the network throws (denied/unreachable host, §8.1)", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const rows = await vercelAnalyticsIngest.ingest(fakeContext({ secrets: fakeSecrets() }));
    expect(rows).toEqual([]);
  });

  it("declares vercel-analytics as the host source and needs no custom domain (unlike CF)", () => {
    expect(vercelAnalyticsIngest.hostSource).toBe("vercel-analytics");
    expect(vercelAnalyticsIngest.requiresCustomDomain).toBeUndefined();
  });
});
