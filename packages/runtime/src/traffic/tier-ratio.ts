/**
 * NFR-001 (003-runtime-lifecycle) — the SERVED-TIER ratio measurement.
 *
 * The spec's headline performance target: for a representative traffic mix, ≥90% of served responses
 * MUST come from Tier-0/1 (Prebaked / CachedGen — the cache-first cheap bands), so the costly Tier-2/3
 * generation path is the exception, not the rule (§8 Figure 4, Table 3; NFR-001). The cache-first
 * ORDERING is already proven (runtime-e2e tier order); what was UNMEASURED is the RATIO itself.
 *
 * This module is that measurement: a tiny, allocation-light aggregate over the SAME `request:served`
 * DemandSignal the traffic recorder folds (every served response, hit OR miss, carries `tier`). It
 * builds the served-tier histogram across all routes and computes the Tier-0/1 fraction, with a
 * `meetsTarget()` check against the NFR-001 bar. It is read-only telemetry — it changes no behaviour;
 * it only OBSERVES, so the target the spec states can be asserted (in a test) and surfaced (off the
 * existing demand hook) rather than left implicit.
 *
 * Grounding: §8 (the tier ladder), §8.1 (the per-route demand atom), NFR-001 (the ≥90% target).
 */

import type { DemandSignal } from "../hooks.js";
import type { RenderTier } from "../types.js";

/** The NFR-001 target: at least this fraction of served responses come from Tier-0/1 (§8, NFR-001). */
export const TIER01_RATIO_TARGET = 0.9;

/** The cheap, cache-first tiers the NFR-001 ratio counts (Prebaked = 0, CachedGen = 1). */
const TIER01: ReadonlySet<RenderTier> = new Set<RenderTier>([0 as RenderTier, 1 as RenderTier]);

/** A served-tier histogram + the derived Tier-0/1 ratio (the NFR-001 measurement). */
export interface TierRatioReport {
  /** Count of served responses per tier (0..3), e.g. `{ 0: 4, 1: 12, 3: 1 }`. */
  readonly tierHits: Partial<Record<RenderTier, number>>;
  /** Total served responses observed (the histogram's denominator). */
  readonly total: number;
  /** Served responses from Tier-0/1 (Prebaked + CachedGen). */
  readonly tier01: number;
  /** The Tier-0/1 fraction in [0, 1] — `tier01 / total` (0 when nothing observed). */
  readonly ratio: number;
  /** TRUE iff `ratio >= TIER01_RATIO_TARGET` AND at least one response was observed (NFR-001). */
  readonly meetsTarget: boolean;
}

/**
 * Accumulates the SERVED-TIER histogram from `request:served` signals and reports the NFR-001
 * Tier-0/1 ratio. In-memory + monotonic; `reset()` clears it for reuse across epochs/tests.
 *
 * Wire it by tapping the runtime's demand hook — `runtime.hooks.hook("request:served", s => meter
 * .record(s))` — so it observes EVERY served response (hit or miss) off the hot path, exactly like the
 * traffic recorder. It never blocks the response (the hook is fire-and-forget at Persist, §8.1/§15.2).
 */
export class TierRatioMeter {
  private readonly hits = new Map<RenderTier, number>();
  private totalCount = 0;

  /** Fold one served-request signal into the served-tier histogram (hit OR miss — every response). */
  record(signal: Pick<DemandSignal, "tier">): void {
    this.hits.set(signal.tier, (this.hits.get(signal.tier) ?? 0) + 1);
    this.totalCount += 1;
  }

  /** Total served responses observed so far (the ratio denominator). */
  total(): number {
    return this.totalCount;
  }

  /** Compute the current NFR-001 report — the histogram + the derived Tier-0/1 ratio + the target check. */
  report(): TierRatioReport {
    return tierRatioOf(this.hits, this.totalCount);
  }

  /** Discard ALL observed signals — for a meter reused across rollup epochs / tests. */
  reset(): void {
    this.hits.clear();
    this.totalCount = 0;
  }
}

/**
 * Compute the NFR-001 {@link TierRatioReport} from a raw served-tier histogram. Pure — the building
 * block both {@link TierRatioMeter.report} and ad-hoc callers (e.g. summing a {@link RouteDemand}'s
 * `tierHits` across routes) share. `total` is taken as given (or recomputed from the histogram when
 * omitted) so a caller can fold pre-aggregated per-route `tierHits` straight in.
 */
export function tierRatioOf(
  tierHits: ReadonlyMap<RenderTier, number> | Partial<Record<RenderTier, number>>,
  total?: number,
): TierRatioReport {
  const entries: Array<[RenderTier, number]> =
    tierHits instanceof Map
      ? [...tierHits.entries()]
      : (Object.entries(tierHits).map(([k, v]) => [Number(k) as RenderTier, v ?? 0]) as Array<
          [RenderTier, number]
        >);

  const hist: Partial<Record<RenderTier, number>> = {};
  let observed = 0;
  let tier01 = 0;
  for (const [tier, n] of entries) {
    const count = Number.isFinite(n) && n > 0 ? n : 0;
    if (count === 0) continue;
    hist[tier] = (hist[tier] ?? 0) + count;
    observed += count;
    if (TIER01.has(tier)) tier01 += count;
  }

  const denom = total ?? observed;
  const ratio = denom > 0 ? tier01 / denom : 0;
  return {
    tierHits: hist,
    total: denom,
    tier01,
    ratio,
    // A zero-traffic mix does NOT vacuously "meet" the target — the ratio is undefined with no data.
    meetsTarget: denom > 0 && ratio >= TIER01_RATIO_TARGET,
  };
}
