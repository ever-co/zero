/**
 * @ever-zero/core · governance/risk-tier.ts — the four ordered governance tiers + their order, the safe
 * default, and the tier guard/compare (039-risk-tiers; native, generic phrasing — NO product or
 * regulator names). FR-001 (the tier), FR-002 (the default), FR-009 (the monotonic order), FR-016
 * (an unknown value is rejected, never defaulted). CON-001 (additive — an absent block is a no-op).
 *
 * VENDORED — these names/shapes are a faithful copy of the AUTHORITATIVE spec contract
 * `docs/specs/039-risk-tiers/contracts/risk-tier.ts` (the spec copy is authoritative), split across
 * the governance/*.ts slice files per the spec Project Structure. PURE TYPES + pure functions only:
 * NO IO, NO vendor import (Constitution Principle 8 — @ever-zero/core is IO-free).
 */

/** The four ordered governance tiers (FR-001). The order defines monotonicity (FR-009). */
export type RiskTier = "low" | "standard" | "high" | "critical";

/** Ascending strictness order — the basis of the monotonicity invariant (FR-009). */
export const RISK_TIER_ORDER: readonly RiskTier[] = ["low", "standard", "high", "critical"];

/** The safe default when no `compliance:` block / `risk_tier` is declared (FR-002). */
export const DEFAULT_RISK_TIER: RiskTier = "standard";

/** Whether a value is one of the four tiers — an unknown value is rejected, never defaulted (FR-016). */
export function isRiskTier(value: unknown): value is RiskTier {
  return typeof value === "string" && (RISK_TIER_ORDER as readonly string[]).includes(value);
}

/** Compare tiers by strictness: < 0 if a is laxer, 0 if equal, > 0 if a is stricter (FR-009). */
export function compareRiskTier(a: RiskTier, b: RiskTier): number {
  return RISK_TIER_ORDER.indexOf(a) - RISK_TIER_ORDER.indexOf(b);
}
