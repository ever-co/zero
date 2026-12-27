/**
 * @ever-zero/core · governance/index.ts — the single PURE entry for the native risk-tier governance
 * ENGINE's CORE types (`@ever-zero/core/governance`; 039-risk-tiers; native, generic phrasing — NO
 * product or regulator names).
 *
 * Re-exports the VENDORED authoritative contract surface (the spec copy at
 * docs/specs/039-risk-tiers/contracts/risk-tier.ts is authoritative), split across the slice files:
 *   - the tier + its order + default + guard/compare (risk-tier.ts);
 *   - the gate disposition (no "no-gate" member — the absolute floor is unrepresentable) + the
 *     five-mode permission-mode default + their strictness orders (gate-disposition.ts);
 *   - the coordinated, total GovernancePosture (posture.ts);
 *   - the fixed TIER_POSTURE mapping + the EXTENDED `assertTierMonotone` (mapping.ts);
 *   - the swappable GovernanceProvider seam + GovernanceContext (provider.ts);
 *   - the GovernedCapability + GovernanceEvent audit record + AuditSink (event.ts);
 *   - the KillSwitch control + KillSwitchConfig (kill-switch.ts).
 *
 * The engine is core + ALWAYS-ON (default `standard`, no plugin needed). It SELECTS-and-TIGHTENS the
 * EXISTING controls — it never forks them. Compliance FRAMEWORKS (named regulators) are deferred to
 * 047 and reached only via the opaque `frameworks` pass-through on the `compliance:` block.
 *
 * PURE TYPES + member-list constants + pure functions — NO IO, NO vendor import (Constitution
 * Principle 8). The token (`GovernanceProviderRef`) is minted later in @ever-zero/core/src/tokens.ts; the
 * kernel resolve/floor-guard and the runtime apply-posture/audit layers land in later units.
 */

// --- the tier --------------------------------------------------------------
export type { RiskTier } from "./risk-tier.js";
export { RISK_TIER_ORDER, DEFAULT_RISK_TIER, isRiskTier, compareRiskTier } from "./risk-tier.js";

// --- the disposition (over the EXISTING gate) + the permission-mode default --
export type { GateDisposition, PermissionModeDefault } from "./gate-disposition.js";
export { GATE_DISPOSITIONS, PERMISSION_MODE_STRICTNESS_ORDER } from "./gate-disposition.js";

// --- the resolved posture --------------------------------------------------
export type { GovernancePosture } from "./posture.js";

// --- the fixed mapping + the monotonicity invariant ------------------------
export { TIER_POSTURE, assertTierMonotone } from "./mapping.js";

// --- the exportable floor-invariant regression gate (017 eval-harness hook) --
export { assertGovernanceFloorInvariant } from "./invariants.js";

// --- the swappable seam ----------------------------------------------------
export type { GovernanceProvider, GovernanceContext } from "./provider.js";

// --- audit -----------------------------------------------------------------
export type { GovernedCapability, GovernanceEvent, AuditSink } from "./event.js";

// --- kill-switch -----------------------------------------------------------
export type { KillSwitch, KillSwitchConfig } from "./kill-switch.js";
