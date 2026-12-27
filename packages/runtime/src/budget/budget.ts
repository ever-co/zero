/**
 * Denial-of-wallet defense (§76.5; NFR-010) — the enforcement SEAM.
 *
 * The runtime ALWAYS owns two backstops regardless of where cap POLICY lives:
 *   1. single-flight (concurrency/single-flight.ts) — coalesce identical misses, and
 *   2. the cheap-tier-default backstop — when a budget breaches, DEGRADE to Tier-0/1 cached/template
 *      rather than synthesise (§76.5 onBreach: "degrade-cheap-tier").
 *
 * TODO(M-clarify): whether per-client/per-route cap ENFORCEMENT lives here or in an adjacent
 *   security/policy feature is an open clarification (§76.5 spreads budgets across request/route/
 *   global without pinning ownership). This module carries the seam + the backstop the runtime owns
 *   unconditionally; the cap-policy SOURCE is injected, so moving ownership later changes only the
 *   source, not the runtime's behaviour.
 *
 * Grounding: §76.5, NFR-010, data-model Budget, plan Risk. Nothing invented.
 */

import type { Budget, BudgetScope, RenderTier } from "../types.js";
import { RenderTier as Tier } from "../types.js";

/** A per-scope spend accumulator the breach check reads. Injected; not necessarily owned here. */
export interface SpendMeter {
  /** Current spend (USD) for a scope key (client id, route, or "global"). */
  spent(scopeKey: string): number;
  /** Record additional spend against a scope key. */
  add(scopeKey: string, usd: number): void;
}

/** An in-memory spend meter — the default; a deployment swaps in a durable/rate-limited one. */
export class InMemorySpendMeter implements SpendMeter {
  private readonly totals = new Map<string, number>();
  spent(scopeKey: string): number {
    return this.totals.get(scopeKey) ?? 0;
  }
  add(scopeKey: string, usd: number): void {
    // Ignore non-finite/negative deltas so a bad caller cannot corrupt or "refund" the accumulator.
    if (!Number.isFinite(usd) || usd <= 0) return;
    this.totals.set(scopeKey, this.spent(scopeKey) + usd);
  }
  /** Reset one scope key (or all keys when omitted) — for test teardown / a billing-cycle rollover. */
  reset(scopeKey?: string): void {
    if (scopeKey === undefined) this.totals.clear();
    else this.totals.delete(scopeKey);
  }
}

/**
 * A render-degradation marker stamped on a served outcome when the runtime served a SAFE, cheaper
 * render in place of the full synthesis the request would otherwise have produced (029 spec
 * Clarification #3 — budget-out). Today the single kind is `"simplified"`:
 * the budget-exhausted Tier-2 fallback (the safe template the runtime ALREADY serves when the
 * synthesis budget is spent before any heal attempt completes). It is ADDITIVE METADATA — it changes
 * NOTHING about the rendered content, it only lets a render kit surface a SUBTLE "simplified view"
 * indicator on that render (kit-html reads `UIPlan.meta.degraded`; see {@link simplifiedViewMeta}).
 * An open string union so a future degradation kind can be added without forking the contract.
 */
export type RenderDegradation = "simplified" | (string & {});

/**
 * The metadata fragment a project/persist stage stamps onto the SERVED outcome (the kit's
 * `UIPlan.meta`) when a budget-exhausted Tier-2 fallback is served, so the render kit can surface the
 * subtle "simplified view" indicator (029 budget-out). Additive + inert — it carries
 * no content, only the `degraded: "simplified"` flag. The render's actual content is unchanged; only a
 * kit that opts in renders anything for it (kit-html's indicator is config-gated + disable-able).
 */
export function simplifiedViewMeta(): { readonly degraded: RenderDegradation } {
  return { degraded: "simplified" };
}

/** The decision the budget guard returns for a would-be generation. */
export interface BudgetDecision {
  /** Whether full synthesis (Tier-3) is permitted, or we must degrade. */
  allowSynthesis: boolean;
  /** The maximum tier permitted right now (degrade backstop, §76.5). */
  maxTier: RenderTier;
  /** Why, for telemetry. */
  reason: "within-budget" | "degrade-cheap-tier";
  /** When degraded, WHICH scope breached its cap — for attribution/telemetry (additive). */
  breachedScope?: BudgetScope;
  /** When degraded, the scope KEY that breached (e.g. "route:/jobs") — for attribution (additive). */
  breachedKey?: string;
  /**
   * When this decision DEGRADED the render because the synthesis budget was exhausted (029 budget-out): the marker the served safe Tier-2 fallback carries so a render kit can
   * surface a SUBTLE "simplified view" indicator on it. `"simplified"` on a `degrade-cheap-tier`
   * decision; ABSENT on a `within-budget` decision (no degradation, nothing to flag). Additive: a
   * caller that ignores it sees byte-identical behavior — the indicator is purely a render-kit affordance
   * (kit-html, config-gated + disable-able), never a content/behavior change here.
   */
  degraded?: RenderDegradation;
}

/** Options for {@link evaluateBudget} — all OPTIONAL, defaulting to the current behavior (additive). */
export interface EvaluateBudgetOptions {
  /**
   * The maximum tier permitted on a breach. Defaults to {@link RenderTier.CachedGen} (Tier-1) — the
   * documented §76.5 "degrade-cheap-tier" backstop, unchanged. A deployment that prefers prebaked-
   * only on breach can pass {@link RenderTier.Prebaked}.
   */
  degradeTier?: RenderTier;
}

/**
 * Evaluate the budget for a request. When any applicable scope is over cap, return a degrade
 * decision capping the tier at CachedGen (Tier-1) so the runtime serves cached/cheap output rather
 * than paying for synthesis (§76.5 backstop). With no caps configured, synthesis is allowed.
 *
 * Scopes are checked in the order they appear in `budgets`; the FIRST breach wins and is attributed
 * on the decision (`breachedScope`/`breachedKey`). A cap that is `undefined`, non-finite, or negative
 * is skipped (it cannot meaningfully bound spend).
 *
 * @param budgets   the configured caps across client/route/global scopes (§76.5).
 * @param scopeKeys the per-request identifiers that resolve each scope to a meter key.
 * @param meter     the injected spend accumulator the breach check reads.
 * @param options   OPTIONAL knobs (e.g. the degrade tier) — defaults preserve current behavior.
 */
export function evaluateBudget(
  budgets: readonly Budget[],
  scopeKeys: { client?: string; route?: string },
  meter: SpendMeter,
  options: EvaluateBudgetOptions = {},
): BudgetDecision {
  const degradeTier = options.degradeTier ?? Tier.CachedGen;
  for (const b of budgets) {
    if (b.capUsd === undefined || !Number.isFinite(b.capUsd) || b.capUsd < 0) continue;
    const key = scopeKeyFor(b.scope, scopeKeys);
    if (key === undefined) continue;
    if (meter.spent(key) >= b.capUsd) {
      // onBreach is always "degrade-cheap-tier" (the only documented action, §76.5). The budget was
      // exhausted, so the served safe cheaper render is FLAGGED degraded ("simplified") — additive
      // metadata for a render kit's subtle "simplified view" indicator (029 budget-out),
      // never a content/behavior change here.
      return {
        allowSynthesis: false,
        maxTier: degradeTier,
        reason: "degrade-cheap-tier",
        breachedScope: b.scope,
        breachedKey: key,
        degraded: "simplified",
      };
    }
  }
  return { allowSynthesis: true, maxTier: Tier.Synthesis, reason: "within-budget" };
}

/**
 * Resolve the meter key for a scope given the request identifiers, or `undefined` when the request
 * carries no identifier for that scope (the cap then cannot breach). Exported so callers can record
 * spend against the SAME key the breach check reads (keeping attribution consistent).
 */
export function scopeKeyFor(
  scope: BudgetScope,
  keys: { client?: string; route?: string },
): string | undefined {
  switch (scope) {
    case "client":
      return keys.client !== undefined ? `client:${keys.client}` : undefined;
    case "route":
      return keys.route !== undefined ? `route:${keys.route}` : undefined;
    case "global":
      return "global";
    default:
      return undefined; // defensive: an unknown scope never resolves a key (no accidental breach)
  }
}
