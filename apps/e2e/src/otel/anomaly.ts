/**
 * @ever-zero/e2e — anomaly alerts on spikes vs baseline (FR-022, §76.2/§51).
 *
 * Fires BEFORE users are affected: a Tier-3 share spike, an eval-score (faithfulness) drop, or an
 * injection-pattern match. A persistently-high cost band is a SIGNAL, not an alert (edge case) — it
 * surfaces through cost-per-route, never here.
 */

import { z } from "zod";

import type { OperatorSignals } from "./signals.js";

/** One anomaly alert (FR-022). */
export const AnomalyAlert = z.object({
  kind: z.enum(["tier3-spike", "eval-score-drop", "injection-pattern-match"]),
  route: z.string().optional(),
  observed: z.number(),
  baseline: z.number(),
  firedAt: z.string(), // ISO — "before users are affected"
});
export type AnomalyAlert = z.infer<typeof AnomalyAlert>;

/** Tunable baselines/thresholds for anomaly detection (defaults from §76.2 healthy bands). */
export interface AnomalyBaseline {
  /** Healthy Tier-3 share; a spike above `tier3Share + tier3Delta` fires (default 0.10 + 0.10). */
  readonly tier3Share: number;
  readonly tier3Delta: number;
  /** Healthy per-route faithfulness p50 floor; a drop below it fires (default 0.95). */
  readonly faithfulnessFloor: number;
  /** Per-route injection-pattern hit counts observed this window, keyed by route. */
  readonly injectionHits?: Readonly<Record<string, number>>;
  /**
   * Minimum injection-hit COUNT (per route) that fires an `injection-pattern-match` alert
   * (default {@link DEFAULT_INJECTION_FLOOR} = 1, i.e. "any hit"). Raise it to suppress single noisy
   * matches; values below 1 are clamped to 1 (a zero/negative floor would alert on no evidence).
   */
  readonly injectionFloor?: number;
}

/** Default injection-hit floor: a single observed hit fires the alert (current behavior). */
export const DEFAULT_INJECTION_FLOOR = 1 as const;

/** The §76.2 healthy-band defaults. */
export const DEFAULT_BASELINE: AnomalyBaseline = {
  tier3Share: 0.1,
  tier3Delta: 0.1,
  faithfulnessFloor: 0.95,
  injectionFloor: DEFAULT_INJECTION_FLOOR,
};

/**
 * Emit anomaly alerts on spikes vs baseline (FR-022). Pure function of the current signals + the
 * baseline; the caller decides where to route the alerts. A high cost band is intentionally NOT an
 * alert here (edge case).
 */
export function detectAnomalies(
  signals: OperatorSignals,
  baseline: AnomalyBaseline = DEFAULT_BASELINE,
  now: () => string = () => new Date().toISOString(),
): AnomalyAlert[] {
  const alerts: AnomalyAlert[] = [];

  // Tier-3 spike: the share at tier 3 rose well above the healthy baseline.
  const tier3Ceiling = baseline.tier3Share + baseline.tier3Delta;
  if (signals.tierMix.tier3 > tier3Ceiling) {
    alerts.push({
      kind: "tier3-spike",
      observed: signals.tierMix.tier3,
      baseline: baseline.tier3Share,
      firedAt: now(),
    });
  }

  // Eval-score drop: any route whose faithfulness p50 fell below the floor.
  for (const r of signals.perRouteFaithfulness) {
    if (r.p50 < baseline.faithfulnessFloor) {
      alerts.push({
        kind: "eval-score-drop",
        route: r.route,
        observed: r.p50,
        baseline: baseline.faithfulnessFloor,
        firedAt: now(),
      });
    }
  }

  // Injection-pattern match: any route whose observed injection hits reach the floor this window.
  // The floor is clamped to >= 1 so a zero/negative floor can never alert on no evidence; the
  // default (1) preserves the historical "any hit fires" behavior.
  const injectionFloor = Math.max(1, baseline.injectionFloor ?? DEFAULT_INJECTION_FLOOR);
  for (const [route, hits] of Object.entries(baseline.injectionHits ?? {})) {
    if (hits >= injectionFloor) {
      alerts.push({
        kind: "injection-pattern-match",
        route,
        observed: hits,
        baseline: 0,
        firedAt: now(),
      });
    }
  }

  return alerts;
}
