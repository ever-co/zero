/**
 * @ever-zero/e2e — operator signals derived from accumulated traces (FR-021/023, §76.2/§76.3).
 *
 * The four numbers the operator watches: tier mix, cache hit-rate, per-route faithfulness, and
 * cost-per-route (descending). Healthy bands per §76.2 (>=90% at tier 0/1; cache 90-98%). These are
 * SIGNALS, not gates — a high cost band directs attention, it never fails a render (edge case).
 */

import { z } from "zod";

import type { GenerationTrace } from "./spans.js";

/** Per-route faithfulness rollup (p50 + per-route min) — mirrors @ever-zero/eval's PerRouteFaithfulness. */
export const PerRouteFaithfulness = z.object({
  route: z.string(),
  p50: z.number(),
  min: z.number(),
});
export type PerRouteFaithfulness = z.infer<typeof PerRouteFaithfulness>;

/** Cost-per-route as a live descending grouping with Table-7 bands (§76.3). */
export const CostPerRoute = z.object({
  route: z.string(),
  usdPer1k: z.number().nonnegative(),
  band: z.string(), // Table-7 band; ">= $1-4" is a SIGNAL, not a failure
});
export type CostPerRoute = z.infer<typeof CostPerRoute>;

/** The four operator signals (FR-021). */
export const OperatorSignals = z.object({
  tierMix: z.object({
    tier0_1: z.number(),
    tier2: z.number(),
    tier3: z.number(),
  }),
  cacheHitRate: z.number().min(0).max(1),
  perRouteFaithfulness: z.array(PerRouteFaithfulness),
  costPerRoute: z.array(CostPerRoute),
});
export type OperatorSignals = z.infer<typeof OperatorSignals>;

/**
 * Table-7 cost-band boundaries in $/1k requests (§76.3), ascending. Exported so the band labels and
 * any caller that wants to render the legend share ONE source of truth; the {@link costBand} mapping
 * is derived from this table.
 */
export const COST_BANDS: ReadonlyArray<{ readonly upTo: number; readonly label: string }> = [
  { upTo: 0.04, label: "<$0.04" },
  { upTo: 1, label: "$0.04-1" },
  { upTo: 4, label: "$1-4" },
  { upTo: Infinity, label: ">=$4" },
] as const;

/** Table-7 cost bands (§76.3). A high band is a signal, not a failure (edge case). */
export function costBand(usdPer1k: number): string {
  // First band whose upper bound the value is strictly under (the last band is unbounded).
  return (COST_BANDS.find((b) => usdPer1k < b.upTo) ?? COST_BANDS[COST_BANDS.length - 1]!).label;
}

/**
 * Group cost per route descending (FR-023, §76.3). Sums `ever.cost_usd` attributes per route over
 * the traces and normalises to $/1k requests.
 */
export function costPerRoute(traces: GenerationTrace[]): CostPerRoute[] {
  const byRoute = new Map<string, { cost: number; count: number }>();
  for (const t of traces) {
    const entry = byRoute.get(t.route) ?? { cost: 0, count: 0 };
    entry.cost += t.agent.costUsd;
    entry.count += 1;
    byRoute.set(t.route, entry);
  }
  return [...byRoute.entries()]
    .map(([route, { cost, count }]) => {
      const usdPer1k = count > 0 ? (cost / count) * 1000 : 0;
      return { route, usdPer1k, band: costBand(usdPer1k) };
    })
    .sort((a, b) => b.usdPer1k - a.usdPer1k); // descending (§76.3)
}

/** Tier share across traces (healthy: >=90% at tier 0/1 — §76.2). */
function tierMix(traces: GenerationTrace[]): OperatorSignals["tierMix"] {
  if (traces.length === 0) return { tier0_1: 0, tier2: 0, tier3: 0 };
  let lo = 0;
  let t2 = 0;
  let t3 = 0;
  for (const t of traces) {
    // The served tier is the provenance tier of the request's first span.
    const tier = t.spans[0]?.provenance.tier ?? 0;
    if (tier <= 1) lo += 1;
    else if (tier === 2) t2 += 1;
    else t3 += 1;
  }
  const n = traces.length;
  return { tier0_1: lo / n, tier2: t2 / n, tier3: t3 / n };
}

/** Exact + semantic cache hit-rate across traces (healthy 90-98% — §76.2). */
function cacheHitRate(traces: GenerationTrace[]): number {
  if (traces.length === 0) return 0;
  const hits = traces.reduce((n, t) => {
    const cache = t.spans[0]?.provenance.cache ?? "miss";
    return cache === "hit-exact" || cache === "hit-semantic" ? n + 1 : n;
  }, 0);
  return hits / traces.length;
}

/**
 * Derive the four operator signals from accumulated traces + the per-route faithfulness rollup
 * (FR-021). The faithfulness rollup comes from the render harness (@ever-zero/eval); the other three are
 * computed from the traces this contribution recorded.
 */
export function deriveSignals(
  traces: GenerationTrace[],
  perRouteFaithfulness: PerRouteFaithfulness[],
): OperatorSignals {
  return {
    tierMix: tierMix(traces),
    cacheHitRate: cacheHitRate(traces),
    perRouteFaithfulness,
    costPerRoute: costPerRoute(traces),
  };
}
