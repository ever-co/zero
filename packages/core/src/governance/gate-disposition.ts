/**
 * @ever-zero/core · governance/gate-disposition.ts — the disposition the EXISTING fail-closed gate runs
 * in under a tier, and the five-mode permission-model member this engine selects a DEFAULT for
 * (039-risk-tiers; native, generic phrasing). FR-005/006/013 (the gate disposition selection),
 * NFR-001 / Constitution Principle 6 (the absolute floor).
 *
 * VENDORED from the AUTHORITATIVE spec contract `docs/specs/039-risk-tiers/contracts/risk-tier.ts`
 * (the spec copy is authoritative). LOAD-BEARING: `GateDisposition` deliberately has NO "no-gate"
 * member — the absolute floor (the gate always exists, never bypassable) is UNREPRESENTABLE here;
 * a tier SELECTS the existing gate's disposition, it never removes or forks the gate. PURE TYPES +
 * member-list constants only: NO IO, NO vendor import (Constitution Principle 8).
 */

/**
 * The disposition the EXISTING fail-closed gate runs in under a tier (FR-005/006/013). This is a
 * SELECTION over the 016/027 gate, NOT a new gate. There is deliberately NO "no-gate" member — the
 * absolute floor (the gate always exists, Principle 6 / NFR-001) is unrepresentable here.
 */
export type GateDisposition =
  | "allow-by-default" // low — permissive; unlisted access clears (subject to the floor)
  | "ask" // standard / high — confirm each consequential access (allow-rules may short-circuit)
  | "deny-by-default"; // critical — only explicitly-allowed access runs; an unlisted access DEGRADES

/**
 * The closed disposition member list, looser → stricter. Exposed so a host can assert the absolute
 * floor by construction: `"no-gate"` is NOT a member, so no posture can represent the absence of a
 * gate (NFR-001). Also the strictness order the monotonicity check reads.
 */
export const GATE_DISPOSITIONS: readonly GateDisposition[] = [
  "allow-by-default",
  "ask",
  "deny-by-default",
];

/** The five-mode permission-model member this engine selects a DEFAULT for (axis owned by 006). */
export type PermissionModeDefault = "plan" | "read-only" | "accept-edits" | "prompt" | "bypass";

/**
 * The permission-mode defaults ranked looser → stricter, so the monotonicity check can assert the
 * permission-mode axis too (the EXTENDED axis the spec's `assertTierMonotone` omits). `bypass` is
 * the laxest (no confirmation); `accept-edits` auto-applies edits; `prompt` confirms each
 * consequential action; `plan`/`read-only` never mutate. A per-session change may only move
 * STRICTER than the tier default (the floor, FR-014).
 */
export const PERMISSION_MODE_STRICTNESS_ORDER: readonly PermissionModeDefault[] = [
  "bypass",
  "accept-edits",
  "prompt",
  "plan",
  "read-only",
];
