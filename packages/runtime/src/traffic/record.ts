/**
 * Per-route demand recording (§8.1, FR-014): counts, recency, tier hit/miss, generation cost.
 *
 * The recorder folds each served-request DemandSignal (from the "request:served" hook) into a
 * per-route accumulator. This is the raw demand the rollup (rollup.ts) turns into the committed,
 * diffable TrafficArtifact. It is FACTS/STATE — never code (Constitution Principle 1).
 *
 * Grounding: §8.1, FR-013, FR-014, data-model RouteDemand. Nothing invented.
 */

import type { DemandSignal } from "../hooks.js";
import type { RenderTier, RouteDemand } from "../types.js";

/** Mutable per-route accumulator the rollup snapshots. */
interface RouteAccumulator {
  route: string;
  requestCount: number;
  lastSeen: string;
  tierHits: Map<RenderTier, number>;
  generationCostMs: number;
  generationCostUsd: number;
  prebakeCandidate: boolean;
}

/**
 * Coerce a possibly-malformed numeric cost into a finite, non-negative number. The hot path never
 * re-validates upstream output (§75.3); a NaN/Infinity/negative cost would otherwise poison the
 * cumulative total and the diffable artifact. Returns `0` for any non-finite or negative input.
 */
function nonNegativeFinite(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Accumulates per-route demand from served-request signals. In-memory; snapshotted at rollup. */
export class TrafficRecorder {
  private readonly byRoute = new Map<string, RouteAccumulator>();

  /** Fold one served-request signal into the per-route demand (idempotent per request). */
  record(signal: DemandSignal): void {
    const acc =
      this.byRoute.get(signal.route) ??
      this.makeAccumulator(signal.route, signal.at);

    acc.requestCount += 1;
    // ISO-8601 timestamps compare lexicographically; keep the most recent. A non-string `at`
    // (malformed upstream) is ignored rather than clobbering a good lastSeen.
    if (typeof signal.at === "string" && signal.at > acc.lastSeen) acc.lastSeen = signal.at;
    acc.tierHits.set(signal.tier, (acc.tierHits.get(signal.tier) ?? 0) + 1);
    acc.generationCostMs += nonNegativeFinite(signal.generationCostMs);
    acc.generationCostUsd += nonNegativeFinite(signal.generationCostUsd);

    this.byRoute.set(signal.route, acc);
  }

  /** Build a fresh zeroed accumulator for a route (DRY — the one place defaults live). */
  private makeAccumulator(route: string, at: string): RouteAccumulator {
    return {
      route,
      requestCount: 0,
      lastSeen: typeof at === "string" ? at : new Date(0).toISOString(),
      tierHits: new Map<RenderTier, number>(),
      generationCostMs: 0,
      generationCostUsd: 0,
      prebakeCandidate: false,
    };
  }

  /** Mark a route a prebake candidate (set by the promotion loop's 2→0 decision, FR-013). */
  markPrebakeCandidate(route: string): void {
    const acc = this.byRoute.get(route);
    if (acc) acc.prebakeCandidate = true;
  }

  /** Materialize an accumulator into an immutable RouteDemand record (DRY — one shape, one place). */
  private toDemand(acc: RouteAccumulator): RouteDemand {
    const tierHits: Partial<Record<RenderTier, number>> = {};
    for (const [tier, n] of acc.tierHits) tierHits[tier] = n;

    const demand: RouteDemand = {
      route: acc.route,
      requestCount: acc.requestCount,
      lastSeen: acc.lastSeen,
      tierHits,
      generationCostMs: acc.generationCostMs,
      prebakeCandidate: acc.prebakeCandidate,
    };
    if (acc.generationCostUsd > 0) demand.generationCostUsd = acc.generationCostUsd;
    return demand;
  }

  /** Snapshot the current demand as immutable RouteDemand records (for rollup). */
  snapshot(): RouteDemand[] {
    const out: RouteDemand[] = [];
    for (const acc of this.byRoute.values()) out.push(this.toDemand(acc));
    return out;
  }

  /**
   * Peek the current rolled-up demand for ONE route, or `undefined` if it has none recorded. A
   * single-route view for telemetry/tests without snapshotting every route.
   *
   * @param route the route path to inspect
   */
  get(route: string): RouteDemand | undefined {
    const acc = this.byRoute.get(route);
    return acc ? this.toDemand(acc) : undefined;
  }

  /** The distinct route paths with recorded demand (for telemetry/tests). */
  routes(): string[] {
    return [...this.byRoute.keys()];
  }

  /** Number of distinct routes with recorded demand. */
  size(): number {
    return this.byRoute.size;
  }

  /** Discard ALL recorded demand — for a recorder reused across rollup epochs/tests. */
  reset(): void {
    this.byRoute.clear();
  }
}
