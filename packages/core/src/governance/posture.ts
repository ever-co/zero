/**
 * @ever-zero/core · governance/posture.ts — the coordinated, typed posture a tier resolves to
 * (039-risk-tiers; native, generic phrasing). FR-004 (the posture the existing gate + permission
 * model + tool-scope CONSUME), FR-019 (the swappable seam's output), FR-015 (produced once at boot).
 *
 * VENDORED from the AUTHORITATIVE spec contract `docs/specs/039-risk-tiers/contracts/risk-tier.ts`
 * (the spec copy is authoritative). PURE TYPES only: NO IO, NO vendor import (Constitution
 * Principle 8). It SELECTS-and-TIGHTENS the existing controls; it does not fork them.
 */

import type { RiskTier } from "./risk-tier.js";
import type { GateDisposition, PermissionModeDefault } from "./gate-disposition.js";

/**
 * The coordinated, typed posture a tier resolves to — the value the existing gate + permission
 * model + tool-scope CONSUME (FR-004/019). Produced once at boot (FR-015). Every axis is present
 * (the posture is TOTAL).
 */
export interface GovernancePosture {
  tier: RiskTier;
  /** Default for the existing five-mode model; a per-session change is bounded by the floor (stricter-only). */
  permissionModeDefault: PermissionModeDefault;
  /** The disposition the existing fail-closed gate runs in (FR-005/006/013). */
  gateDisposition: GateDisposition;
  /** high/critical: every gate decision/tool/skill-script/memory write is audited (FR-010). */
  auditMandated: boolean;
  /** high/critical: least-privilege tool scoping is enforced over the declared set (FR-011, NFR-003). */
  toolScopeEnforced: boolean;
  /** critical: the kill-switch posture is available (FR-012). */
  killSwitchEnabled: boolean;
}
