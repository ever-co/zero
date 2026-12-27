/**
 * The promotion loop (§8): Tier-3 → 1 (cache) → 2 (distill) → 0 (prebake).
 *
 * Promotion runs ACROSS requests, never per-request (§75.3) — it observes recurring shapes via
 * the demand hooks and emits the NEXT legal (cheaper-only) transition.
 *
 *  - 3→1 (cache-on-generate): happens automatically the instant a Tier-3 plan is cached (§10
 *    stream-and-fill); the next identical intent is a Tier-1 hit.
 *  - 1→2 (distill-template): a recurring shape at Tier-1 distills a template (distill.ts).
 *  - 2→0 (prebake-at-warm): a stable high-traffic route is marked a prebake candidate and baked
 *    at the next warm (tier0-prebake.ts) — NOT on the hot path.
 *
 * INVARIANTS:
 *  - Only ever returns a transition listed in PROMOTIONS (cheaper-only — §8, §52 Table 26).
 *
 * Grounding: §8 (Figure 5, "The promotion loop"), §8.1, §75.3. Nothing invented.
 */

import type { Promotion } from "../types.js";
import { RenderTier } from "../types.js";
import { DistillTracker } from "./distill.js";

/** The legal promotion transitions — ALWAYS toward a cheaper tier (§8 Figure 5). */
export const PROMOTIONS: ReadonlyArray<{ from: RenderTier; to: RenderTier; mechanism: string }> = [
  { from: RenderTier.Synthesis, to: RenderTier.CachedGen, mechanism: "cache-on-generate" }, // 3→1
  { from: RenderTier.CachedGen, to: RenderTier.TemplateFill, mechanism: "distill-template" }, // 1→2
  { from: RenderTier.TemplateFill, to: RenderTier.Prebaked, mechanism: "prebake-at-warm" }, // 2→0
] as const;

/** Assert a transition is one of the legal cheaper-only promotions (defensive). */
export function isLegalPromotion(from: RenderTier, to: RenderTier): boolean {
  return PROMOTIONS.some((p) => p.from === from && p.to === to);
}

/** How many requests to a route before it becomes a prebake candidate (2→0). Tunable. */
export const DEFAULT_PREBAKE_THRESHOLD = 50;

/**
 * The across-request promotion engine. It is fed one DemandSignal per served request (via the
 * "request:served" hook) and emits a Promotion when a shape/route crosses a threshold. Holds the
 * per-shape distill counters and per-route prebake counters — NO per-request state on the hot path.
 */
export class PromotionEngine {
  private readonly distillTracker: DistillTracker;
  private readonly routeCounts = new Map<string, number>();
  private readonly prebakeMarked = new Set<string>();
  /** The resolved prebake threshold (≥ 1), computed once at construction. */
  private readonly prebakeThreshold: number;

  /**
   * @param opts optional thresholds. A non-positive or non-finite `prebakeThreshold` falls back to
   *   {@link DEFAULT_PREBAKE_THRESHOLD} (a threshold ≤ 0 would mis-fire on the first observation).
   */
  constructor(
    private readonly opts: {
      distillThreshold?: number;
      prebakeThreshold?: number;
    } = {},
  ) {
    this.distillTracker = new DistillTracker(opts.distillThreshold);
    const t = opts.prebakeThreshold;
    this.prebakeThreshold =
      typeof t === "number" && Number.isFinite(t) && t >= 1 ? Math.trunc(t) : DEFAULT_PREBAKE_THRESHOLD;
  }

  /**
   * Observe a served request shape and emit the next promotion, if any. Returns null when no
   * threshold was crossed this observation.
   *
   * @param tier the tier the request was actually served at
   * @param routeKeyFamily the (route, intent-shape) family
   * @param route the route, for the prebake (2→0) counter
   */
  observe(tier: RenderTier, routeKeyFamily: string, route: string): Promotion | null {
    // 3→1: a Tier-3 serve always promotes to Tier-1 the moment it is cached. We surface the
    // transition as observable here (the cache write itself is done by the conductor).
    if (tier === RenderTier.Synthesis) {
      return {
        fromTier: RenderTier.Synthesis,
        toTier: RenderTier.CachedGen,
        routeKeyFamily,
      };
    }

    // 1→2: a recurring Tier-1 shape distills a template once it crosses the threshold.
    if (tier === RenderTier.CachedGen) {
      if (this.distillTracker.observe(routeKeyFamily)) {
        return {
          fromTier: RenderTier.CachedGen,
          toTier: RenderTier.TemplateFill,
          routeKeyFamily,
        };
      }
    }

    // 2→0: a stable high-traffic route becomes a prebake candidate (baked at the next warm).
    if (tier === RenderTier.TemplateFill || tier === RenderTier.Prebaked) {
      const next = (this.routeCounts.get(route) ?? 0) + 1;
      this.routeCounts.set(route, next);
      if (next >= this.prebakeThreshold && !this.prebakeMarked.has(route)) {
        this.prebakeMarked.add(route);
        return {
          fromTier: RenderTier.TemplateFill,
          toTier: RenderTier.Prebaked,
          routeKeyFamily,
        };
      }
    }

    return null;
  }

  /** Routes the loop has marked for prebake at the next warm (consumed by tier0-prebake.ts). */
  prebakeCandidates(): string[] {
    return [...this.prebakeMarked];
  }

  /** True once a route has been marked a prebake candidate (FR-013). */
  isPrebakeCandidate(route: string): boolean {
    return this.prebakeMarked.has(route);
  }

  /** The running 2→0 observation count for a route — for telemetry/tests (0 if never observed). */
  routeObservations(route: string): number {
    return this.routeCounts.get(route) ?? 0;
  }
}
