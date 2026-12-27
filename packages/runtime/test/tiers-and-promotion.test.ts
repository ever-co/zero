/**
 * Tier selection (§55 step 4), the promotion loop (§8), single-flight (§15.1), and namespacing.
 *
 * Covers the cheapest-viable-tier invariant, acceptance scenario #6 (distill → Tier-2; stable route
 * → prebake candidate), #11 (single-flight coalesces identical misses), and the shared/per-visitor
 * PII guard (FR-018, NFR-009).
 */

import { describe, it, expect, vi } from "vitest";
import {
  selectTier,
  intentShape,
  TemplateRegistry,
  RenderTier,
  PromotionEngine,
  isLegalPromotion,
  PROMOTIONS,
  distill,
  SingleFlight,
  namespaceFor,
  hasPii,
  assertSharedSafe,
  createRuntime,
} from "../src/index.js";
import type { CacheKey, DistilledTemplate, RouteDemand, RouteManifest } from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const versions = { modelVersion: "m0", kitVersion: "k0" };

describe("selectTier (§55 step 4: cheapest viable)", () => {
  it("INVARIANT: Synthesis (Tier-3) when no template fits", () => {
    const registry = new TemplateRegistry();
    const decision = selectTier(intentShape("/jobs", ["team"]), registry, versions);
    expect(decision.tier).toBe(RenderTier.Synthesis);
    expect(decision.reason).toBe("novel");
  });

  it("INVARIANT: TemplateFill (Tier-2) iff a template fits the shape under the current model+kit", () => {
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    const tpl: DistilledTemplate = { id: "tpl_1", intentShape: shape, ...versions };
    registry.register(tpl);

    const fit = selectTier(shape, registry, versions);
    expect(fit.tier).toBe(RenderTier.TemplateFill);
    expect(fit.templateId).toBe("tpl_1");
    expect(fit.reason).toBe("template-fit");

    // A model bump means the template no longer fits → fall back to Synthesis.
    const bumped = selectTier(shape, registry, { modelVersion: "m1", kitVersion: "k0" });
    expect(bumped.tier).toBe(RenderTier.Synthesis);
  });

  it("intentShape is the filter-KEY set (values do not matter) so siblings share a template", () => {
    expect(intentShape("/jobs", ["team"])).toBe(intentShape("/jobs", ["team"]));
    expect(intentShape("/jobs", ["b", "a"])).toBe(intentShape("/jobs", ["a", "b"]));
    expect(intentShape("/jobs", ["team"])).not.toBe(intentShape("/people", ["team"]));
  });
});

describe("PromotionEngine (§8 promotion loop)", () => {
  it("only emits the legal cheaper-only transitions", () => {
    for (const p of PROMOTIONS) expect(isLegalPromotion(p.from, p.to)).toBe(true);
    // Escalation (cheaper → dearer) is never legal.
    expect(isLegalPromotion(RenderTier.CachedGen, RenderTier.Synthesis)).toBe(false);
  });

  it("3→1: a Tier-3 serve always surfaces a promotion to Tier-1 (cache-on-generate)", () => {
    const engine = new PromotionEngine();
    const promo = engine.observe(RenderTier.Synthesis, "/jobs::jobs::team::en-US", "/jobs");
    expect(promo).toEqual({
      fromTier: RenderTier.Synthesis,
      toTier: RenderTier.CachedGen,
      routeKeyFamily: "/jobs::jobs::team::en-US",
    });
  });

  it("scenario #6 (1→2): a recurring Tier-1 shape distills a template after the threshold", () => {
    const engine = new PromotionEngine({ distillThreshold: 3 });
    const family = "/jobs::jobs::team::en-US";
    expect(engine.observe(RenderTier.CachedGen, family, "/jobs")).toBeNull();
    expect(engine.observe(RenderTier.CachedGen, family, "/jobs")).toBeNull();
    const promo = engine.observe(RenderTier.CachedGen, family, "/jobs");
    expect(promo).toMatchObject({ fromTier: RenderTier.CachedGen, toTier: RenderTier.TemplateFill });
  });

  it("scenario #6 (2→0): a stable high-traffic route becomes a prebake candidate once, at the threshold", () => {
    const engine = new PromotionEngine({ prebakeThreshold: 2 });
    const family = "/jobs::jobs::team::en-US";
    expect(engine.observe(RenderTier.TemplateFill, family, "/jobs")).toBeNull();
    const promo = engine.observe(RenderTier.TemplateFill, family, "/jobs");
    expect(promo).toMatchObject({ toTier: RenderTier.Prebaked });
    expect(engine.isPrebakeCandidate("/jobs")).toBe(true);
    // Fires exactly once — further observations do not re-emit.
    expect(engine.observe(RenderTier.TemplateFill, family, "/jobs")).toBeNull();
  });

  it("distill registers a shape-pinned template the selector then picks (1→2 wiring)", () => {
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    const tpl = distill(shape, versions, registry);
    expect(tpl.intentShape).toBe(shape);
    expect(registry.fit(shape, versions.modelVersion, versions.kitVersion)).toEqual(tpl);
  });
});

describe("SingleFlight (§15.1, scenario #11)", () => {
  it("coalesces N concurrent identical misses into ONE generation", async () => {
    const sf = new SingleFlight<number>();
    const fn = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return 42;
    });

    const results = await Promise.all(Array.from({ length: 8 }, () => sf.run("k", fn)));
    expect(results).toEqual(Array(8).fill(42));
    expect(fn).toHaveBeenCalledTimes(1); // ONE generation, not eight
    expect(sf.size()).toBe(0); // table cleaned up after settle
  });

  it("re-runs after the in-flight promise settles (distinct keys are independent)", async () => {
    const sf = new SingleFlight<string>();
    const fn = vi.fn(async () => "x");
    await sf.run("a", fn);
    await sf.run("a", fn); // previous settled → re-runs
    await sf.run("b", fn);
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe("namespace + PII guard (FR-018, NFR-009)", () => {
  function key(over: Partial<CacheKey>): CacheKey {
    return {
      route: "/x",
      resolvedIntent: { locale: "en-US" },
      audience: "human-html",
      visitorClass: { locale: "en-US", role: "anon" },
      dataVersion: "dv",
      modelVersion: "m",
      kitVersion: "k",
      ...over,
    };
  }

  it("anonymous + crawler traffic resolves to the shared namespace", () => {
    expect(namespaceFor(key({ audience: "crawler" }), "shared")).toBe("shared");
    expect(namespaceFor(key({ visitorClass: { locale: "en-US", role: "anon" } }), "shared")).toBe("shared");
  });

  it("a non-anon role, or a per-visitor policy, resolves to the per-visitor namespace", () => {
    expect(namespaceFor(key({ visitorClass: { locale: "en-US", role: "member" } }), "shared")).toBe("per-visitor");
    expect(namespaceFor(key({}), "per-visitor")).toBe("per-visitor");
  });

  it("rejects a shared key carrying PII-shaped visitor data", () => {
    expect(hasPii({ locale: "en-US", role: "user@example.com" })).toBe(true);
    expect(() => assertSharedSafe(key({ visitorClass: { locale: "en-US", role: "user@example.com" } }))).toThrow(
      /PII/i,
    );
    // a coarse bucket is fine
    expect(() => assertSharedSafe(key({}))).not.toThrow();
  });
});

describe("route:prebake-candidate hook — fired on a 2→0 promotion (012 FR-020/027, CR-7)", () => {
  const manifest: RouteManifest = {
    version: "1",
    routes: [{ pattern: "/jobs", parameterized: false }],
  };

  /** Let the persist-stage fire-and-forget hooks (request:served → promotion → candidate) settle. */
  async function flush(): Promise<void> {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  }

  /**
   * Prime the runtime so /jobs has a distilled template, then serve `n` fresh shape-siblings (distinct
   * filter VALUES = fresh Tier-2 misses, same intent shape). Each Tier-2 serve increments the route's
   * 2→0 prebake counter — the real path to the prebake promotion through handle() (mirrors tier2-e2e).
   */
  async function driveToTier2Siblings(runtime: ReturnType<typeof createRuntime>, n: number): Promise<void> {
    const primeUrl = "https://site.local/jobs?team=robotics";
    await (await runtime.handle(new Request(primeUrl))).text(); // cold Tier-3 miss → 3→1
    for (let i = 0; i < 5; i++) {
      await (await runtime.handle(new Request(primeUrl))).text(); // recurring Tier-1 → 1→2 distill
      await flush();
    }
    await flush();
    for (let i = 0; i < n; i++) {
      // A DISTINCT filter value ⇒ a fresh cache MISS of the SAME shape → served at Tier-2.
      await (await runtime.handle(new Request(`https://site.local/jobs?team=team${i}`))).text();
      await flush();
    }
    await flush();
  }

  it("fires with the route's RouteDemand when a route crosses the prebake threshold through handle()", async () => {
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs") }) });
    // Low thresholds so a handful of real serves drives /jobs 3→1→2→0 on the live promotion bus.
    const runtime = createRuntime(providers, {
      manifest,
      promotion: { distillThreshold: 3, prebakeThreshold: 1 },
    });

    // Subscribe to the DECLARED hook — before CR-7 it was wired but `callHook` was never invoked.
    const candidates: RouteDemand[] = [];
    runtime.hooks.hook("route:prebake-candidate", (demand) => {
      candidates.push(demand);
    });
    // Also observe the promotion bus so the test proves the 2→0 transition really fired on this path.
    const toPrebaked: RenderTier[] = [];
    runtime.hooks.hook("promotion:emitted", (p) => {
      if (p.toTier === RenderTier.Prebaked) toPrebaked.push(p.fromTier);
    });

    // One Tier-2 sibling serve is enough at prebakeThreshold:1 to cross the 2→0 boundary.
    await driveToTier2Siblings(runtime, 1);

    // The 2→0 promotion fired on the live bus...
    expect(toPrebaked.length).toBeGreaterThanOrEqual(1);
    expect(toPrebaked[0]).toBe(RenderTier.TemplateFill);
    // ...and the dedicated route:prebake-candidate hook fired with the route's demand (the CR-7 seam).
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    const jobs = candidates.find((d) => d.route === "/jobs");
    expect(jobs).toBeDefined();
    // The payload is the rolled-up RouteDemand: the candidate flag is set (markPrebakeCandidate ran
    // first) and the request count reflects the real accrued demand (FR-013/020).
    expect(jobs!.prebakeCandidate).toBe(true);
    expect(jobs!.requestCount).toBeGreaterThanOrEqual(1);
  });

  it("does NOT fire when no route reaches the prebake threshold (no false positives)", async () => {
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs") }) });
    // A high prebake threshold the single Tier-2 sibling serve below never reaches.
    const runtime = createRuntime(providers, {
      manifest,
      promotion: { distillThreshold: 3, prebakeThreshold: 1000 },
    });
    const candidates: RouteDemand[] = [];
    runtime.hooks.hook("route:prebake-candidate", (d) => candidates.push(d));

    await driveToTier2Siblings(runtime, 2);

    expect(candidates).toHaveLength(0); // the threshold was never crossed → the hook stays silent
  });
});
