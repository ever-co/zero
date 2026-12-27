/**
 * @ever-zero/compliance-sec · supervision/reg-bi.ts — the Reg BI supervision CONTROL (the canonical named
 * family module; 047-compliance-sec; U4/T023). FR-004 (the supervisory floor + supervised posture;
 * raise-only), FR-008 (tighten-only), NFR-006 (no SEC type crosses the seam).
 *
 * Reg BI / the Exchange Act supervisory duty binds onto the native 039 risk-tier engine as (a) a
 * MINIMUM over the existing `RiskTier` and (b) an EXPLICIT supervised-posture tightening. Where the U2
 * `supervision.ts` states only the boolean axes the SEC minimum already implies, this named module
 * states the supervised posture in FULL — the permission-mode default is confirm-each-action-or-stricter
 * (>= "prompt") and the gate disposition is >= "ask" — so the supervised posture is invariant even under
 * a base provider that under-tightens those axes. It mints no tier and no posture type; it RAISES the
 * floor and contributes a tighten-only patch the 039 kernel floor-guard folds in (a loosening is
 * rejected by the floor-guard — this module adds no second guard). The proposed minimum 'high' couples
 * Supervision to Recordkeeping ('high'/'critical' are exactly the tiers the engine mandates audit at,
 * Acceptance #5b).
 *
 * SEC double-quote house style; pure (no IO). Additive: re-uses the U2 `SEC_MINIMUM_TIER` /
 * `meetsSecMinimum` (the authoritative supervisory floor); does not redefine the handshake.
 *
 * [NEEDS CLARIFICATION] raise-the-effective-tier-automatically vs require-and-error — `raiseToSecMinimum`
 * implements the RAISE proposal as a pure helper; the contribution wrapper (framework.ts) uses the
 * require-and-error handshake (`meetsSecMinimum`). [NEEDS CLARIFICATION] the exact minimum tier value.
 */

import { compareRiskTier } from "@ever-zero/core/governance";
import type { GovernancePosture, RiskTier } from "@ever-zero/core/governance";

import { SEC_MINIMUM_TIER, meetsSecMinimum } from "./supervision.js";

/** The Reg BI supervisory floor — the authoritative SEC minimum tier (re-exported for the named API). */
export const REG_BI_MINIMUM_TIER: RiskTier = SEC_MINIMUM_TIER;

/**
 * The Reg BI supervised-posture tightening — a tighten-only patch the 039 floor-guard folds in
 * (FR-004/FR-008). It states the supervised posture EXPLICITLY: the permission-mode default is "prompt"
 * (confirm each consequential action — the floor-guard may keep a STRICTER base value), the gate
 * disposition is "ask" (consequential access is confirmed), and audit + tool-scope are mandated. Every
 * axis here only ever RAISES strictness (it never declares a boolean axis `false`, never a looser mode /
 * disposition than "prompt" / "ask"); the floor-guard rejects any loosening. Returns a FRESH patch each
 * call (no shared mutable state).
 */
export function regBiSupervisedTighten(): Partial<GovernancePosture> {
  return {
    permissionModeDefault: "prompt",
    gateDisposition: "ask",
    auditMandated: true,
    toolScopeEnforced: true,
  };
}

/**
 * RAISE a tier up to the SEC supervisory minimum — pure, raise-only (FR-004/FR-008). A tier below the
 * floor is raised to the minimum; a tier at/above the floor is returned UNCHANGED (it never lowers a
 * stricter tier). This is the RAISE proposal for the [NEEDS CLARIFICATION] handshake; the framework
 * contribution uses the require-and-error path ({@link meetsSecMinimum}) by default.
 */
export function raiseToSecMinimum(tier: RiskTier, min: RiskTier = REG_BI_MINIMUM_TIER): RiskTier {
  return compareRiskTier(tier, min) < 0 ? min : tier;
}

// Re-export the U2 supervisory floor handshake so the named module is a complete Reg BI surface.
export { SEC_MINIMUM_TIER, meetsSecMinimum };
