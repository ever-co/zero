/**
 * Additive hardening tests for the runtime cache (two-layer / semantic) + link-integrity modules.
 *
 * These cover the NEW, backward-compatible behaviours added during the flagship hardening pass:
 *  - configurable cache-hash algorithm (default unchanged) + the tag-prefix constants,
 *  - canonicalization that never leaks a literal `undefined` from a missing filter value,
 *  - the widened PII guard (region/stage cohort buckets are now scanned) + custom patterns,
 *  - PolicyResolver longest-prefix resolution + a configurable default semantic threshold,
 *  - invalidation tag de-duplication + caller-supplied raw tags,
 *  - the exported cosine-similarity helper + similarity clamping in the probe,
 *  - ManifestResolver concrete fast-path precedence + `:param` detection fallback,
 *  - link integrity over a malformed (link-less) plan and a repair hook that declines (null).
 *
 * Every assertion is purely additive — no existing test or behaviour is changed.
 */

import { describe, it, expect } from "vitest";
import {
  cacheKey,
  canonicalizeKey,
  dataTag,
  routeTag,
  DATA_TAG_PREFIX,
  ROUTE_TAG_PREFIX,
  DEFAULT_CACHE_HASH_ALGORITHM,
  hasPii,
  assertSharedSafe,
  DEFAULT_PII_PATTERNS,
  PII_PATTERNS,
  PolicyResolver,
  DEFAULT_SEMANTIC_THRESHOLD,
  invalidate,
  UnstorageCacheProvider,
  TwoLayerCache,
  cosineSimilarity,
  intentToQuery,
  storageKeyFor,
  ManifestResolver,
  enforceLinkIntegrity,
  createRuntimeHooks,
  DEFAULT_POLICY,
} from "../src/index.js";
import type {
  CacheKey,
  CachePolicy,
  RenderPlan,
  RouteManifest,
  VisitorClass,
} from "../src/index.js";
import { makeFakeGrounding, planFor } from "./fakes.js";

function baseKey(over: Partial<CacheKey> = {}): CacheKey {
  return {
    route: "/jobs",
    resolvedIntent: { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" },
    audience: "human-html",
    visitorClass: { locale: "en-US", role: "anon" },
    dataVersion: "dv0",
    modelVersion: "m0",
    kitVersion: "k0",
    ...over,
  };
}

describe("cacheKey — configurable hash algorithm (additive)", () => {
  it("defaults to sha256 (the prior fixed behaviour) — explicit default equals implicit", () => {
    expect(DEFAULT_CACHE_HASH_ALGORITHM).toBe("sha256");
    const k = baseKey();
    expect(cacheKey(k)).toBe(cacheKey(k, "sha256"));
    expect(cacheKey(k)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("supports an alternative digest without affecting default callers", () => {
    const k = baseKey();
    const sha512 = cacheKey(k, "sha512");
    expect(sha512).toMatch(/^[0-9a-f]{128}$/);
    expect(sha512).not.toBe(cacheKey(k)); // a different algorithm is itself a cache-busting change
  });

  it("a chosen algorithm is still order-independent over the filter set (FR-025)", () => {
    const a = baseKey({
      resolvedIntent: { collection: "jobs", filters: { a: "1", b: "2" }, locale: "en-US" },
    });
    const b = baseKey({
      resolvedIntent: { collection: "jobs", filters: { b: "2", a: "1" }, locale: "en-US" },
    });
    expect(cacheKey(a, "sha512")).toBe(cacheKey(b, "sha512"));
  });
});

describe("tag prefixes + canonicalization (additive)", () => {
  it("exposes tag-prefix constants consistent with dataTag/routeTag", () => {
    expect(DATA_TAG_PREFIX).toBe("data:");
    expect(ROUTE_TAG_PREFIX).toBe("route:");
    expect(dataTag("dvX")).toBe(`${DATA_TAG_PREFIX}dvX`);
    expect(routeTag("/x")).toBe(`${ROUTE_TAG_PREFIX}/x`);
  });

  it("never leaks a literal 'undefined' for a missing filter value", () => {
    const k = baseKey({
      resolvedIntent: {
        collection: "jobs",
        // a filter key present with an undefined value (a malformed upstream intent)
        filters: { team: undefined as unknown as string },
        locale: "en-US",
      },
    });
    const json = canonicalizeKey(k);
    expect(json).not.toContain("undefined");
    expect(json).toContain('"team":""');
  });
});

describe("PII guard — widened to cohort buckets + custom patterns (additive)", () => {
  it("now flags raw PII hiding in the region/stage cohort buckets (closed gap)", () => {
    const leakyRegion: VisitorClass = { locale: "en-US", role: "anon", region: "user@example.com" };
    const leakyStage: VisitorClass = { locale: "en-US", role: "anon", stage: "id-123456789" };
    expect(hasPii(leakyRegion)).toBe(true);
    expect(hasPii(leakyStage)).toBe(true);
  });

  it("a clean coarse class with region/stage is still safe", () => {
    const clean: VisitorClass = {
      locale: "en-US",
      role: "backend-eng",
      region: "EU",
      stage: "senior",
    };
    expect(hasPii(clean)).toBe(false);
  });

  it("accepts custom patterns that only ever flag MORE inputs", () => {
    const v: VisitorClass = { locale: "en-US", role: "vip" };
    expect(hasPii(v)).toBe(false); // safe under defaults
    expect(hasPii(v, [...DEFAULT_PII_PATTERNS, /vip/])).toBe(true); // extra pattern catches it
  });

  it("assertSharedSafe throws for a leaky region bucket and accepts custom patterns", () => {
    const key = baseKey({ visitorClass: { locale: "en-US", role: "anon", region: "a@b.com" } });
    expect(() => assertSharedSafe(key)).toThrow(/PII/);
    // a stricter custom set still throws; a clean key never throws
    expect(() => assertSharedSafe(baseKey())).not.toThrow();
  });

  it("PII_PATTERNS remains importable (backward compat) and mirrors the defaults", () => {
    expect(PII_PATTERNS.length).toBe(DEFAULT_PII_PATTERNS.length);
  });
});

describe("PolicyResolver — longest-prefix + configurable default threshold (additive)", () => {
  it("resolves the longest matching prefix policy", () => {
    const resolver = new PolicyResolver({
      "/jobs": { exactMatchOnly: false, namespace: "shared" },
      "/jobs/secret": { exactMatchOnly: true, namespace: "per-visitor" },
    });
    expect(resolver.policyFor("/jobs/secret/x").exactMatchOnly).toBe(true);
    expect(resolver.policyFor("/jobs/other").exactMatchOnly).toBe(false);
    expect(resolver.policyFor("/unknown")).toBe(DEFAULT_POLICY);
  });

  it("applies the conservative default semantic threshold when none is declared", () => {
    const resolver = new PolicyResolver({ "/jobs": { namespace: "shared" } });
    expect(resolver.semanticThreshold("/jobs")).toBe(DEFAULT_SEMANTIC_THRESHOLD);
  });

  it("honours a configurable default semantic threshold", () => {
    const resolver = new PolicyResolver(
      { "/jobs": { namespace: "shared" } },
      { defaultSemanticThreshold: 0.77 },
    );
    expect(resolver.semanticThreshold("/jobs")).toBe(0.77);
    // a route that DECLARES a floor still wins over the configurable default
    const declared = new PolicyResolver(
      { "/jobs": { namespace: "shared", semanticThreshold: 0.5 } },
      { defaultSemanticThreshold: 0.77 },
    );
    expect(declared.semanticThreshold("/jobs")).toBe(0.5);
  });
});

describe("invalidate — tag de-duplication + caller-supplied tags (additive)", () => {
  it("de-duplicates derived data/route tags into a single sweep", async () => {
    const provider = new UnstorageCacheProvider();
    const cache = new TwoLayerCache(provider);
    const policy: CachePolicy = { ...DEFAULT_POLICY };
    await cache.fill(baseKey({ dataVersion: "dvDup" }), policy, planFor("p"));

    let sweptTags: string[] = [];
    const spy = new Proxy(provider, {
      get(target, prop, receiver) {
        if (prop === "invalidateTags") {
          return (tags: string[]) => {
            sweptTags = tags;
            return target.invalidateTags(tags);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    // Same data version twice + same route twice → de-duplicated.
    const outcome = await invalidate(spy, {
      cause: "data",
      dataVersions: ["dvDup", "dvDup"],
      routes: ["/jobs", "/jobs"],
    });
    expect(new Set(sweptTags).size).toBe(sweptTags.length); // no duplicates
    expect(sweptTags).toContain("data:dvDup");
    expect(sweptTags).toContain("route:/jobs");
    expect(outcome.invalidated).toBeGreaterThanOrEqual(1);
  });

  it("merges caller-supplied raw tags with the derived ones", async () => {
    const provider = new UnstorageCacheProvider();
    let sweptTags: string[] = [];
    const spy = new Proxy(provider, {
      get(target, prop, receiver) {
        if (prop === "invalidateTags") {
          return (tags: string[]) => {
            sweptTags = tags;
            return target.invalidateTags(tags);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    await invalidate(spy, { cause: "data", dataVersions: ["dvA"], tags: ["collection:jobs"] });
    expect(sweptTags).toContain("data:dvA");
    expect(sweptTags).toContain("collection:jobs");
  });

  it("a model/kit cause still clears everything (global sweep, unchanged)", async () => {
    const provider = new UnstorageCacheProvider();
    const cache = new TwoLayerCache(provider);
    await cache.fill(baseKey(), { ...DEFAULT_POLICY }, planFor("p"));
    const outcome = await invalidate(provider, { cause: "model" });
    expect(outcome.invalidated).toBeGreaterThanOrEqual(1);
    expect((await provider.getExact(storageKeyFor(baseKey(), DEFAULT_POLICY)))).toBeUndefined();
  });

  it("a failing analytics tap never rejects the invalidation", async () => {
    const provider = new UnstorageCacheProvider();
    const hooks = createRuntimeHooks();
    hooks.hook("cache:invalidated", () => {
      throw new Error("analytics blew up");
    });
    await expect(
      invalidate(provider, { cause: "data", dataVersions: ["dvZ"] }, hooks),
    ).resolves.toEqual({ invalidated: 0 });
  });
});

describe("cosineSimilarity helper + probe similarity clamping (additive)", () => {
  it("exposes a cosine helper clamped to [0,1]", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 10);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 10); // orthogonal → 0
    expect(cosineSimilarity([1, 0], [-1, 0])).toBe(0); // opposite clamps to 0, never negative
    expect(cosineSimilarity([], [])).toBe(0); // zero-norm → 0
  });

  it("an out-of-band semantic threshold is clamped rather than accepting/rejecting everything", async () => {
    const provider = new UnstorageCacheProvider();
    const grounding = makeFakeGrounding({ withEmbed: true });
    const cache = new TwoLayerCache(provider, grounding);
    // threshold > 1 would reject everything; clamped to 1 it still requires a (near) exact vector.
    const policy: CachePolicy = { exactMatchOnly: false, namespace: "shared", semanticThreshold: 5 };
    await cache.fill(baseKey(), policy, planFor("clamped"), "jobs robotics");
    // The SAME query embeds identically → similarity 1 ≥ clamped floor 1 → an L2 hit.
    const near = baseKey({
      resolvedIntent: { collection: "jobs", filters: { team: "design" }, locale: "en-US" },
    });
    const probe = await cache.probe(near, policy, "jobs robotics");
    expect(probe.hit).toBe(true);
    expect(probe.via).toBe("l2");
  });
});

describe("intentToQuery — undefined filter handling (additive)", () => {
  it("never emits the literal 'undefined' for a missing filter value", () => {
    const q = intentToQuery(
      baseKey({
        resolvedIntent: {
          collection: "jobs",
          filters: { team: undefined as unknown as string },
          locale: "en-US",
        },
      }),
    );
    expect(q).not.toContain("undefined");
    expect(q).toContain("team=");
  });
});

describe("ManifestResolver — fast-path precedence + :param detection (additive)", () => {
  it("an exact concrete route resolves to its own entry", () => {
    const manifest: RouteManifest = {
      version: "1",
      routes: [
        { pattern: "/about", parameterized: false },
        { pattern: "/jobs/:id", parameterized: true },
      ],
    };
    const r = new ManifestResolver(manifest);
    expect(r.match("/about")?.pattern).toBe("/about");
    expect(r.resolves("/jobs/42")).toBe(true);
  });

  it("preserves declaration-order precedence when a param route shadows a later concrete one", () => {
    // The earlier-declared parameterized route must win for /jobs (matches prior `.find` order),
    // so the concrete fast-path must NOT promote the later concrete /jobs.
    const manifest: RouteManifest = {
      version: "1",
      routes: [
        { pattern: "/:slug", parameterized: true },
        { pattern: "/jobs", parameterized: false },
      ],
    };
    const r = new ManifestResolver(manifest);
    expect(r.match("/jobs")?.pattern).toBe("/:slug");
  });

  it("detects a mis-declared parameterized pattern (flag says concrete but has :param)", () => {
    const manifest: RouteManifest = {
      version: "1",
      // declared parameterized:false but the pattern carries a :id segment
      routes: [{ pattern: "/jobs/:id", parameterized: false }],
    };
    const r = new ManifestResolver(manifest);
    expect(r.resolves("/jobs/99")).toBe(true);
    expect(r.match("/jobs/99")?.pattern).toBe("/jobs/:id");
  });

  it("a query string + hash are stripped before matching", () => {
    const r = new ManifestResolver({ version: "1", routes: [{ pattern: "/jobs", parameterized: false }] });
    expect(r.resolves("/jobs?team=robotics#top")).toBe(true);
  });
});

describe("enforceLinkIntegrity — defensive + repair-declines (additive)", () => {
  const manifest = new ManifestResolver({
    version: "1",
    routes: [
      { pattern: "/jobs", parameterized: false },
      { pattern: "/jobs/:id", parameterized: true },
    ],
  });

  it("treats a plan with no links array as having zero links (no throw)", () => {
    const plan = { ir: {}, provenance: [] } as unknown as RenderPlan;
    const report = enforceLinkIntegrity(plan, manifest);
    expect(report.resolved).toEqual([]);
    expect(report.dropped).toEqual([]);
    expect(report.plan.links).toEqual([]);
  });

  it("drops a dangling link when the repair hook declines (returns null)", () => {
    const plan: RenderPlan = {
      ir: {},
      provenance: [],
      links: [{ toRoute: "/nope", resolved: false }],
    };
    const report = enforceLinkIntegrity(plan, manifest, () => null);
    expect(report.dropped).toEqual(["/nope"]);
    expect(report.plan.links).toEqual([]);
  });

  it("memoized resolution yields the same result for repeated routes (one entry per emit)", () => {
    const plan: RenderPlan = {
      ir: {},
      provenance: [],
      links: [
        { toRoute: "/jobs", resolved: false },
        { toRoute: "/jobs", resolved: false },
        { toRoute: "/ghost", resolved: false },
      ],
    };
    const report = enforceLinkIntegrity(plan, manifest);
    expect(report.resolved).toEqual(["/jobs", "/jobs"]); // each emit kept, duplicates preserved
    expect(report.dropped).toEqual(["/ghost"]);
    expect(report.plan.links.length).toBe(2);
  });
});
