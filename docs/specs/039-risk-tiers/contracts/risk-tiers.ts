/**
 * Contract ALIAS: `risk-tiers.ts` → the canonical `./risk-tier.ts`.
 *
 * Feature 039-risk-tiers. Spec ../spec.md · Plan ../plan.md · Data model ../data-model.md.
 *
 * The CANONICAL illustrative contract for this feature is `./risk-tier.ts` (singular) — that is the
 * file `plan.md` (Phase 1) and `tasks.md` (T006/T012/T023/T026/T051) reference, and the one source
 * vendors 1:1. This `risk-tiers.ts` exists only as a convenience alias so the pluralized path also
 * resolves; it adds NO new shapes and is NOT a second definition. Always treat `./risk-tier.ts` as
 * authoritative — if the two ever diverge, `./risk-tier.ts` wins.
 *
 * Illustrative TypeScript, not an implementation.
 *
 * LOAD-BEARING INVARIANT (restated from the canonical contract): the declared risk tier is a FLOOR,
 * resolved ONCE at boot and MONOTONIC across every axis (`low < standard < high < critical` — a
 * higher tier is never laxer on permission-mode default, gate disposition, audit, or tool scope). No
 * tier — not even `low` — disables the gate's existence or makes it bypassable (the absolute floor,
 * Principle 6); a contribution (incl. a `047` framework control) or a self-improvement commit may
 * only TIGHTEN it, never loosen it. The engine SELECTS-and-TIGHTENS the EXISTING controls (the
 * five-mode `FiveModeGate`, the fail-closed `clearGate`/`denyAllGate`, the sub-agent `isToolInScope`)
 * — it forks none, and it never widens what the system may BYPASS.
 */

// Re-export the canonical contract verbatim so this path is a true alias, never a divergent copy.
export type {
  RiskTier,
  GateDisposition,
  PermissionModeDefault,
  GovernancePosture,
  GovernanceContext,
  GovernanceProvider,
  GovernedCapability,
  GovernanceEvent,
  AuditSink,
  CompliancePolicy,
  KillSwitchConfig,
  KillSwitch,
} from "./risk-tier.js";

export {
  RISK_TIER_ORDER,
  DEFAULT_RISK_TIER,
  isRiskTier,
  compareRiskTier,
  TIER_POSTURE,
  assertTierMonotone,
} from "./risk-tier.js";
