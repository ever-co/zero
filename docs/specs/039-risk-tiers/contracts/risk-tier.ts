/**
 * Contract: the native risk-tier governance ENGINE — the tier, the posture it resolves to,
 * the swappable governance seam, the audit record, and the kill-switch.
 *
 * Feature 039-risk-tiers. Spec ../spec.md · Plan ../plan.md · Data model ../data-model.md.
 * Design anchors: the design (the compliance row — "risk-tier module maps
 * to permission modes"; compliance = risk tiers only; frameworks are separate opt-in
 * packages; the risk-tier ENGINE is core; frameworks are separate
 * opt-in PACKAGES; ship the risk_tier → permission-mode/gate/scope mapping; defer full
 * SOD). Constitution: Principle 6 (policy gate before anything executes), Principle 9 (least
 * privilege, secrets by name, runtime-selected by token), Principle 10 (reviewable, reversible,
 * eval-gated).
 *
 * This is the SWAPPABLE SEAM (lives in @ever-zero/core, the 002-core-contracts pattern). The engine
 * is ADDITIVE: it SELECTS and TIGHTENS the EXISTING controls — it does NOT fork or replace them:
 *   - the fail-closed primitive-access gate (016-policy-gate / 027-agentic-primitives:
 *     packages/runtime/src/agentic/gate.ts — `clearGate`/`ALLOW_ALL_GATE`/`denyAllGate`);
 *   - the five-mode permission model (006-cli-console:
 *     apps/cli/src/console/permission/modes.ts — `FiveModeGate`/`PERMISSION_MODES`);
 *   - the sub-agent scoped tool-set (apps/cli/src/console/agents/registry.ts — `isToolInScope`).
 * Compliance FRAMEWORKS (named regulators) are a registry of opt-in packages owned by
 * 047-compliance-frameworks; they register tier-conditional controls BEHIND this seam (FR-017),
 * they are NOT defined here, and no specific regulator is named here.
 *
 * LOAD-BEARING INVARIANT: the declared tier is a FLOOR resolved ONCE at boot and MONOTONIC across
 * every axis (low < standard < high < critical — a higher tier is never laxer on permission mode,
 * gate disposition, audit, or tool scope). No tier — not even `low` — disables the gate's
 * existence or makes it bypassable (the absolute floor, Principle 6); a contribution (incl. a 047
 * framework control) and a self-improvement commit may only TIGHTEN, never loosen, the floor.
 *
 * Illustrative TypeScript, not an implementation.
 */

// ---- the tier --------------------------------------------------------------

/** The four ordered governance tiers (FR-001). The order defines monotonicity (FR-009). */
export type RiskTier = "low" | "standard" | "high" | "critical";

/** Ascending strictness order — the basis of the monotonicity invariant (FR-009). */
export const RISK_TIER_ORDER: readonly RiskTier[] = [
  "low",
  "standard",
  "high",
  "critical",
];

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

// ---- the disposition (over the EXISTING gate) ------------------------------

/**
 * The disposition the EXISTING fail-closed gate runs in under a tier (FR-005/006/013). This is a
 * SELECTION over 016/027's gate, NOT a new gate. There is deliberately NO "no-gate" member — the
 * absolute floor (the gate always exists, Principle 6 / NFR-001) is unrepresentable here.
 */
export type GateDisposition =
  | "allow-by-default" // low — permissive; unlisted access clears (subject to the floor)
  | "ask" // standard / high — confirm each consequential access (allow-rules may short-circuit)
  | "deny-by-default"; // critical — only explicitly-allowed access runs; an unlisted access DEGRADES

/** The five-mode permission-model member this engine selects a DEFAULT for (axis owned by 006). */
export type PermissionModeDefault =
  | "plan"
  | "read-only"
  | "accept-edits"
  | "prompt"
  | "bypass";

// ---- the resolved posture --------------------------------------------------

/**
 * The coordinated, typed posture a tier resolves to — the value the existing gate + permission
 * model + tool-scope CONSUME (FR-004/019). Produced once at boot (FR-015).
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

/**
 * The FIXED tier → posture mapping (FR-005/006/007/008). MUST be monotonic (FR-009): see
 * `assertTierMonotone`. The permission-mode defaults below are PROPOSED — exact map routed to
 * Governance ([NEEDS CLARIFICATION], spec Clarifications).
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

/** Disposition strictness order, for the monotonicity check (allow < ask < deny). */
const DISPOSITION_ORDER: readonly GateDisposition[] = ["allow-by-default", "ask", "deny-by-default"];

/**
 * Assert the mapping is monotonic across EVERY axis under RISK_TIER_ORDER (FR-009): a higher tier
 * is at-least-as-strict on gate disposition, audit, tool scope, and kill-switch. Mirrors the
 * 016-policy-gate `assertMonotone` precedent. Throws if any axis loosens as the tier rises.
 */
export function assertTierMonotone(table: Readonly<Record<RiskTier, GovernancePosture>>): void {
  for (let i = 1; i < RISK_TIER_ORDER.length; i++) {
    const lower = table[RISK_TIER_ORDER[i - 1]!]!;
    const higher = table[RISK_TIER_ORDER[i]!]!;
    const dispOk =
      DISPOSITION_ORDER.indexOf(higher.gateDisposition) >=
      DISPOSITION_ORDER.indexOf(lower.gateDisposition);
    const auditOk = Number(higher.auditMandated) >= Number(lower.auditMandated);
    const scopeOk = Number(higher.toolScopeEnforced) >= Number(lower.toolScopeEnforced);
    const killOk = Number(higher.killSwitchEnabled) >= Number(lower.killSwitchEnabled);
    if (!(dispOk && auditOk && scopeOk && killOk)) {
      throw new Error(
        `risk-tier monotonicity violated: '${higher.tier}' is laxer than '${lower.tier}' on some axis`,
      );
    }
  }
}

// ---- the config block (`compliance:` in ever.yml) --------------------------

/**
 * The declarative `compliance:` block (FR-001, NFR-006) — facts, never code (Principle 1). Lives
 * on the IO-free on-ramp contract (packages/core/src/onramp/contract.ts).
 */
export interface CompliancePolicy {
  /** One of the four tiers; absent ⇒ DEFAULT_RISK_TIER (FR-002/016). */
  risk_tier?: RiskTier;
  /** The kill-switch control (critical) — declarative engage + a named-secret transport (FR-012/020). */
  kill_switch?: KillSwitchConfig;
  /**
   * RESERVED for 047-compliance-frameworks: the opt-in framework selection. This engine treats it
   * as opaque pass-through and does NOT interpret framework values (FR-017). Frameworks register
   * tier-conditional controls behind this engine's seam.
   */
  frameworks?: unknown;
}

// ---- the swappable seam ----------------------------------------------------

export interface GovernanceContext {
  /** Where the active audit sink lives; absence on a mandated-audit tier fails closed (Acceptance #9). */
  auditSink?: AuditSink;
  /** Named-secret resolver (Principle 9) — for any audit/kill-switch transport secret. */
  resolveSecret?(name: string): Promise<string | undefined>;
}

/**
 * The governance seam (FR-019, Principle 8). The default impl maps the tier through TIER_POSTURE;
 * a 047 framework MAY contribute tier-conditional controls behind this seam but may only TIGHTEN
 * the resulting posture (the floor, FR-014). `resolve` runs ONCE at boot (FR-015).
 */
export interface GovernanceProvider {
  resolve(tier: RiskTier, ctx: GovernanceContext): Promise<GovernancePosture> | GovernancePosture;
}

// ---- audit -----------------------------------------------------------------

/** Which capability a governance event concerns — mirrors the gate's `PrimitiveAccess` (027). */
export type GovernedCapability =
  | { kind: "tool"; tool: string }
  | { kind: "skill"; skill: string }
  | { kind: "memory"; op: "read" | "write" | "update" | "delete"; path: string }
  | { kind: "kill-switch"; action: "engage" | "resume" };

/**
 * The attributable, append-only governance record written at audit-mandated tiers (FR-010,
 * NFR-004). Recorded for BOTH allow and deny outcomes.
 */
export interface GovernanceEvent {
  /** The acting agent/sub-agent (or a richer principal). [NEEDS CLARIFICATION: minimum identity.] */
  actor: string;
  capability: GovernedCapability;
  decision: "allow" | "deny";
  /** Attributable reason — e.g. the denial cause, the allow-rule, or "kill-switch engaged". */
  reason: string;
  at: string; // ISO timestamp (clock-injectable, mirroring 016's GateEventSink)
}

/**
 * The swappable destination for governance events (FR-010/020). A missing MANDATED sink fails
 * closed (Acceptance #9 / NFR-002); a write failure on a mandated tier is a governance failure,
 * never a silent drop. Concrete transports (external log / SIEM / signed store) are plugins/config.
 */
export interface AuditSink {
  write(event: GovernanceEvent): Promise<void>;
}

// ---- kill-switch -----------------------------------------------------------

export interface KillSwitchConfig {
  /** Whether the switch is currently engaged (declarative; also toggled by `0 compliance kill/resume`). */
  engaged?: boolean;
  /** Optional named-secret transport for an out-of-band engage signal (Principle 9 — by name only). */
  transportSecret?: string;
}

/**
 * The kill-switch control (critical only, FR-012). Engaging flips the ACTIVE gate to
 * deny-everything for the environment (the existing `denyAllGate` shape) so no NEW access clears,
 * WITHOUT a code change or redeploy; engagement is itself a GovernanceEvent.
 * [NEEDS CLARIFICATION: in-flight already-cleared capability — abandon vs. let-complete.]
 */
export interface KillSwitch {
  engage(reason: string): Promise<void>;
  resume(): Promise<void>;
  isEngaged(): boolean;
}
