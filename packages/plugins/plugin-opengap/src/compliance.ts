/**
 * @ever-zero/plugin-opengap — compliance/ -> 039 risk-tier mapping (FR-009).
 *
 * `mapComplianceTier` reads + normalizes the standard's `risk_tier`
 * (low|standard|high|critical passthrough; `medium` -> `standard`) and SELECTS the 039 posture via
 * an injected posture-selector seam (a scripted FAKE in tests; the real 039 engine when it lands).
 * The plugin DEFINES no tier/framework/gate; SEC is the only honored built-in (others -> `partial`).
 *
 * NOTE: `RiskTier`/`GovernancePosture` are RECONCILED (contract Divergence 1) — 039 has landed, so
 * these types now come from `@ever-zero/core` via the contract re-export (additive; no public API change).
 */

import type {
  GovernancePosture,
  OpenGapCompliance,
  RiskTier,
  SelectPosture,
} from "./contract.js";

/** The Ever Zero built-in compliance framework (the ONLY one honored here). */
export const BUILTIN_FRAMEWORK = "sec";

/**
 * Normalize the standard's `risk_tier` onto Ever Zero's four-tier ladder. `low|standard|high|critical`
 * pass through; the paper's `medium` variant maps to `standard`; absent maps to `standard` (a sane
 * default). Pure + deterministic — fully testable today without the 039 engine.
 *
 * TODO([NEEDS CLARIFICATION] T020/T050 — Risk-tier normalization + mapping). The exact tier-by-tier
 * 1:1 map onto Ever Zero's native `RiskTier`/posture and the tighten-only enforcement floor are finalized
 * with feature 039 (this passthrough + `medium`->`standard` normalization is the proposed default).
 * → spec.md "Clarifications" (item: Risk-tier normalization + mapping); plan.md "Complexity & Risks"
 *   (spec↔paper `risk_tier` divergence). ROUTED TO GOVERNANCE (coordinate with 039).
 */
export function toRiskTier(t: OpenGapCompliance["risk_tier"]): RiskTier {
  switch (t) {
    case "low":
      return "low";
    case "high":
      return "high";
    case "critical":
      return "critical";
    case "medium": // paper variant -> Ever Zero ladder
    case "standard":
    case undefined:
    default:
      return "standard";
  }
}

/**
 * Map a recognized `compliance` block onto the 039 governance posture: normalize the tier, then
 * SELECT the posture via the injected selector (the real 039 engine when it lands; a scripted FAKE in
 * tests). The plugin DEFINES no tier/framework/gate — it only maps a tier. SEC is the
 * only honored built-in framework; every other named framework is reported `partial` by the support
 * record (see ./support.ts), not here.
 */
export function mapComplianceTier(
  compliance: OpenGapCompliance,
  selectPosture: SelectPosture,
): GovernancePosture {
  const tier = toRiskTier(compliance.risk_tier);
  return selectPosture(tier);
}
