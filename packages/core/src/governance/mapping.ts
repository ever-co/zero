/**
 * @ever-zero/core · governance/mapping.ts — the FIXED tier → posture mapping + the monotonicity invariant
 * (039-risk-tiers; native, generic phrasing). FR-005/006/007/008 (the fixed mapping), FR-009 (the
 * mapping MUST be monotonic — mirrors the 016-policy-gate `assertMonotone` precedent).
 *
 * VENDORED from the AUTHORITATIVE spec contract `docs/specs/039-risk-tiers/contracts/risk-tier.ts`
 * (the spec copy is authoritative). EXTENSION over the spec copy: the spec's `assertTierMonotone`
 * omits the permission-mode axis; here it is EXTENDED to also assert permission-mode-default
 * monotonicity (T008) via `PERMISSION_MODE_STRICTNESS_ORDER`. PURE data + pure function: NO IO,
 * NO vendor import (Constitution Principle 8).
 */

import { RISK_TIER_ORDER } from "./risk-tier.js";
import type { RiskTier } from "./risk-tier.js";
import { GATE_DISPOSITIONS, PERMISSION_MODE_STRICTNESS_ORDER } from "./gate-disposition.js";
import type { GovernancePosture } from "./posture.js";

/**
 * The FIXED tier → posture mapping (FR-005/006/007/008). MUST be monotonic (FR-009): see
 * `assertTierMonotone`. The permission-mode defaults are PROPOSED (spec Clarifications); they are
 * chosen here to also satisfy permission-mode monotonicity.
 */
export const TIER_POSTURE: Readonly<Record<RiskTier, GovernancePosture>> = Object.freeze({
  low: {
    tier: "low",
    permissionModeDefault: "accept-edits", // PROPOSED
    gateDisposition: "allow-by-default",
    auditMandated: false,
    toolScopeEnforced: false,
    killSwitchEnabled: false,
  },
  standard: {
    tier: "standard",
    permissionModeDefault: "prompt", // PROPOSED
    gateDisposition: "ask",
    auditMandated: false,
    toolScopeEnforced: false,
    killSwitchEnabled: false,
  },
  high: {
    tier: "high",
    permissionModeDefault: "prompt", // PROPOSED
    gateDisposition: "ask",
    auditMandated: true,
    toolScopeEnforced: true,
    killSwitchEnabled: false,
  },
  critical: {
    tier: "critical",
    permissionModeDefault: "read-only", // PROPOSED
    gateDisposition: "deny-by-default",
    auditMandated: true,
    toolScopeEnforced: true,
    killSwitchEnabled: true,
  },
});

/**
 * Assert the mapping is monotonic across EVERY axis under `RISK_TIER_ORDER` (FR-009): a higher tier
 * is at-least-as-strict on gate disposition, audit, tool scope, kill-switch, AND the permission-mode
 * default. Mirrors the 016-policy-gate `assertMonotone` precedent. Throws if any axis loosens as the
 * tier rises. The permission-mode axis is the EXTENSION over the spec copy (T008).
 */
export function assertTierMonotone(table: Readonly<Record<RiskTier, GovernancePosture>>): void {
  for (let i = 1; i < RISK_TIER_ORDER.length; i++) {
    const lower = table[RISK_TIER_ORDER[i - 1]!]!;
    const higher = table[RISK_TIER_ORDER[i]!]!;
    const dispOk =
      GATE_DISPOSITIONS.indexOf(higher.gateDisposition) >=
      GATE_DISPOSITIONS.indexOf(lower.gateDisposition);
    const modeOk =
      PERMISSION_MODE_STRICTNESS_ORDER.indexOf(higher.permissionModeDefault) >=
      PERMISSION_MODE_STRICTNESS_ORDER.indexOf(lower.permissionModeDefault);
    const auditOk = Number(higher.auditMandated) >= Number(lower.auditMandated);
    const scopeOk = Number(higher.toolScopeEnforced) >= Number(lower.toolScopeEnforced);
    const killOk = Number(higher.killSwitchEnabled) >= Number(lower.killSwitchEnabled);
    if (!(dispOk && modeOk && auditOk && scopeOk && killOk)) {
      throw new Error(
        `risk-tier monotonicity violated: '${higher.tier}' is laxer than '${lower.tier}' on some axis`,
      );
    }
  }
}
