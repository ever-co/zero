/**
 * The policy-before-execution gate hook (027, §58, FR-014/FR-021).
 *
 * Every tool call, skill activation (especially level-3 bundled-script execution), and memory
 * read/write clears the §58 gate BEFORE execution. The concrete gate is 016-policy-gate; the
 * runtime only requires it be CALLED. On `allow: false` the render DEGRADES — it proceeds without
 * that capability — and the denial is attributable (`reason`); it never crashes or bypasses the
 * gate (Principle 6, NFR-004).
 *
 * Grounding: §58 (policy-before-execution), §16b ("optional, gated, and bounded").
 */

import type { GateDecision, PolicyGate, PrimitiveAccess } from './contracts.js';

/** A gate that allows everything — the dev/no-policy default. Production wires the 016 gate. */
export const ALLOW_ALL_GATE: PolicyGate = {
  async check(): Promise<GateDecision> {
    return { allow: true };
  },
};

/**
 * A gate that denies everything — useful for tests, kill-switches, and a "primitives off" posture
 * where the render must run purely deterministically. The denial is attributable (every access
 * degrades with the same reason), never a crash (FR-021).
 *
 * @param reason the attributable denial reason recorded on every decision (defaults to `"deny-all"`).
 */
export function denyAllGate(reason: string = 'deny-all'): PolicyGate {
  return {
    async check(): Promise<GateDecision> {
      return { allow: false, reason };
    },
  };
}

/** True iff a {@link GateDecision} permits the access — a tiny readability helper for call sites. */
export function isAllowed(decision: GateDecision): boolean {
  return decision.allow;
}

/**
 * Clear the gate for one primitive access. Returns the decision; the caller degrades on deny. Never
 * throws on a denial — a denied capability is a degrade, not a crash (FR-021).
 *
 * A gate that itself THROWS is treated as a DENY (fail-closed, P6): a misbehaving policy must never
 * become an accidental allow. The original error is summarised in `reason` for attribution.
 */
export async function clearGate(
  gate: PolicyGate | undefined,
  access: PrimitiveAccess,
): Promise<GateDecision> {
  if (!gate) return { allow: true };
  try {
    return await gate.check(access);
  } catch (err) {
    // A gate that throws is treated as a DENY (fail-closed) — never an accidental allow (P6).
    return { allow: false, reason: `gate-error: ${errorMessage(err)}` };
  }
}

/** Extract a stable, log-safe message from an unknown thrown value (no PII, no stack). */
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
