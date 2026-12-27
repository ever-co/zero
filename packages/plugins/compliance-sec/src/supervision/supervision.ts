/**
 * @ever-zero/compliance-sec · supervision/supervision.ts — Reg BI Supervision: a MINIMUM RiskTier + the
 * supervised posture tightening (047-compliance-sec; U2/T009). FR-004 (the supervisory floor; raise-
 * only), FR-008 (tighten-only), NFR-006 (no SEC type crosses the seam).
 *
 * Supervision binds Regulation Best Interest (Reg BI) / the Exchange Act supervisory duty onto the
 * native 039 risk-tier engine as a MINIMUM over the existing `RiskTier`. It mints no tier and no new
 * posture type: it RAISES the floor (the SEC minimum tier) and contributes a tighten-only patch the
 * 039 kernel floor-guard folds in. The proposed minimum 'high' couples Supervision to Recordkeeping —
 * 'high'/'critical' are exactly the tiers the engine mandates audit at (Acceptance #5b).
 *
 * The supervised tightening only ever RAISES an axis (audit + tool-scope on); it is applied through the
 * REAL 039 floor-guard, which rejects any loosening. SEC double-quote house style; pure (no IO).
 *
 * [NEEDS CLARIFICATION] raise-the-effective-tier-automatically vs require-and-error; the exact value —
 * the proposed default (encoded here) is the require-and-error handshake at minimum 'high'.
 */

import { compareRiskTier } from "@ever-zero/core/governance";
import type { GovernancePosture, RiskTier } from "@ever-zero/core/governance";

/** The SEC supervisory floor (Reg BI). Proposed 'high' (couples Supervision to Recordkeeping). */
export const SEC_MINIMUM_TIER: RiskTier = "high";

/**
 * The 039 FR-018 minimum-tier handshake: does the active tier meet the SEC supervisory floor? RAISE-
 * ONLY — it never lowers; it only reports whether the floor is met. Below the floor the engine surfaces
 * a configuration error (the framework is never enabled under an insufficient tier, FR-004).
 */
export function meetsSecMinimum(activeTier: RiskTier, min: RiskTier = SEC_MINIMUM_TIER): boolean {
  return compareRiskTier(activeTier, min) >= 0;
}

/**
 * The supervised posture tightening — a tighten-only patch the 039 floor-guard folds in. At/above the
 * SEC minimum ('high') this is implied by the tier, but stating it explicitly makes the supervised
 * posture invariant under a base provider that under-tightens: audit is mandated and tool-scope is
 * enforced (the supervised posture). NEVER sets any axis laxer than the base — the floor-guard rejects
 * a loosening contribution (FR-008). Returns a fresh patch object each call (no shared mutable state).
 */
export function supervisedTighten(): Partial<GovernancePosture> {
  return {
    auditMandated: true,
    toolScopeEnforced: true,
  };
}
