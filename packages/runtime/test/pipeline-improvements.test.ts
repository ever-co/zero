/**
 * Additive coverage for the runtime-pipeline hardening pass.
 *
 * These tests pin the NEW, backward-compatible behaviours added while improving the request
 * lifecycle, render tiers + promotion, placement seams, and the package barrel — without changing
 * any observable behaviour for existing callers. They complement (never replace) the existing
 * lifecycle/tier suites.
 */

import { describe, it, expect, vi } from "vitest";
import {
  // errors
  RuntimeError,
  BudgetExceededError,
  WarmReachedDbError,
  asRuntimeError,
  isRuntimeError,
  RUNTIME_ERROR_CODES,
  // hooks
  routeKeyFamily,
  // providers
  hasSemanticLayer,
  supportsEmbedding,
  collectAgentStream,
  // hash
  fnv1a32,
  fnv1a32Base36,
  // resolve
  deriveSeed,
  ROLE_HEADER,
  DEFAULT_ROLE,
  // ground
  computeDataVersion,
  DEFAULT_DATA_VERSION_LENGTH,
  // context
  initialContext,
  isResolved,
  isCacheHit,
  // tiers
  TemplateRegistry,
  PromotionEngine,
  DistillTracker,
  distill,
  selectPrebakeTargets,
  assertCommittedOnly,
  intentShape,
  RenderTier,
  ModelRouter,
  // runtime
  createRuntime,
  DEFAULT_MODEL_VERSION,
  PREBAKE_ORIGIN,
  PREBAKE_USER_AGENT,
} from "../src/index.js";
import type {
  AgentProvider,
  CacheProvider,
  GroundingProvider,
  GroundingRef,
  Intent,
  RouteManifest,
  DistilledTemplate,
  PipelineContext,
} from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const versions = { modelVersion: "m0", kitVersion: "k0" };

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

// ---------------------------------------------------------------------------
// errors.ts
// ---------------------------------------------------------------------------

describe("errors: taxonomy helpers (additive)", () => {
  it("RUNTIME_ERROR_CODES lists every code exactly once", () => {
    expect(new Set(RUNTIME_ERROR_CODES).size).toBe(RUNTIME_ERROR_CODES.length);
    expect(RUNTIME_ERROR_CODES).toContain("validation-failed");
    expect(RUNTIME_ERROR_CODES).toContain("warm-reached-db");
  });

  it("isRuntimeError narrows RuntimeError and rejects plain errors", () => {
    expect(isRuntimeError(new RuntimeError("cache-failed", "x"))).toBe(true);
    expect(isRuntimeError(new Error("x"))).toBe(false);
    expect(isRuntimeError("nope")).toBe(false);
  });

  it("RuntimeError carries optional structured details", () => {
    const err = new RuntimeError("ingress-failed", "bad", {
      stage: "ingress",
      details: { url: null },
    });
    expect(err.details).toEqual({ url: null });
    expect(err.stage).toBe("ingress");
    expect(err.name).toBe("RuntimeError");
  });

  it("asRuntimeError preserves an existing RuntimeError unchanged (does not re-stage)", () => {
    const original = new RuntimeError("grounding-failed", "g", { stage: "ground" });
    const out = asRuntimeError(original, "cache-failed", "cache");
    expect(out).toBe(original);
    expect(out.code).toBe("grounding-failed");
    expect(out.stage).toBe("ground");
  });

  it("asRuntimeError wraps a non-RuntimeError, preserving cause + attaching details", () => {
    const cause = new Error("boom");
    const out = asRuntimeError(cause, "generation-failed", "generate", { route: "/jobs" });
    expect(isRuntimeError(out)).toBe(true);
    expect(out.code).toBe("generation-failed");
    expect(out.stage).toBe("generate");
    expect(out.cause).toBe(cause);
    expect(out.details).toEqual({ route: "/jobs" });
    expect(out.message).toBe("boom");
  });

  it("BudgetExceededError records its scope on the instance + in details", () => {
    const err = new BudgetExceededError("route", "cap breached");
    expect(err.scope).toBe("route");
    expect(err.code).toBe("budget-exceeded");
    expect(err.details).toEqual({ scope: "route" });
  });
});

// ---------------------------------------------------------------------------
// hooks.ts
// ---------------------------------------------------------------------------

describe("hooks: routeKeyFamily is defensive over malformed intent", () => {
  it("produces a stable 4-segment key, order-independent over filter keys", () => {
    const a = routeKeyFamily("/jobs", { collection: "jobs", filters: { a: "1", b: "2" }, locale: "en" });
    const b = routeKeyFamily("/jobs", { collection: "jobs", filters: { b: "2", a: "1" }, locale: "en" });
    expect(a).toBe(b);
    expect(a.split("::")).toHaveLength(4);
  });

  it("does not interpolate undefined when locale/collection/filters are absent", () => {
    const key = routeKeyFamily("/x", { locale: undefined as unknown as string });
    expect(key).toBe("/x::::::");
    expect(key).not.toContain("undefined");
  });
});

// ---------------------------------------------------------------------------
// providers.ts
// ---------------------------------------------------------------------------

describe("providers: capability guards + abort-aware stream drain", () => {
  it("hasSemanticLayer detects both searchSemantic + indexSemantic", () => {
    const exactOnly = { getExact: vi.fn(), setExact: vi.fn(), removeExact: vi.fn(), invalidateTags: vi.fn(), clearAll: vi.fn() } as unknown as CacheProvider;
    expect(hasSemanticLayer(exactOnly)).toBe(false);
    const full = { ...exactOnly, searchSemantic: vi.fn(), indexSemantic: vi.fn() } as unknown as CacheProvider;
    expect(hasSemanticLayer(full)).toBe(true);
  });

  it("supportsEmbedding narrows a grounding provider with embed", () => {
    const noEmbed = { retrieve: vi.fn() } as unknown as GroundingProvider;
    expect(supportsEmbedding(noEmbed)).toBe(false);
    const withEmbed = { ...noEmbed, embed: vi.fn() } as unknown as GroundingProvider;
    expect(supportsEmbedding(withEmbed)).toBe(true);
  });

  it("collectAgentStream returns the terminal yielded value (unchanged default)", async () => {
    const agent = makeFakeAgent({ plan: planFor("p"), deltas: ["a", "b"] });
    const out = await collectAgentStream(agent, {
      route: "/x",
      intent: { locale: "en" },
      audience: "human-html",
      visitorClass: { locale: "en", role: "anon" },
      requester: "human",
      seed: 1,
    });
    expect(out && typeof out === "object" && "ir" in (out as object)).toBe(true);
  });

  it("collectAgentStream throws immediately on a pre-aborted signal without touching the provider", async () => {
    const stream = vi.fn();
    const agent = { generate: vi.fn(), stream } as unknown as AgentProvider;
    const ac = new AbortController();
    ac.abort(new Error("cancelled"));
    await expect(
      collectAgentStream(
        agent,
        {
          route: "/x",
          intent: { locale: "en" },
          audience: "human-html",
          visitorClass: { locale: "en", role: "anon" },
          requester: "human",
          seed: 1,
        },
        { signal: ac.signal },
      ),
    ).rejects.toBeTruthy();
    expect(stream).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// util/hash.ts
// ---------------------------------------------------------------------------

describe("util/hash: deterministic FNV-1a", () => {
  it("fnv1a32 is deterministic and non-negative 32-bit", () => {
    const a = fnv1a32("hello");
    expect(a).toBe(fnv1a32("hello"));
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(2 ** 32);
    expect(fnv1a32("hello")).not.toBe(fnv1a32("world"));
  });

  it("fnv1a32Base36 equals fnv1a32(input).toString(36)", () => {
    expect(fnv1a32Base36("a/b/c")).toBe(fnv1a32("a/b/c").toString(36));
  });

  it("deriveSeed uses the shared FNV-1a (matches fnv1a32 over the basis string)", () => {
    const route = "/jobs";
    const intent: Intent = { collection: "jobs", locale: "en" };
    const audience = "human-html";
    const basis = `${route}|${JSON.stringify(intent)}|${audience}`;
    expect(deriveSeed(route, intent, audience)).toBe(fnv1a32(basis));
  });

  it("distill ids are the fnv1a32Base36 of the shape (stable across calls)", () => {
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    const tpl = distill(shape, versions, registry);
    expect(tpl.id).toBe(`tpl_${fnv1a32Base36(shape)}`);
  });
});

// ---------------------------------------------------------------------------
// resolve.ts constants
// ---------------------------------------------------------------------------

describe("resolve: exported role-header constants reflect the defaults", () => {
  it("ROLE_HEADER + DEFAULT_ROLE keep the prior literals", () => {
    expect(ROLE_HEADER).toBe("x-ever-role");
    expect(DEFAULT_ROLE).toBe("anon");
  });
});

// ---------------------------------------------------------------------------
// ground.ts
// ---------------------------------------------------------------------------

describe("ground: computeDataVersion", () => {
  const refs: GroundingRef[] = [
    { uri: "a.md", kind: "collection" },
    { uri: "b.md", kind: "collection" },
  ];

  it("is order-independent and duplicate-insensitive", () => {
    const v1 = computeDataVersion(refs);
    const v2 = computeDataVersion([...refs].reverse());
    const v3 = computeDataVersion([...refs, refs[0]!]); // a duplicate ref
    expect(v1).toBe(v2);
    expect(v1).toBe(v3);
  });

  it("defaults to DEFAULT_DATA_VERSION_LENGTH hex chars and respects an override", () => {
    expect(computeDataVersion(refs)).toHaveLength(DEFAULT_DATA_VERSION_LENGTH);
    expect(computeDataVersion(refs, 8)).toHaveLength(8);
    // Clamped to [1, 64]; a 0 becomes 1, a huge value becomes the full digest width.
    expect(computeDataVersion(refs, 0)).toHaveLength(1);
    expect(computeDataVersion(refs, 999)).toHaveLength(64);
  });

  it("a shorter version is a prefix of the longer one (same digest)", () => {
    expect(computeDataVersion(refs, 16).startsWith(computeDataVersion(refs, 8))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// context.ts
// ---------------------------------------------------------------------------

describe("context: seed + narrowing guards", () => {
  it("initialContext seeds with only the raw request", () => {
    const raw = new Request("https://x.local/");
    const ctx = initialContext(raw);
    expect(ctx.raw).toBe(raw);
    expect(ctx.request).toBeUndefined();
  });

  it("isResolved / isCacheHit narrow correctly", () => {
    const base: PipelineContext = { raw: new Request("https://x.local/") };
    expect(isResolved(base)).toBe(false);
    expect(isCacheHit(base)).toBe(false);

    const resolved: PipelineContext = {
      ...base,
      request: {
        route: "/x",
        intent: { locale: "en" },
        audience: "human-html",
        visitorClass: { locale: "en", role: "anon" },
        requester: "human",
        seed: 1,
      },
    };
    expect(isResolved(resolved)).toBe(true);

    const hit: PipelineContext = {
      ...resolved,
      hit: { tier: RenderTier.CachedGen, plan: planFor("h"), via: "l1" },
    };
    expect(isCacheHit(hit)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// tiers/select.ts
// ---------------------------------------------------------------------------

describe("TemplateRegistry: new introspection accessors", () => {
  it("get/has return the registered template ignoring version pinning", () => {
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    const tpl: DistilledTemplate = { id: "t", intentShape: shape, ...versions };
    registry.register(tpl);
    expect(registry.has(shape)).toBe(true);
    expect(registry.get(shape)).toEqual(tpl);
    // fit still enforces version pinning (existing behaviour preserved).
    expect(registry.fit(shape, "OTHER", "k0")).toBeUndefined();
    expect(registry.get(shape)).toEqual(tpl); // get ignores the bump
  });

  it("entries snapshots the registry; clear empties it and reports the count", () => {
    const registry = new TemplateRegistry();
    registry.register({ id: "a", intentShape: "s1", ...versions });
    registry.register({ id: "b", intentShape: "s2", ...versions });
    expect(registry.entries()).toHaveLength(2);
    expect(registry.size()).toBe(2);
    expect(registry.clear()).toBe(2);
    expect(registry.size()).toBe(0);
    expect(registry.entries()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// tiers/promote.ts + distill.ts thresholds
// ---------------------------------------------------------------------------

describe("PromotionEngine + DistillTracker: threshold clamping (defensive)", () => {
  it("a non-positive prebakeThreshold falls back to the default (does not mis-fire)", () => {
    const engine = new PromotionEngine({ prebakeThreshold: 0 });
    // With the default (50) threshold a single observation must NOT mark a prebake candidate.
    expect(engine.observe(RenderTier.TemplateFill, "f", "/jobs")).toBeNull();
    expect(engine.isPrebakeCandidate("/jobs")).toBe(false);
    expect(engine.routeObservations("/jobs")).toBe(1);
  });

  it("routeObservations counts 2→0 observations", () => {
    const engine = new PromotionEngine({ prebakeThreshold: 3 });
    engine.observe(RenderTier.TemplateFill, "f", "/jobs");
    engine.observe(RenderTier.TemplateFill, "f", "/jobs");
    expect(engine.routeObservations("/jobs")).toBe(2);
    expect(engine.routeObservations("/never")).toBe(0);
  });

  it("DistillTracker clamps a 0 threshold to the default and still fires exactly once", () => {
    const tracker = new DistillTracker(0); // → DEFAULT_DISTILL_THRESHOLD (8)
    let fired = 0;
    for (let i = 0; i < 20; i++) if (tracker.observe("s")) fired++;
    expect(fired).toBe(1);
    expect(tracker.count("s")).toBe(20);
  });
});

// ---------------------------------------------------------------------------
// tiers/tier0-prebake.ts
// ---------------------------------------------------------------------------

describe("selectPrebakeTargets: deterministic ordering + head clamp", () => {
  it("ranks by demand and tie-breaks by route for a deterministic, diffable result", () => {
    const artifact = {
      version: "1",
      generatedAt: new Date().toISOString(),
      routes: [
        { route: "/jobs", requestCount: 5, lastSeen: "", tierHits: {}, generationCostMs: 0 },
        { route: "/about", requestCount: 5, lastSeen: "", tierHits: {}, generationCostMs: 0 },
      ],
    };
    const targets = selectPrebakeTargets(artifact, manifest);
    // Equal demand → alphabetical route order (/about before /jobs), deterministically.
    expect(targets.map((t) => t.route)).toEqual(["/about", "/jobs"]);
  });

  it("clamps a negative head to zero (no targets)", () => {
    const artifact = {
      version: "1",
      generatedAt: new Date().toISOString(),
      routes: [{ route: "/jobs", requestCount: 5, lastSeen: "", tierHits: {}, generationCostMs: 0 }],
    };
    expect(selectPrebakeTargets(artifact, manifest, -3)).toHaveLength(0);
  });

  it("always includes explicit prebake candidates regardless of head", () => {
    const artifact = {
      version: "1",
      generatedAt: new Date().toISOString(),
      routes: [
        { route: "/jobs", requestCount: 1, lastSeen: "", tierHits: {}, generationCostMs: 0, prebakeCandidate: true },
      ],
    };
    const targets = selectPrebakeTargets(artifact, manifest, 0);
    expect(targets.map((t) => t.route)).toEqual(["/jobs"]);
    expect(targets[0]!.prebakeCandidate).toBe(true);
  });
});

describe("assertCommittedOnly: the warm path may read ONLY the committed artifact (Principle 4 / NFR-007)", () => {
  it("throws WarmReachedDbError when the artifact source is a live DB connection string", () => {
    // INVARIANT (§8.1, FR-016, NFR-007): prebake/warm MUST NOT reach a production database — it reads
    // only the committed `.ever/traffic/` rollup + committed data. A DB URL at warm fails LOUD.
    expect(() => assertCommittedOnly("postgres://user:pw@db.internal:5432/app")).toThrow(
      WarmReachedDbError,
    );
    // The thrown error is the typed, attributed runtime error (code + stage), not a bare Error.
    let caught: unknown;
    try {
      assertCommittedOnly("postgres://user:pw@db.internal:5432/app");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(WarmReachedDbError);
    expect((caught as WarmReachedDbError).code).toBe("warm-reached-db");
    expect((caught as WarmReachedDbError).stage).toBe("warm");
    // Other non-file URL schemes (e.g. mysql://) are equally refused.
    expect(() => assertCommittedOnly("mysql://localhost/app")).toThrow(WarmReachedDbError);
  });

  it("accepts a committed file path / file: URL (the legitimate warm source) without throwing", () => {
    // A committed artifact is a path under .ever/traffic/ (or a file: URL) — these are permitted.
    expect(() => assertCommittedOnly(".ever/traffic/rollup.json")).not.toThrow();
    expect(() => assertCommittedOnly("file:///repo/.ever/traffic/rollup.json")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// tier-routing/model-routing.ts
// ---------------------------------------------------------------------------

describe("ModelRouter: hasModelFor, defensive copy, signal passthrough", () => {
  it("hasModelFor reflects declared tiers only", () => {
    const router = new ModelRouter({ [RenderTier.Synthesis]: "large" });
    expect(router.hasModelFor(RenderTier.Synthesis)).toBe(true);
    expect(router.hasModelFor(RenderTier.TemplateFill)).toBe(false);
    expect(router.largeModel()).toBe("large");
  });

  it("defensively copies the tierModels map (later mutation cannot change routing)", () => {
    const src: Partial<Record<RenderTier, string>> = { [RenderTier.Synthesis]: "large" };
    const router = new ModelRouter(src);
    src[RenderTier.Synthesis] = "mutated";
    expect(router.modelFor(RenderTier.Synthesis)).toBe("large");
  });

  it("optionsFor threads an optional signal but omits it when absent (prior behaviour)", () => {
    const router = new ModelRouter({});
    expect(router.optionsFor(RenderTier.Synthesis, 7)).toEqual({ seed: 7 });
    const ac = new AbortController();
    const opts = router.optionsFor(RenderTier.Synthesis, 7, ac.signal);
    expect(opts.seed).toBe(7);
    expect(opts.signal).toBe(ac.signal);
  });
});

// ---------------------------------------------------------------------------
// tiers/tier3-synthesis.ts — abort-aware stream drain
// ---------------------------------------------------------------------------

describe("synthesize: honours an optional abort signal mid-stream", () => {
  it("rejects when the signal aborts before a plan arrives (no signal = prior behaviour)", async () => {
    const { synthesize } = await import("../src/tiers/tier3-synthesis.js");
    const ac = new AbortController();
    const agent = {
      async generate() {
        return undefined as never;
      },
      async *stream() {
        ac.abort(new Error("cancelled")); // abort as the first delta is produced
        yield "delta-1" as never;
        yield planFor("never-reached") as never;
      },
    } as unknown as AgentProvider;

    const result = await synthesize(
      agent,
      {
        route: "/x",
        intent: { locale: "en" },
        audience: "human-html",
        visitorClass: { locale: "en", role: "anon" },
        requester: "human",
        seed: 1,
      },
      { seed: 1, signal: ac.signal },
    ).then(
      () => "resolved",
      () => "rejected",
    );
    expect(result).toBe("rejected");
  });
});

// ---------------------------------------------------------------------------
// runtime.ts — warm diagnostics + exported constants
// ---------------------------------------------------------------------------

describe("runtime: warm diagnostics + exported constants", () => {
  it("exposes the prebake constants used to synthesize warm requests", () => {
    expect(DEFAULT_MODEL_VERSION).toBe("0");
    expect(PREBAKE_ORIGIN).toBe("https://prebake.local");
    expect(PREBAKE_USER_AGENT).toBe("ever-prebaker");
  });

  it("warm() returns additive attempted/failed diagnostics alongside prebaked", async () => {
    const runtime = createRuntime(makeProviders(), { manifest });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();

    const result = await runtime.warm(manifest);
    expect(result.prebaked).toBeGreaterThanOrEqual(1);
    expect(result.attempted).toBeGreaterThanOrEqual(result.prebaked);
    expect(result.failed).toBe((result.attempted ?? 0) - result.prebaked);
  });
});

// ---------------------------------------------------------------------------
// handle.ts — diagnostic error header
// ---------------------------------------------------------------------------

describe("handle: error responses carry a stage diagnostic header without leaking output", () => {
  it("sets x-ever-error + x-ever-error-stage and never echoes raw model output", async () => {
    const runtime = createRuntime(
      makeProviders({
        agent: {
          async generate() {
            return undefined as never;
          },
          async *stream() {
            yield "raw-secret-delta" as never; // no { ir }/{ plan } terminal → fail closed
          },
        },
      }),
      { manifest },
    );
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.headers.get("x-ever-error")).toBeTruthy();
    expect(res.headers.get("x-ever-error-stage")).toBeTruthy();
    const body = await res.text();
    expect(body).not.toContain("raw-secret-delta");
  });
});
