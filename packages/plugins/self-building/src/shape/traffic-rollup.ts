/**
 * @ever-zero/plugin-self-building — the TRAFFIC rollup: `resolved-hit` events → per-route supply stats.
 *
 * The demand rollup (ledger/rollup.ts) folds the four UNMET signals and deliberately DROPS the
 * supply-side `resolved-hit` events ("they belong to the traffic rollup, a separate artifact" —
 * §8.1). THIS is that separate artifact: it folds the `resolved-hit` stream by route into the
 * versioned per-route traffic stats the rendering-shape proposer reads — request count, the tier
 * hit/miss distribution, and accumulated generation cost (§8.1 traffic side; the meta the serve-time
 * `harvestResolvedHit` carries: request count / tier hit-miss / generation cost).
 *
 * Creds-free + deterministic (NFR-006): it is a pure fold over the same spool the demand rollup
 * drains — no model, no network, no DB. The rendering proposer (propose-rendering.ts) consumes this
 * rollup to assign tiers / a prebake set / a cache policy WITHOUT a model (FR-012, §14).
 *
 * Everything here is DATA, not code (Principle 1, NFR-001): the rollup is a diffable artifact that
 * lives alongside the demand ledger under `.ever/`.
 */

import type { DemandEvent, RenderTier } from '@ever-zero/runtime';

/** The traffic rollup schema version. Bumped on shape change (parallels DEMAND_LEDGER_VERSION). */
export const TRAFFIC_ROLLUP_VERSION = '1';

/**
 * The meta keys the serve-time `harvestResolvedHit` carries (§8.1 traffic side). All OPTIONAL — a
 * resolved-hit may carry only a subset; the fold treats every missing field as "unknown" (skipped),
 * never as zero, so a partial event never poisons the aggregate.
 */
export interface TrafficMeta {
  /** how many requests this single event represents (default 1 if absent). */
  count?: number;
  /** the render tier that served the request (0–3; the §8 RenderTier band). */
  tier?: RenderTier | number;
  /** whether the request hit cache ('l1' | 'l2') or missed and had to generate. */
  cacheHit?: 'l1' | 'l2' | 'miss';
  /** the marginal generation cost of the request (e.g. tokens/ms/USD — opaque, just summed). */
  cost?: number;
}

/** Per-route folded traffic — the supply-side counterpart to a {@link DemandLedgerEntry}. */
export interface TrafficRouteStat {
  /** the route/intent the requests were served under (the resolved-hit `intent`). */
  route: string;
  /** total requests folded into this route (sum of each event's `count`, default 1 each). */
  requests: number;
  /** the count of requests served at each render tier (the §8.1 tier hit/miss distribution). */
  tierHits: Partial<Record<RenderTier, number>>;
  /** cache-layer hit distribution across the folded requests (l1/l2/miss). */
  cacheHits: { l1: number; l2: number; miss: number };
  /** accumulated generation cost across the folded requests (0 if no event carried a cost). */
  totalCost: number;
  /** most recent observation (ISO 8601) — the recency the proposer can age decisions on. */
  lastSeen: string;
}

/** The versioned, diffable per-route traffic rollup committed alongside the demand ledger (§8.1). */
export interface TrafficRollup {
  version: string;
  /** sorted by `requests` desc (hottest first) — the order the rendering proposer walks. */
  routes: TrafficRouteStat[];
}

export interface TrafficRollupOptions {
  /** A prior committed rollup to accumulate onto (traffic persists across rollups). */
  previous?: TrafficRollup;
  /** Version stamp for the new rollup (defaults to the rollup wall-clock, ISO-8601). */
  version?: string;
  /** Clock seam for deterministic tests. */
  now?: () => Date;
}

/** Is this the supply-side `resolved-hit` event the traffic rollup folds (vs an unmet signal)? */
function isResolvedHit(event: DemandEvent): boolean {
  return event.kind === 'resolved-hit';
}

/** Read a finite, non-negative number from an unknown meta field, else `undefined`. */
function finiteNonNeg(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Narrow an unknown tier meta value to a valid RenderTier band (0–3), else `undefined`. */
function asTier(value: unknown): RenderTier | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  return value >= 0 && value <= 3 ? (value as RenderTier) : undefined;
}

/** Narrow an unknown cacheHit meta value to the l1/l2/miss layer, else `undefined`. */
function asCacheHit(value: unknown): 'l1' | 'l2' | 'miss' | undefined {
  return value === 'l1' || value === 'l2' || value === 'miss' ? value : undefined;
}

/** A fresh, zeroed per-route stat. */
function emptyStat(route: string): TrafficRouteStat {
  return {
    route,
    requests: 0,
    tierHits: {},
    cacheHits: { l1: 0, l2: 0, miss: 0 },
    totalCost: 0,
    lastSeen: '',
  };
}

/** Deep-clone a prior stat so the fold never mutates the prior committed rollup (it is immutable). */
function cloneStat(prior: TrafficRouteStat): TrafficRouteStat {
  return {
    route: prior.route,
    requests: prior.requests,
    tierHits: { ...prior.tierHits },
    cacheHits: { ...prior.cacheHits },
    totalCost: prior.totalCost,
    lastSeen: prior.lastSeen,
  };
}

/**
 * Fold a batch of demand events (only the `resolved-hit` supply side is read; unmet signals are
 * dropped — they feed the demand LEDGER) into a per-route traffic rollup, optionally onto a prior
 * committed rollup so traffic accumulates across rollups. Pure over its inputs.
 *
 * Each resolved-hit contributes `meta.count` (default 1) requests; its `meta.tier` increments that
 * tier's hit count; its `meta.cacheHit` increments the matching cache layer; its `meta.cost` is
 * summed. A missing/malformed field is SKIPPED (treated as unknown), never coerced to zero, so a
 * partial event still contributes its request count without poisoning the tier/cost aggregates.
 *
 * @param events  the drained demand events (resolved-hit are folded; others ignored)
 * @param options prior rollup to accumulate onto, version/clock seams
 */
export function foldTraffic(
  events: readonly DemandEvent[],
  options: TrafficRollupOptions = {},
): TrafficRollup {
  const now = options.now ?? (() => new Date());
  const byRoute = new Map<string, TrafficRouteStat>();

  // Seed the accumulator with the prior committed rollup so traffic persists across rollups.
  for (const prior of options.previous?.routes ?? []) {
    byRoute.set(prior.route, cloneStat(prior));
  }

  for (const event of events ?? []) {
    if (!isResolvedHit(event)) continue; // unmet signals feed the demand ledger, not traffic.
    const route = event.intent;
    if (typeof route !== 'string' || route.length === 0) continue;

    const stat = byRoute.get(route) ?? emptyStat(route);
    const meta = (event.meta ?? {}) as Record<string, unknown>;

    const count = finiteNonNeg(meta['count']) ?? 1;
    stat.requests += count;

    const tier = asTier(meta['tier']);
    if (tier !== undefined) {
      stat.tierHits[tier] = (stat.tierHits[tier] ?? 0) + count;
    }

    const cacheHit = asCacheHit(meta['cacheHit']);
    if (cacheHit !== undefined) {
      stat.cacheHits[cacheHit] += count;
    }

    const cost = finiteNonNeg(meta['cost']);
    if (cost !== undefined) {
      stat.totalCost += cost;
    }

    if (typeof event.at === 'string' && event.at > stat.lastSeen) {
      stat.lastSeen = event.at;
    }

    byRoute.set(route, stat);
  }

  // Hottest first — the order the rendering proposer walks (promote the heaviest traffic first).
  const routes = [...byRoute.values()].sort(
    (a, b) => b.requests - a.requests || (a.lastSeen < b.lastSeen ? 1 : -1),
  );

  return {
    version: options.version ?? now().toISOString(),
    routes,
  };
}

/** A spool the traffic rollup can drain (same shape the demand rollup drains — one drain, one fold). */
export interface TrafficSpool {
  drain(): DemandEvent[];
}

/**
 * The OFFLINE traffic-rollup step: drain the spool and fold the resolved-hit stream onto the prior
 * committed rollup. NOTE: drains the spool ONCE — if you also run the demand rollup, fold a captured
 * batch through both {@link foldTraffic} and the demand `foldEvents` rather than draining twice.
 */
export function trafficRollupFromSpool(
  spool: TrafficSpool,
  options: TrafficRollupOptions = {},
): TrafficRollup {
  return foldTraffic(spool.drain(), options);
}
