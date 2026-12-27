/**
 * @ever-zero/deploy-cloudflare — unit + contract tests over the `cloudflare` DeployTarget.
 *
 * Exercises the REAL exported behavior of the package (no network, no live host, no fs writes):
 *   - the tier mapping + cache driver + least-privilege `needs` contract (FR-005, FR-014, §15.3 c),
 *   - `packageWorker` — the pure-assembly core algorithm, incl. the WASM-fallback guard (NFR-008),
 *   - `resolveDeployUrl` — the stable/crawlable host-URL derivation (NFR-006),
 *   - the WASM-fallback selector edge cases (registered / pure-JS / known-NAPI-no-fallback),
 *   - the zone-analytics ingest fallback on `*.workers.dev` and on a custom domain (FR-011, §8.1),
 *   - the no-production-DB-at-deploy invariant (FR-013),
 *   - the plugin entrypoint wiring (provides DeployTargetRef + sequential `deploy` hook, §31/§32),
 *   - acceptance scenario #3 (cloudflare → Worker + Static Assets + Workers KV) and the two
 *     spec edge cases (`*.workers.dev` zone-analytics; native-binary WASM fallback).
 *
 * Every external/IO dependency is faked in-test via small fakes / vi.fn(). The live GraphQL
 * zone-analytics query is REAL and env-gated on `CF_ZONE_ID`: with no zone id (the default test
 * env) it falls back to `[]`; with a zone id set we stub `globalThis.fetch` and assert the real
 * request shape (endpoint, bearer auth, GraphQL body) and that the response normalises correctly.
 * The remaining deferred seam (real wrangler publish) returns a deterministic stub.
 */

import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import plugin, {
  cloudflareTarget,
  CLOUDFLARE_TARGET_NAME,
  CLOUDFLARE_NEEDS,
  CLOUDFLARE_TIERS,
  CLOUDFLARE_CACHE_DRIVER,
  kvMount,
  DEFAULT_KV_BINDING,
  assertNativeBinaryServable,
  selectWasmFallbacks,
  wasmFallbackFor,
  NoWasmFallbackError,
  WASM_FALLBACKS,
  cloudflareTrafficIngest,
  isWorkersDevDomain,
} from "./index.js";
import {
  packageWorker,
  resolveDeployUrl,
  resolveProvisioning,
  createCloudflareDeployTarget,
  CLOUDFLARE_API_HOST,
  CLOUDFLARE_NITRO_PRESET,
  CLOUDFLARE_OUTPUT_DIR,
  CLOUDFLARE_API_TOKEN_ENV,
  CLOUDFLARE_DEPLOY_URL_ENV,
} from "./target.js";
import {
  bakeWorkerArtifact,
  staticPathFor,
  writeCloudflareDeployManifest,
  CLOUDFLARE_DEPLOY_MANIFEST,
  type CloudflareDeployManifest,
} from "./bake-worker.js";
import { KNOWN_NAPI_ONLY_NO_FALLBACK } from "./wasm-fallback.js";
import {
  adaptiveGroupToRow,
  normalizeZoneRow,
  CF_GRAPHQL_ENDPOINT,
  CF_ZONE_ID_ENV,
  ZONE_ANALYTICS_QUERY,
  ZONE_ANALYTICS_SECRET,
} from "./zone-analytics.js";
import { DeployTargetRef } from "@ever-zero/plugin";
import type {
  BuildArtifact,
  DeployContext,
  DeployResult,
  TrafficSummary,
} from "./contract.js";

// A real Nitro `cloudflare-module` bake runs Rollup; give the EMIT tests plenty of headroom.
const BAKE_TIMEOUT_MS = 120_000;

/** Run `fn` inside a fresh temp working directory, restoring the original cwd + cleaning up after. */
async function withTempCwd(fn: () => Promise<void>): Promise<void> {
  const prev = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), "ever-cf-cwd-"));
  process.chdir(dir);
  try {
    await fn();
  } finally {
    process.chdir(prev);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

// --- in-test fakes (no IO) ----------------------------------------------------

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: "<!doctype html><title>home</title>" },
      { route: "/docs", html: "<!doctype html><title>docs</title>" },
    ],
    runtimeBundleRef: "nitro://.output/server/index.mjs",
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

function fakeContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "cf-kv" },
    // A fake SecretsResolver — proves the by-name path without any real secret store.
    secrets: { resolve: vi.fn(async (name: string) => `value-of-${name}`) },
    grants: CLOUDFLARE_NEEDS,
    traffic,
    source: "cli",
    ...overrides,
  };
}

// --- the DeployTarget contract: tiers, cache driver, least-privilege needs -----

describe("cloudflareTarget — contract surface (FR-005, FR-014, §15.3 c)", () => {
  it('exposes the "cloudflare" name and the Worker tier mapping (acceptance #3)', () => {
    expect(cloudflareTarget.name).toBe(CLOUDFLARE_TARGET_NAME);
    expect(cloudflareTarget.name).toBe("cloudflare");
    // Tier-0 → Static Assets, Tier-1 (+ semantic cache) → Workers KV, pipeline → Worker.
    expect(cloudflareTarget.tiers).toEqual({
      tier0: { kind: "cf-static-assets" },
      tier1: { kind: "cf-workers-kv", holdsSemanticCache: true },
      pipeline: "cf-worker",
    });
    expect(cloudflareTarget.tiers).toBe(CLOUDFLARE_TIERS);
  });

  it("prefers the cf-kv unstorage driver per deploy (NFR-003)", () => {
    expect(cloudflareTarget.cacheDriver).toBe("cf-kv");
    expect(CLOUDFLARE_CACHE_DRIVER).toBe("cf-kv");
  });

  it("declares least-privilege needs: api.cloudflare.com + secrets BY NAME only (Principle 9)", () => {
    expect(cloudflareTarget.needs.network).toEqual([CLOUDFLARE_API_HOST]);
    expect(CLOUDFLARE_API_HOST).toBe("api.cloudflare.com");
    // Secrets are NAMES only — never literal values in ever.yml.
    expect(cloudflareTarget.needs.secrets).toEqual([
      "CF_API_TOKEN",
      "CF_ZONE_ANALYTICS_TOKEN",
    ]);
    expect(cloudflareTarget.needs.filesystem).toEqual([".ever/output/cloudflare"]);
  });

  it("wires a zone-analytics ingest adapter that requires a custom domain (FR-011)", () => {
    expect(cloudflareTarget.trafficIngest?.hostSource).toBe("cf-zone-analytics");
    expect(cloudflareTarget.trafficIngest?.requiresCustomDomain).toBe(true);
  });
});

// --- packageWorker: the core pure-assembly algorithm (FR-013, NFR-008) --------

describe("packageWorker — core packaging algorithm", () => {
  it("packages the committed artifact onto the cloudflare-module Nitro preset + KV mount", () => {
    const pkg = packageWorker(fakeArtifact());
    expect(pkg.preset).toBe(CLOUDFLARE_NITRO_PRESET);
    expect(pkg.preset).toBe("cloudflare-module");
    expect(pkg.staticAssetsDir).toBe(".ever/output/cloudflare/assets");
    expect(pkg.kv).toEqual(kvMount());
    expect(pkg.kv.driver).toBe("cloudflareKVBinding");
    expect(pkg.kv.binding).toBe(DEFAULT_KV_BINDING);
  });

  it("carries through tier-0 route count + provenance from the artifact (FR-013)", () => {
    const pkg = packageWorker(
      fakeArtifact({
        tier0Routes: [
          { route: "/", html: "<p/>" },
          { route: "/a", html: "<p/>" },
          { route: "/b", html: "<p/>" },
        ],
        dataVersion: "data@xyz",
        trafficVersion: "traffic@uvw",
      }),
    );
    expect(pkg.tier0RouteCount).toBe(3);
    expect(pkg.dataVersion).toBe("data@xyz");
    expect(pkg.trafficVersion).toBe("traffic@uvw");
  });

  it("runs the WASM-fallback guard over its worker dep closure — oxc-transform is substituted", () => {
    // oxc-transform is the doc-named NAPI case (Appendix L.5); packageWorker must select its WASM build.
    const pkg = packageWorker(fakeArtifact());
    expect(pkg.wasmFallbacks).toEqual([
      {
        dep: "oxc-transform",
        fallback: {
          wasmPackage: "@oxc-project/transform-wasm",
          entry: "@oxc-project/transform-wasm",
        },
      },
    ]);
  });

  it("is pure assembly: it does not mutate the input artifact", () => {
    const artifact = fakeArtifact();
    const before = JSON.stringify(artifact);
    packageWorker(artifact);
    expect(JSON.stringify(artifact)).toBe(before);
  });
});

// --- resolveDeployUrl: stable, crawlable host URL (NFR-006) -------------------

describe("resolveDeployUrl — stable/crawlable host URL (NFR-006), no fabrication", () => {
  it("honors an explicit https URL verbatim (an operator-known host)", () => {
    expect(resolveDeployUrl(fakeContext({ env: "https://app.example.com" }))).toBe(
      "https://app.example.com",
    );
    expect(resolveDeployUrl(fakeContext({ env: "http://app.local:8787" }))).toBe(
      "http://app.local:8787",
    );
  });

  it("https-prefixes a bare custom domain or an operator-supplied *.workers.dev host", () => {
    expect(resolveDeployUrl(fakeContext({ env: "app.example.com" }))).toBe(
      "https://app.example.com",
    );
    expect(resolveDeployUrl(fakeContext({ env: "my-app.workers.dev" }))).toBe(
      "https://my-app.workers.dev",
    );
  });

  it("returns undefined for a bare environment label — it NEVER fabricates a workers.dev host", () => {
    // The real account *.workers.dev subdomain is assigned by Cloudflare at publish time and is NOT
    // derivable from the label. Honest absence over the old `https://<label>.workers.dev` guess.
    expect(resolveDeployUrl(fakeContext({ env: "production" }))).toBeUndefined();
    // A blank env carries no host either → undefined, never a fabricated placeholder URL.
    expect(resolveDeployUrl(fakeContext({ env: "  " }))).toBeUndefined();
    // Specifically: it must not return the previously-fabricated guesses.
    expect(resolveDeployUrl(fakeContext({ env: "production" }))).not.toBe(
      "https://production.workers.dev",
    );
    expect(resolveDeployUrl(fakeContext({ env: "" }))).not.toBe("https://ever.workers.dev");
  });
});

// --- WASM fallback selector: edge cases (NFR-008, spec "native-binary on Workers") -----

describe("WASM-fallback selector (NFR-008, edge case: native-binary on Workers)", () => {
  it("selects a registered WASM fallback (oxc-transform) instead of failing the deploy", () => {
    const fb = assertNativeBinaryServable("cloudflare", "oxc-transform");
    expect(fb).toEqual(WASM_FALLBACKS["oxc-transform"]);
    expect(wasmFallbackFor("oxc-transform")?.wasmPackage).toBe("@oxc-project/transform-wasm");
  });

  it("treats an unknown pure-JS dependency as needing no fallback (returns undefined)", () => {
    // A dep neither registered nor known-NAPI-only is a pure-JS dep: allowed, no substitution.
    expect(assertNativeBinaryServable("cloudflare", "lodash-es")).toBeUndefined();
    expect(wasmFallbackFor("lodash-es")).toBeUndefined();
  });

  it("throws NoWasmFallbackError for a known NAPI-only dep with no WASM build", () => {
    // Drive the hard-failure branch deterministically via the exported registry (no real dep).
    const original = new Set(KNOWN_NAPI_ONLY_NO_FALLBACK);
    (KNOWN_NAPI_ONLY_NO_FALLBACK as Set<string>).add("better-sqlite3");
    try {
      expect(() => assertNativeBinaryServable("cloudflare", "better-sqlite3")).toThrow(
        NoWasmFallbackError,
      );
      expect(() => assertNativeBinaryServable("cloudflare", "better-sqlite3")).toThrow(
        /cannot load on the Cloudflare/i,
      );
      try {
        assertNativeBinaryServable("cloudflare", "better-sqlite3");
      } catch (e) {
        const err = e as NoWasmFallbackError;
        expect(err.code).toBe("CF_NO_WASM_FALLBACK");
        expect(err.dep).toBe("better-sqlite3");
        expect(err.target).toBe("cloudflare");
      }
    } finally {
      // Restore the module-level registry so test order can't leak state.
      (KNOWN_NAPI_ONLY_NO_FALLBACK as Set<string>).clear();
      for (const d of original) (KNOWN_NAPI_ONLY_NO_FALLBACK as Set<string>).add(d);
    }
  });

  it("KNOWN_NAPI_ONLY_NO_FALLBACK is empty by design — no real Worker-closure dep is native-only-no-WASM", () => {
    // The Worker dep closure is just `oxc-transform`, which HAS a registered WASM fallback. There is
    // no dependency in Ever Zero's tree that is native-only with no WASM build, so the honest registry is
    // empty — we never seed speculative names that the project does not actually ship (Principle 11).
    expect(KNOWN_NAPI_ONLY_NO_FALLBACK.size).toBe(0);
    // The one doc-named native case IS covered by a fallback (so it is NOT in the no-fallback set).
    expect(KNOWN_NAPI_ONLY_NO_FALLBACK.has("oxc-transform")).toBe(false);
    expect(wasmFallbackFor("oxc-transform")).toBeDefined();
  });

  it("selectWasmFallbacks returns only the deps that needed substitution", () => {
    const selected = selectWasmFallbacks("cloudflare", [
      "oxc-transform",
      "lodash-es",
      "react",
    ]);
    expect([...selected.keys()]).toEqual(["oxc-transform"]);
    expect(selected.get("oxc-transform")?.entry).toBe("@oxc-project/transform-wasm");
  });
});

// --- kvMount: pure config assembly (no secrets, no IO) ------------------------

describe("kvMount — unstorage cf-kv mount config", () => {
  it("defaults to the EVER_CACHE binding with no base", () => {
    expect(kvMount()).toEqual({ driver: "cloudflareKVBinding", binding: "EVER_CACHE" });
    expect(DEFAULT_KV_BINDING).toBe("EVER_CACHE");
  });

  it("accepts a custom binding and optional base prefix", () => {
    expect(kvMount("MY_KV", "ever:")).toEqual({
      driver: "cloudflareKVBinding",
      binding: "MY_KV",
      base: "ever:",
    });
    // base omitted → the key is simply absent (not set to undefined).
    expect("base" in kvMount("MY_KV")).toBe(false);
  });

  it("rejects an empty/blank binding name (the Worker would bind no KV namespace)", () => {
    expect(() => kvMount("")).toThrow(/non-empty KV binding/i);
    expect(() => kvMount("   ")).toThrow(/non-empty KV binding/i);
  });
});

// --- zone-analytics ingest: the *.workers.dev fallback edge case (FR-011, §8.1) -----

describe("zone-analytics ingest fallback (edge case: *.workers.dev)", () => {
  it("detects *.workers.dev (and the bare workers.dev) as no-zone domains", () => {
    expect(isWorkersDevDomain("my-app.workers.dev")).toBe(true);
    expect(isWorkersDevDomain("workers.dev")).toBe(true);
    expect(isWorkersDevDomain("  app.workers.dev  ")).toBe(true);
    expect(isWorkersDevDomain("app.example.com")).toBe(false);
    expect(isWorkersDevDomain("production")).toBe(false);
  });

  it("falls back to the in-repo log on *.workers.dev: no enrichment, no secret resolved", async () => {
    const resolve = vi.fn(async (name: string) => `value-of-${name}`);
    const ctx = fakeContext({ env: "my-app.workers.dev", secrets: { resolve } });
    const rows = await cloudflareTrafficIngest.ingest(ctx);
    // Zone analytics is unavailable on workers.dev → empty enrichment, committed log stays authority.
    expect(rows).toEqual([]);
    // It must not even reach for the token on workers.dev.
    expect(resolve).not.toHaveBeenCalled();
  });

  it("on a custom domain resolves the zone-analytics token BY NAME, then ingests (FR-011, §9)", async () => {
    const resolve = vi.fn(async (name: string) => `value-of-${name}`);
    const ctx = fakeContext({ env: "app.example.com", secrets: { resolve } });
    const rows = await cloudflareTrafficIngest.ingest(ctx);
    // The token is resolved by NAME (never read from ever.yml).
    expect(resolve).toHaveBeenCalledWith(ZONE_ANALYTICS_SECRET);
    expect(ZONE_ANALYTICS_SECRET).toBe("CF_ZONE_ANALYTICS_TOKEN");
    // With no CF_ZONE_ID configured (the default test env) the live query is skipped and the
    // committed in-repo log stays the authority (§8.1) → no enrichment rows.
    expect(rows).toEqual([]);
  });

  it("falls back gracefully when no zone-analytics token is granted on a custom domain", async () => {
    const resolve = vi.fn(async () => {
      throw new Error("secret not granted");
    });
    const ctx = fakeContext({ env: "app.example.com", secrets: { resolve } });
    // A missing token must not crash the deploy — the in-repo log remains the authority (§8.1).
    await expect(cloudflareTrafficIngest.ingest(ctx)).resolves.toEqual([]);
  });

  it("normalizeZoneRow maps only host-attested fields (demand/recency/route), never tierHits/genCost", () => {
    const out = normalizeZoneRow({
      dimensions: { requestPath: "/pricing" },
      count: 42,
      lastSeen: "2026-06-01T00:00:00.000Z",
    });
    expect(out.route).toBe("/pricing");
    expect(out.demand).toBe(42);
    expect(out.recency).toBe(Date.parse("2026-06-01T00:00:00.000Z"));
    // Ever Zero-internal fields are owned by the runtime — the host adapter must never fabricate them.
    expect(out.tierHits).toBeUndefined();
    expect(out.genCost).toBeUndefined();
  });

  it("normalizeZoneRow drops fields the host did not provide (and a bad timestamp)", () => {
    expect(normalizeZoneRow({ dimensions: {} })).toEqual({});
    expect(normalizeZoneRow({ dimensions: { requestPath: "/x" }, lastSeen: "not-a-date" })).toEqual(
      { route: "/x" },
    );
  });

  it("adaptiveGroupToRow maps a GraphQL group onto the raw CfZoneAnalyticsRow shape", () => {
    expect(
      adaptiveGroupToRow({
        count: 12,
        dimensions: { clientRequestPath: "/pricing" },
        max: { datetime: "2026-06-01T00:00:00Z" },
      }),
    ).toEqual({
      dimensions: { requestPath: "/pricing" },
      count: 12,
      lastSeen: "2026-06-01T00:00:00Z",
    });
    // Missing fields collapse to undefined (never fabricated).
    expect(adaptiveGroupToRow({})).toEqual({
      dimensions: { requestPath: undefined },
      count: undefined,
      lastSeen: undefined,
    });
  });

  it("the GraphQL query groups httpRequestsAdaptiveGroups by request path (real query shape)", () => {
    expect(ZONE_ANALYTICS_QUERY).toContain("httpRequestsAdaptiveGroups");
    expect(ZONE_ANALYTICS_QUERY).toContain("clientRequestPath");
    expect(ZONE_ANALYTICS_QUERY).toContain("$zoneTag: String!");
    // Ever Zero-internal fields must NOT be requested from the host (tierHits/genCost are runtime-owned).
    expect(ZONE_ANALYTICS_QUERY).not.toMatch(/tierHits|genCost/);
  });
});

// --- zone-analytics ingest: the REAL env-gated live GraphQL path (FR-011, §8.1, §9) -----

describe("zone-analytics ingest — live GraphQL query (env-gated on CF_ZONE_ID)", () => {
  const realFetch = globalThis.fetch;
  const priorZoneId = process.env[CF_ZONE_ID_ENV];

  beforeEach(() => {
    delete process.env[CF_ZONE_ID_ENV];
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    if (priorZoneId === undefined) delete process.env[CF_ZONE_ID_ENV];
    else process.env[CF_ZONE_ID_ENV] = priorZoneId;
    vi.restoreAllMocks();
  });

  it("on a custom domain WITH CF_ZONE_ID set, runs the real query and normalises the rows", async () => {
    process.env[CF_ZONE_ID_ENV] = "zone-abc";
    const fetchMock = vi.fn(async (_url: unknown, _init?: unknown) => ({
      ok: true,
      json: async () => ({
        data: {
          viewer: {
            zones: [
              {
                httpRequestsAdaptiveGroups: [
                  {
                    count: 31,
                    dimensions: { clientRequestPath: "/pricing" },
                    max: { datetime: "2026-06-01T00:00:00.000Z" },
                  },
                ],
              },
            ],
          },
        },
      }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const resolve = vi.fn(async (name: string) => `value-of-${name}`);
    const ctx = fakeContext({ env: "app.example.com", secrets: { resolve } });
    const rows = await cloudflareTrafficIngest.ingest(ctx);

    // It hit the real GraphQL endpoint with bearer auth + the grouped query keyed by the zone tag.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CF_GRAPHQL_ENDPOINT);
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer value-of-CF_ZONE_ANALYTICS_TOKEN");
    const body = JSON.parse(init.body as string) as {
      query: string;
      variables: { zoneTag: string; limit: number; since: string };
    };
    expect(body.query).toBe(ZONE_ANALYTICS_QUERY);
    expect(body.variables.zoneTag).toBe("zone-abc");
    expect(typeof body.variables.since).toBe("string");

    // The response was normalised into the in-repo TrafficSummary route shape (host-attested only).
    expect(rows).toEqual([
      { route: "/pricing", demand: 31, recency: Date.parse("2026-06-01T00:00:00.000Z") },
    ]);
  });

  it("falls back to [] when the live query returns GraphQL errors (deploy never fails on enrichment)", async () => {
    process.env[CF_ZONE_ID_ENV] = "zone-abc";
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ errors: [{ message: "not authorized for zone" }] }),
    })) as unknown as typeof fetch;

    const ctx = fakeContext({ env: "app.example.com" });
    await expect(cloudflareTrafficIngest.ingest(ctx)).resolves.toEqual([]);
  });

  it("falls back to [] when fetch throws (network failure) — in-repo log stays authority", async () => {
    process.env[CF_ZONE_ID_ENV] = "zone-abc";
    globalThis.fetch = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;

    const ctx = fakeContext({ env: "app.example.com" });
    await expect(cloudflareTrafficIngest.ingest(ctx)).resolves.toEqual([]);
  });

  it("does NOT query (no fetch) when CF_ZONE_ID is unset, even with a token granted", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const ctx = fakeContext({ env: "app.example.com" });
    const rows = await cloudflareTrafficIngest.ingest(ctx);
    expect(rows).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// --- deploy(): acceptance #3 + the FR-013 no-DB invariant ---------------------

describe("cloudflareTarget.deploy — acceptance #3 + invariants", () => {
  // A no-emit instance for the fast URL/invariant assertions (the EMIT bake is exercised REALLY in
  // its own describe below, which runs the genuine Nitro build). These assert the URL derivation +
  // tier mapping + read-only invariants without paying for a Rollup build each.
  const target = createCloudflareDeployTarget({ emit: false });

  it("packages a Worker and returns a stable URL + the Worker tier mapping (acceptance #3)", async () => {
    // An operator-configured host is a KNOWN url → provisioned with the real URL (no publish needed).
    const result = await target.deploy(fakeContext({ env: "app.example.com" }));
    expect(result).toEqual<DeployResult>({
      url: "https://app.example.com",
      provisioning: { status: "provisioned", url: "https://app.example.com" },
      target: "cloudflare",
      tierMapping: {
        tier0: { kind: "cf-static-assets" },
        tier1: { kind: "cf-workers-kv", holdsSemanticCache: true },
        pipeline: "cf-worker",
      },
    });
  });

  it("reports a typed pending URL for a bare env label — NEVER a fabricated workers.dev host (NFR-006)", async () => {
    // No CF_API_TOKEN / CLOUDFLARE_DEPLOY_URL → the real account subdomain is unknown until publish.
    const priorToken = process.env[CLOUDFLARE_API_TOKEN_ENV];
    const priorUrl = process.env.CLOUDFLARE_DEPLOY_URL;
    delete process.env[CLOUDFLARE_API_TOKEN_ENV];
    delete process.env.CLOUDFLARE_DEPLOY_URL;
    try {
      const result = await target.deploy(fakeContext({ env: "production" }));
      // The deploy returns NO url (honest absence) and a typed pending/NotProvisioned reason.
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-not-run" });
      // It must NOT have fabricated the old `https://<label>.workers.dev` guess anywhere.
      expect(JSON.stringify(result)).not.toContain("workers.dev");
    } finally {
      if (priorToken === undefined) delete process.env[CLOUDFLARE_API_TOKEN_ENV];
      else process.env[CLOUDFLARE_API_TOKEN_ENV] = priorToken;
      if (priorUrl === undefined) delete process.env.CLOUDFLARE_DEPLOY_URL;
      else process.env.CLOUDFLARE_DEPLOY_URL = priorUrl;
    }
  });

  it("refuses an artifact not built from the committed repo alone (FR-013)", async () => {
    const ctx = fakeContext({
      artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }),
    });
    await expect(target.deploy(ctx)).rejects.toThrow(
      /built from the committed repo only|FR-013/i,
    );
  });

  it("treats the committed traffic summary + tier-0 head as read-only (acceptance #6, FR-010)", async () => {
    const ctx = fakeContext();
    const routesBefore = JSON.stringify(ctx.artifact.tier0Routes);
    const trafficBefore = JSON.stringify(ctx.traffic);
    await target.deploy(ctx);
    expect(JSON.stringify(ctx.artifact.tier0Routes)).toBe(routesBefore);
    expect(JSON.stringify(ctx.traffic)).toBe(trafficBefore);
    expect(ctx.traffic.source).toBe("in-repo-log");
  });

  it("does not resolve any secret during a creds-free deploy (PUBLISH is env-gated)", async () => {
    // With no CF_API_TOKEN granted, the PUBLISH leg is NotProvisioned and resolves no secret —
    // EMIT (the artifact tree) is creds-free; only the gated upload would resolve CF_API_TOKEN.
    const priorToken = process.env[CLOUDFLARE_API_TOKEN_ENV];
    delete process.env[CLOUDFLARE_API_TOKEN_ENV];
    try {
      const resolve = vi.fn(async (n: string) => `value-of-${n}`);
      await target.deploy(fakeContext({ secrets: { resolve } }));
      expect(resolve).not.toHaveBeenCalled();
    } finally {
      if (priorToken === undefined) delete process.env[CLOUDFLARE_API_TOKEN_ENV];
      else process.env[CLOUDFLARE_API_TOKEN_ENV] = priorToken;
    }
  });

  it("reports a typed NotProvisioned PUBLISH outcome when no CF_API_TOKEN is granted (env-gate)", async () => {
    const priorToken = process.env[CLOUDFLARE_API_TOKEN_ENV];
    delete process.env[CLOUDFLARE_API_TOKEN_ENV];
    try {
      const resolve = vi.fn(async (n: string) => `value-of-${n}`);
      const ctx = fakeContext({ secrets: { resolve } });
      const outcome = await target.publishWorker(ctx, undefined);
      expect(outcome.status).toBe("NotProvisioned");
      if (outcome.status === "NotProvisioned") {
        expect(outcome.reason).toMatch(/CF_API_TOKEN is not granted/);
      }
      // The gated leg never reaches for the token when it is absent.
      expect(resolve).not.toHaveBeenCalled();
    } finally {
      if (priorToken === undefined) delete process.env[CLOUDFLARE_API_TOKEN_ENV];
      else process.env[CLOUDFLARE_API_TOKEN_ENV] = priorToken;
    }
  });
});

// --- resolveProvisioning: typed host-URL state, NEVER a fabricated URL (NFR-006, Principle 11) -----

describe("resolveProvisioning — typed pending/provisioned, no fabricated URL", () => {
  const priorToken = process.env[CLOUDFLARE_API_TOKEN_ENV];
  const priorUrl = process.env[CLOUDFLARE_DEPLOY_URL_ENV];

  beforeEach(() => {
    delete process.env[CLOUDFLARE_API_TOKEN_ENV];
    delete process.env[CLOUDFLARE_DEPLOY_URL_ENV];
  });
  afterEach(() => {
    if (priorToken === undefined) delete process.env[CLOUDFLARE_API_TOKEN_ENV];
    else process.env[CLOUDFLARE_API_TOKEN_ENV] = priorToken;
    if (priorUrl === undefined) delete process.env[CLOUDFLARE_DEPLOY_URL_ENV];
    else process.env[CLOUDFLARE_DEPLOY_URL_ENV] = priorUrl;
  });

  it("the deploy-url env name is the post-publish var", () => {
    expect(CLOUDFLARE_DEPLOY_URL_ENV).toBe("CLOUDFLARE_DEPLOY_URL");
  });

  it("reports pending/publish-not-run for a bare label with no published URL (no fabrication)", () => {
    const p = resolveProvisioning(fakeContext({ env: "production" }));
    expect(p).toEqual({ status: "pending", reason: "publish-not-run" });
  });

  it("reports provisioned with the operator-configured host when ctx.env carries one", () => {
    expect(resolveProvisioning(fakeContext({ env: "app.example.com" }))).toEqual({
      status: "provisioned",
      url: "https://app.example.com",
    });
  });

  it("honors a REAL passed published URL (the publish hook's url= line) over everything", () => {
    const p = resolveProvisioning(
      fakeContext({ env: "production" }),
      "ever.my-account.workers.dev",
    );
    // The genuine post-publish account subdomain — surfaced by the publish leg, not fabricated.
    expect(p).toEqual({ status: "provisioned", url: "https://ever.my-account.workers.dev" });
  });

  it("reads a REAL post-publish URL from CLOUDFLARE_DEPLOY_URL (env-gated, only set post-upload)", () => {
    process.env[CLOUDFLARE_DEPLOY_URL_ENV] = "ever.my-account.workers.dev";
    const p = resolveProvisioning(fakeContext({ env: "production" }));
    expect(p).toEqual({ status: "provisioned", url: "https://ever.my-account.workers.dev" });
  });

  it("reports pending/publish-failed when a publish var is SET but unusable (never coerced)", () => {
    process.env[CLOUDFLARE_DEPLOY_URL_ENV] = "not a host"; // set but not addressable
    const p = resolveProvisioning(fakeContext({ env: "production" }));
    expect(p).toEqual({ status: "pending", reason: "publish-failed" });
  });
});

// --- env-gated PUBLISH leg yields a REAL URL (creds-ready), never a guess --------------------------

describe("publishWorker — env-gated real URL (creds-ready), no fabrication", () => {
  const priorToken = process.env[CLOUDFLARE_API_TOKEN_ENV];
  const priorUrl = process.env[CLOUDFLARE_DEPLOY_URL_ENV];
  const priorHook = process.env.CLOUDFLARE_PUBLISH_HOOK;

  afterEach(() => {
    if (priorToken === undefined) delete process.env[CLOUDFLARE_API_TOKEN_ENV];
    else process.env[CLOUDFLARE_API_TOKEN_ENV] = priorToken;
    if (priorUrl === undefined) delete process.env[CLOUDFLARE_DEPLOY_URL_ENV];
    else process.env[CLOUDFLARE_DEPLOY_URL_ENV] = priorUrl;
    if (priorHook === undefined) delete process.env.CLOUDFLARE_PUBLISH_HOOK;
    else process.env.CLOUDFLARE_PUBLISH_HOOK = priorHook;
  });

  it(
    "with a token + a publish hook that prints url=, returns published with the REAL URL it printed",
    async () => {
      // The hook is the operator's live `wrangler deploy`. We drive a trivial one that prints the
      // genuine account subdomain Cloudflare assigned — proving the URL comes from the publish, not us.
      process.env[CLOUDFLARE_API_TOKEN_ENV] = "cf-token-xyz";
      delete process.env[CLOUDFLARE_DEPLOY_URL_ENV];
      // A portable no-arg hook: node prints the url= line wrangler would print on a real publish.
      process.env.CLOUDFLARE_PUBLISH_HOOK =
        `node -e "console.log('url=ever.my-account.workers.dev')"`;

      const target = createCloudflareDeployTarget({ emit: false });
      const resolve = vi.fn(async (n: string) => `value-of-${n}`);
      // env is a bare label: the ONLY way a real URL appears is from the publish hook's output.
      const ctx = fakeContext({ env: "production", secrets: { resolve } });
      const outcome = await target.publishWorker(ctx, undefined);

      expect(outcome.status).toBe("published");
      if (outcome.status === "published") {
        expect(outcome.url).toBe("https://ever.my-account.workers.dev");
      }
      // The token was resolved BY NAME for the privileged leg (Principle 9).
      expect(resolve).toHaveBeenCalledWith(CLOUDFLARE_API_TOKEN_ENV);
    },
    30_000,
  );

  it(
    "with a token but NO real URL anywhere, returns published with url undefined (honest absence)",
    async () => {
      // A hook that uploads but prints no url= line, a bare label, no CLOUDFLARE_DEPLOY_URL → the URL
      // is genuinely unknown. We report published-without-url rather than fabricate a subdomain.
      process.env[CLOUDFLARE_API_TOKEN_ENV] = "cf-token-xyz";
      delete process.env[CLOUDFLARE_DEPLOY_URL_ENV];
      process.env.CLOUDFLARE_PUBLISH_HOOK = `node -e "console.log('uploaded ok')"`;

      const target = createCloudflareDeployTarget({ emit: false });
      const ctx = fakeContext({ env: "production" });
      const outcome = await target.publishWorker(ctx, undefined);

      expect(outcome.status).toBe("published");
      if (outcome.status === "published") {
        expect(outcome.url).toBeUndefined();
      }
    },
    30_000,
  );
});

// --- the REAL artifact EMIT: a Worker bundle + Static Assets tree on disk (gap #1/#2) ---------

describe("Worker artifact EMIT — REAL on-disk Worker bundle + Static Assets tree (gap #1/#2)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-cf-emit-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("maps Tier-0 routes onto Static Assets paths the same way both targets do (FR-010)", () => {
    expect(staticPathFor("/")).toBe("index.html");
    expect(staticPathFor("/docs")).toBe("docs/index.html");
    expect(staticPathFor("/sitemap.xml")).toBe("sitemap.xml");
  });

  it("writeCloudflareDeployManifest WIRES the packageWorker plan (kv + staticAssetsDir) into the emit (gap #6)", async () => {
    // No Nitro bake needed: drive the manifest writer directly over a `packageWorker` plan + a
    // synthetic BakedWorker, then read the JSON back off disk and assert the plan's KV binding and
    // Static Assets dir genuinely landed in the artifact (they are USED, not discarded).
    const artifact = fakeArtifact();
    const pkg = packageWorker(artifact);
    const baked = {
      workerBundleRef: join(dir, "server", "index.mjs"),
      outputDir: dir,
      serverDir: join(dir, "server"),
      staticAssetsDir: join(dir, "public"),
      nitroPreset: CLOUDFLARE_NITRO_PRESET,
      bytes: 1234,
    } as const;

    const { manifestPath, manifest } = await writeCloudflareDeployManifest(
      baked,
      {
        preset: pkg.preset,
        kv: pkg.kv,
        staticAssetsDir: pkg.staticAssetsDir,
        wasmFallbacks: pkg.wasmFallbacks,
        tier0RouteCount: pkg.tier0RouteCount,
        dataVersion: pkg.dataVersion,
        trafficVersion: pkg.trafficVersion,
      },
      artifact,
      "cloudflare",
    );

    // The manifest is a REAL file at the artifact-tree root.
    expect(manifestPath).toBe(join(dir, CLOUDFLARE_DEPLOY_MANIFEST));
    const onDisk = JSON.parse(await readFile(manifestPath, "utf8")) as CloudflareDeployManifest;
    expect(onDisk).toEqual(manifest);

    // The plan's KV mount + Static Assets dir are wired in (the discarded values from re-audit #6).
    expect(onDisk.kv).toEqual(pkg.kv);
    expect(onDisk.kv).toEqual(kvMount());
    expect(onDisk.kvNamespaces).toEqual([{ binding: DEFAULT_KV_BINDING }]);
    expect(onDisk.staticAssetsDir).toBe(pkg.staticAssetsDir);
    expect(onDisk.emittedStaticAssetsDir).toBe(join(dir, "public"));
    // Plan provenance + the WASM fallback selection travel with it.
    expect(onDisk.preset).toBe("cloudflare-module");
    expect(onDisk.wasmFallbacks).toEqual(pkg.wasmFallbacks);
    expect(onDisk.tier0RouteCount).toBe(pkg.tier0RouteCount);
    expect(onDisk.dataVersion).toBe("data@abc");
    expect(onDisk.trafficVersion).toBe("traffic@def");
    expect(onDisk.builtFromRepoOnly).toBe(true);
    expect(onDisk.target).toBe("cloudflare");
  });

  it(
    "bakeWorkerArtifact runs the real Nitro cloudflare-module build and writes the artifact tree",
    async () => {
      const outputDir = join(dir, ".ever", "output", "cloudflare");
      const baked = await bakeWorkerArtifact(fakeArtifact(), {
        outputDir,
        scaffoldDir: join(dir, "src-scaffold"),
        logLevel: 0,
      });

      // The returned ref is the produced Worker module entry — a REAL file on disk.
      expect(baked.workerBundleRef).toBe(join(outputDir, "server", "index.mjs"));
      expect(baked.serverDir).toBe(join(outputDir, "server"));
      expect(baked.staticAssetsDir).toBe(join(outputDir, "public"));
      expect(baked.nitroPreset).toBe(CLOUDFLARE_NITRO_PRESET);

      // REAL ARTIFACT: the Worker bundle exists on disk and is non-empty (a genuine Nitro build).
      const s = await stat(baked.workerBundleRef);
      expect(s.isFile()).toBe(true);
      expect(s.size).toBeGreaterThan(0);
      expect(baked.bytes).toBe(s.size);

      // The Worker bundle is a real module body (not an empty stub).
      const body = await readFile(baked.workerBundleRef, "utf8");
      expect(body.length).toBeGreaterThan(0);

      // The committed Tier-0 heads were carried into the Static Assets dir verbatim (FR-010).
      const home = await readFile(join(baked.staticAssetsDir, "index.html"), "utf8");
      expect(home).toBe("<!doctype html><title>home</title>");
      const docs = await readFile(join(baked.staticAssetsDir, "docs", "index.html"), "utf8");
      expect(docs).toBe("<!doctype html><title>docs</title>");

      // The cloudflare-module preset's `compiled` hook wrote a real Worker package manifest into
      // the artifact-tree root: `package.json` pointing `main` at the Worker bundle (the entry the
      // env-gated `wrangler deploy` leg uploads). This is always emitted by a creds-free build.
      const manifest = JSON.parse(await readFile(join(outputDir, "package.json"), "utf8")) as {
        main?: string;
      };
      expect(manifest.main).toBe("./server/index.mjs");
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "deploy() EMITs the real artifact tree to .ever/output/cloudflare and leaves PUBLISH NotProvisioned",
    async () => {
      // A target whose EMIT writes into the throwaway dir; PUBLISH is env-gated (no CF token → skip).
      const outputDir = join(dir, ".ever", "output", "cloudflare");
      const target = createCloudflareDeployTarget({
        emit: { outputDir, scaffoldDir: join(dir, "deploy-scaffold"), logLevel: 0 },
      });

      const priorToken = process.env[CLOUDFLARE_API_TOKEN_ENV];
      delete process.env[CLOUDFLARE_API_TOKEN_ENV];
      try {
        const result = await target.deploy(fakeContext({ env: "app.example.com" }));
        // The deploy still returns the stable host URL (NFR-006) — PUBLISH stayed creds-free/gated.
        // The URL here is the operator-configured host (known), not a fabricated subdomain.
        expect(result.url).toBe("https://app.example.com");
        expect(result.provisioning).toEqual({ status: "provisioned", url: "https://app.example.com" });
        expect(result.target).toBe("cloudflare");

        // The REAL artifact tree was written by the EMIT half: Worker bundle + Static Assets.
        const bundle = await stat(join(outputDir, "server", "index.mjs"));
        expect(bundle.size).toBeGreaterThan(0);
        const home = await readFile(join(outputDir, "public", "index.html"), "utf8");
        expect(home).toBe("<!doctype html><title>home</title>");
        const docs = await readFile(join(outputDir, "public", "docs", "index.html"), "utf8");
        expect(docs).toBe("<!doctype html><title>docs</title>");

        // gap #6: the `packageWorker` plan is WIRED into the emit, not discarded — `ever-deploy.json`
        // records the plan's KV binding (`pkg.kv`) + Static Assets dir (`pkg.staticAssetsDir`) so the
        // env-gated publish leg binds the SAME namespace + serves the assets without recomputing them.
        const manifest = JSON.parse(
          await readFile(join(outputDir, CLOUDFLARE_DEPLOY_MANIFEST), "utf8"),
        ) as CloudflareDeployManifest;
        const pkg = packageWorker(fakeArtifact());
        // kv mount from packageWorker lands verbatim in the emitted manifest.
        expect(manifest.kv).toEqual(pkg.kv);
        expect(manifest.kv).toEqual(kvMount());
        expect(manifest.kvNamespaces).toEqual([{ binding: DEFAULT_KV_BINDING }]);
        // The plan's Static Assets dir lands too, alongside the ACTUAL on-disk public dir the bake wrote.
        expect(manifest.staticAssetsDir).toBe(pkg.staticAssetsDir);
        expect(manifest.staticAssetsDir).toBe(".ever/output/cloudflare/assets");
        expect(manifest.emittedStaticAssetsDir).toBe(join(outputDir, "public"));
        // The selected WASM fallbacks + preset + provenance are carried through too.
        expect(manifest.preset).toBe(CLOUDFLARE_NITRO_PRESET);
        expect(manifest.wasmFallbacks).toEqual(pkg.wasmFallbacks);
        expect(manifest.target).toBe("cloudflare");
        expect(manifest.dataVersion).toBe("data@abc");
        expect(manifest.builtFromRepoOnly).toBe(true);
      } finally {
        if (priorToken === undefined) delete process.env[CLOUDFLARE_API_TOKEN_ENV];
        else process.env[CLOUDFLARE_API_TOKEN_ENV] = priorToken;
      }
    },
    BAKE_TIMEOUT_MS,
  );

  it("the default output root is .ever/output/cloudflare (the granted fs path)", () => {
    expect(CLOUDFLARE_OUTPUT_DIR).toBe(".ever/output/cloudflare");
    // It matches the least-privilege filesystem need the target declares (FR-014).
    expect(CLOUDFLARE_NEEDS.filesystem).toEqual([CLOUDFLARE_OUTPUT_DIR]);
  });

  it(
    "refuses to EMIT an artifact not built from the committed repo alone (FR-013)",
    async () => {
      await expect(
        bakeWorkerArtifact(fakeArtifact({ builtFromRepoOnly: false as unknown as true }), {
          outputDir: join(dir, ".ever", "output", "cloudflare"),
        }),
      ).rejects.toThrow(/built from the committed repo|production DB|FR-013/i);
    },
  );
});

// --- the default plugin definition: provides / hooks (§31/§32) ----------------

describe("default plugin definition (§31/§32, FR-012)", () => {
  it("declares the @ever-zero/deploy-cloudflare identity and applies during deploy", () => {
    expect(plugin.name).toBe("@ever-zero/deploy-cloudflare");
    expect(plugin.apply).toBe("deploy");
  });

  it("provides exactly one DeployTarget behind DeployTargetRef (§32 — one winner per ref)", () => {
    expect(plugin.provides).toHaveLength(1);
    const [registration] = plugin.provides ?? [];
    expect(registration?.ref).toBe(DeployTargetRef);
    expect(registration?.lifetime).toBe("singleton");
  });

  it("the provider impl IS the rich cloudflareTarget directly (M0 — no loose-placeholder adapter)", () => {
    const [registration] = plugin.provides ?? [];
    // M0: `DeployTargetRef` is `ProviderRef<DeployTarget>` over the rich @ever-zero/core contract, so the
    // impl is the rich `cloudflareTarget` itself (referential identity), NOT a loose
    // `{ deploy(artifact, opts) }` socket wrapper.
    expect(registration?.impl).toBe(cloudflareTarget);
    expect((registration?.impl as typeof cloudflareTarget).name).toBe("cloudflare");
    // The rich `deploy(ctx: DeployContext)` is unary (one arg), NOT the loose `deploy(artifact, opts)`.
    expect((registration?.impl as typeof cloudflareTarget).deploy).toHaveLength(1);
  });

  it(
    "the provider's deploy(ctx) takes ONE typed DeployContext and emits the rich result",
    async () => {
      // The default plugin instance EMITs a REAL artifact tree; run it inside a temp cwd so the
      // relative `.ever/output/cloudflare` lands in throwaway space rather than the repo.
      const [registration] = plugin.provides ?? [];
      const target = registration?.impl as typeof cloudflareTarget;
      await withTempCwd(async () => {
        // The rich target's deploy(ctx) returns a DeployResult (target name + tier mapping).
        const result = await target.deploy(fakeContext());
        expect(result.target).toBe("cloudflare");
        expect(result.tierMapping).toBeDefined();
      });
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "runs the sequential `deploy` lifecycle hook end-to-end (§31 Listing 14) — emits a real tree",
    async () => {
      const ctx = fakeContext();
      await withTempCwd(async () => {
        await expect(plugin.hooks?.deploy?.(ctx as never)).resolves.toBeUndefined();
      });
    },
    BAKE_TIMEOUT_MS,
  );

  it("propagates the FR-013 guard failure out of the deploy hook (loud failure)", async () => {
    const ctx = fakeContext({
      artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }),
    });
    await expect(plugin.hooks?.deploy?.(ctx as never)).rejects.toThrow(
      /built from the committed repo only|FR-013/i,
    );
  });
});
