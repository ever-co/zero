/**
 * @ever-zero/core · governance/kill-switch.ts — the critical-tier kill-switch control + its declarative
 * config (039-risk-tiers; native, generic phrasing). FR-012 (the kill-switch flips the ACTIVE gate
 * to deny-everything without a code change or redeploy; engagement is itself a GovernanceEvent),
 * FR-020 / Constitution Principle 9 (a named-secret transport — by name only, never the value).
 *
 * VENDORED from the AUTHORITATIVE spec contract `docs/specs/039-risk-tiers/contracts/risk-tier.ts`
 * (the spec copy is authoritative). PURE TYPES only: NO IO, NO vendor import (Constitution
 * Principle 8). Engaging engages the EXISTING `denyAllGate` shape (U3+); it never forks the gate.
 */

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
 */
export interface KillSwitch {
  engage(reason: string): Promise<void>;
  resume(): Promise<void>;
  isEngaged(): boolean;
}
