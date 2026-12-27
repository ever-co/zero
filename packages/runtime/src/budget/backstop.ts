/**
 * The maxTier/budget BACKSTOP resolver the generate stage consults (§76.5, NFR-010).
 *
 * `generate.ts` honours an optional `maxTier(ctx) => RenderTier` ceiling (the degrade backstop) but
 * `createRuntime` historically never passed one, so the backstop was unreachable on the live path.
 * This module binds the runtime's own {@link evaluateBudget} backstop into that seam: it resolves
 * the per-request scope keys (client/route) from the pipeline context, evaluates the configured caps
 * against the injected spend meter, and returns the permitted tier ceiling. With NO caps configured
 * (the default) it returns {@link RenderTier.Synthesis} — i.e. NO cap, exactly the prior behaviour —
 * so binding the resolver is additive: generate's `capTier` becomes a no-op until a cap breaches.
 *
 * Grounding: §76.5, NFR-010, data-model Budget; generate.ts maxTier seam. Nothing invented.
 */

import { evaluateBudget, InMemorySpendMeter, type SpendMeter } from "./budget.js";
import type { PipelineContext } from "../pipeline/context.js";
import type { Budget, RenderTier } from "../types.js";
import { RenderTier as Tier } from "../types.js";

/** Wiring for {@link makeMaxTierResolver}. Every field is OPTIONAL; defaults = no cap. */
export interface MaxTierResolverDeps {
  /**
   * The configured denial-of-wallet caps across client/route/global scopes (§76.5). EMPTY by default
   * (no cap → full synthesis permitted), which preserves the prior behaviour exactly.
   */
  budgets?: readonly Budget[];
  /**
   * The spend accumulator the breach check reads. Defaults to an in-process {@link InMemorySpendMeter};
   * a deployment swaps in a durable/rate-limited meter. Exposed so a caller can record spend against
   * the SAME meter the backstop reads.
   */
  meter?: SpendMeter;
  /**
   * The tier to degrade to on a breach. Defaults to the documented §76.5 `degrade-cheap-tier`
   * (Tier-1 cached). A deployment that prefers prebaked-only on breach passes {@link RenderTier.Prebaked}.
   */
  degradeTier?: RenderTier;
}

/**
 * The resolver bound into the generate stage's `maxTier` seam, plus the meter it reads — exposed so
 * the runtime (or a test) can record spend against the same accumulator the backstop evaluates.
 */
export interface MaxTierResolver {
  /** The `maxTier(ctx)` callback generate consults to cap the selected tier (§76.5). */
  maxTier: (ctx: PipelineContext) => RenderTier;
  /** The spend meter the resolver reads (and a deployment writes metered USD into). */
  meter: SpendMeter;
}

/**
 * Build the maxTier/budget backstop resolver. The returned `maxTier(ctx)` resolves the request's
 * client/route scope keys, evaluates the caps against the meter, and returns the permitted ceiling:
 *  - no caps configured → {@link RenderTier.Synthesis} (NO cap; the default, prior behaviour), else
 *  - a breached scope → the degrade tier (Tier-1 cached by default), so generate's `capTier` degrades
 *    a would-be Tier-3 synthesis to the cheap tier rather than paying for the model (§76.5 backstop).
 *
 * @param deps OPTIONAL caps + meter + degrade tier; all default to the no-cap, current behaviour.
 */
export function makeMaxTierResolver(deps: MaxTierResolverDeps = {}): MaxTierResolver {
  const budgets = deps.budgets ?? [];
  const meter = deps.meter ?? new InMemorySpendMeter();
  const options = deps.degradeTier !== undefined ? { degradeTier: deps.degradeTier } : {};

  const maxTier = (ctx: PipelineContext): RenderTier => {
    // Fast path: with no caps the backstop can never breach — return the uncapped ceiling directly
    // (this is the documented default = no cap, identical to passing no `maxTier` at all).
    if (budgets.length === 0) return Tier.Synthesis;
    const scopeKeys = {
      client: ctx.request?.visitorClass.role,
      route: ctx.request?.route,
    };
    return evaluateBudget(budgets, scopeKeys, meter, options).maxTier;
  };

  return { maxTier, meter };
}
