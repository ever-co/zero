/**
 * Governance Decision 2 — the demand→sitemap hit-count promotion threshold (028, §8.1 / §14 / §11;
 * FR-013/FR-014; data-model `indexing`).
 *
 * Today a synthesized route is promoted into the sitemap once it is committed + eval-passed. The
 * an additive hit-count threshold: a route is sitemap-promoted (`noindex → index`)
 * only after committed + eval-passed AND it has received >= N real requests, where N is the
 * configurable `demand.sitemapPromotionHits` (default 1, so behavior is near-current). The real-
 * request count REUSES the per-route demand the runtime already records (RouteDemand.requestCount via
 * the TrafficRecorder) — these tests feed that count in and assert the gate. No model, no network.
 */

import { describe, it, expect } from "vitest";
import {
  DEFAULT_SITEMAP_PROMOTION_HITS,
  resolveSitemapPromotionHits,
  isSitemapPromotable,
  indexingFor,
  TrafficRecorder,
  RenderTier,
} from "../src/index.js";
import type { RoutePromotionState, SitemapPromotionConfig, DemandSignal } from "../src/index.js";

const COMMITTED_AND_PASSED = { committed: true, evalPassed: true } as const;

function servedSignal(route: string): DemandSignal {
  return {
    route,
    routeKeyFamily: `${route}::jobs::::en-US`,
    intent: { locale: "en-US" },
    tier: RenderTier.Synthesis,
    cacheHit: "miss",
    generationCostMs: 10,
    at: "2026-01-01T00:00:00.000Z",
  };
}

describe("Decision 2 · resolveSitemapPromotionHits — the default + the knob", () => {
  it("defaults to DEFAULT_SITEMAP_PROMOTION_HITS (=1) when unset", () => {
    expect(DEFAULT_SITEMAP_PROMOTION_HITS).toBe(1);
    expect(resolveSitemapPromotionHits()).toBe(1);
    expect(resolveSitemapPromotionHits({})).toBe(1);
  });

  it("honors a positive configured threshold (truncated to an integer)", () => {
    expect(resolveSitemapPromotionHits({ sitemapPromotionHits: 5 })).toBe(5);
    expect(resolveSitemapPromotionHits({ sitemapPromotionHits: 3.9 })).toBe(3);
  });

  it("a non-positive / non-finite knob falls back to the default (can only RAISE the bar, never open it)", () => {
    const cases: SitemapPromotionConfig[] = [
      { sitemapPromotionHits: 0 },
      { sitemapPromotionHits: -2 },
      { sitemapPromotionHits: Number.NaN },
      { sitemapPromotionHits: Number.POSITIVE_INFINITY },
    ];
    for (const c of cases) expect(resolveSitemapPromotionHits(c)).toBe(DEFAULT_SITEMAP_PROMOTION_HITS);
  });
});

describe("Decision 2 · isSitemapPromotable — committed + eval-passed + hits >= N", () => {
  it("NOT promotable when not committed (regardless of hits)", () => {
    const state: RoutePromotionState = { committed: false, evalPassed: true, hits: 100 };
    expect(isSitemapPromotable(state)).toBe(false);
  });

  it("NOT promotable when not eval-passed (regardless of hits)", () => {
    const state: RoutePromotionState = { committed: true, evalPassed: false, hits: 100 };
    expect(isSitemapPromotable(state)).toBe(false);
  });

  it("default N=1: a committed+passed route with 0 hits stays OUT; 1 hit promotes it", () => {
    expect(isSitemapPromotable({ ...COMMITTED_AND_PASSED, hits: 0 })).toBe(false);
    expect(isSitemapPromotable({ ...COMMITTED_AND_PASSED, hits: 1 })).toBe(true);
  });

  it("a higher threshold holds a route out until it clears the bar", () => {
    const cfg: SitemapPromotionConfig = { sitemapPromotionHits: 10 };
    expect(isSitemapPromotable({ ...COMMITTED_AND_PASSED, hits: 9 }, cfg)).toBe(false); // below
    expect(isSitemapPromotable({ ...COMMITTED_AND_PASSED, hits: 10 }, cfg)).toBe(true); // at
    expect(isSitemapPromotable({ ...COMMITTED_AND_PASSED, hits: 11 }, cfg)).toBe(true); // above
  });

  it("a malformed (non-finite) hit count is treated as 0 — never spuriously promotes", () => {
    expect(isSitemapPromotable({ ...COMMITTED_AND_PASSED, hits: Number.NaN })).toBe(false);
  });
});

describe("Decision 2 · indexingFor — the noindex→index decision the manifest entry carries", () => {
  it("below the threshold ⇒ 'noindex' (held out of the sitemap)", () => {
    expect(indexingFor({ ...COMMITTED_AND_PASSED, hits: 0 })).toBe("noindex");
    expect(indexingFor({ ...COMMITTED_AND_PASSED, hits: 2 }, { sitemapPromotionHits: 5 })).toBe("noindex");
  });

  it("at/above the threshold AND committed+eval-passed ⇒ 'index' (promoted)", () => {
    expect(indexingFor({ ...COMMITTED_AND_PASSED, hits: 1 })).toBe("index");
    expect(indexingFor({ ...COMMITTED_AND_PASSED, hits: 5 }, { sitemapPromotionHits: 5 })).toBe("index");
  });

  it("an uncommitted OR un-passed route is 'noindex' no matter how many hits", () => {
    expect(indexingFor({ committed: false, evalPassed: true, hits: 999 })).toBe("noindex");
    expect(indexingFor({ committed: true, evalPassed: false, hits: 999 })).toBe("noindex");
  });
});

describe("Decision 2 · reuses RouteDemand.requestCount as the real-request count (no new store)", () => {
  it("drives the gate off the SAME per-route count the TrafficRecorder already accumulates", () => {
    const rec = new TrafficRecorder();
    const cfg: SitemapPromotionConfig = { sitemapPromotionHits: 3 };

    // Below the bar: 2 real requests recorded → the recorded requestCount (2) keeps it noindex.
    rec.record(servedSignal("/jobs/berlin"));
    rec.record(servedSignal("/jobs/berlin"));
    let hits = rec.get("/jobs/berlin")!.requestCount;
    expect(hits).toBe(2);
    expect(indexingFor({ ...COMMITTED_AND_PASSED, hits }, cfg)).toBe("noindex");

    // One more real request crosses the threshold (3) → promoted into the sitemap.
    rec.record(servedSignal("/jobs/berlin"));
    hits = rec.get("/jobs/berlin")!.requestCount;
    expect(hits).toBe(3);
    expect(isSitemapPromotable({ ...COMMITTED_AND_PASSED, hits }, cfg)).toBe(true);
    expect(indexingFor({ ...COMMITTED_AND_PASSED, hits }, cfg)).toBe("index");
  });

  it("a route with recorded demand but NOT yet eval-passed stays out until it passes", () => {
    const rec = new TrafficRecorder();
    for (let i = 0; i < 50; i++) rec.record(servedSignal("/jobs/remote"));
    const hits = rec.get("/jobs/remote")!.requestCount;
    expect(hits).toBe(50);
    // plenty of hits, but eval has not passed → held out of the sitemap (anti-thin-content).
    expect(indexingFor({ committed: true, evalPassed: false, hits })).toBe("noindex");
    // once eval passes, the same hit count promotes it under the default threshold.
    expect(indexingFor({ committed: true, evalPassed: true, hits })).toBe("index");
  });
});
