/**
 * The policy-before-execution gate hook every primitive access clears (§58).
 * @ever-zero/core · packages/core/src/agentic/gate.ts
 *
 * Feature 027-agentic-primitives. Every tool call, skill activation (especially level-3
 * bundled-script execution), and memory read/write/update/delete clears the §58 policy gate
 * BEFORE execution (FR-014, FR-021). An `allow: false` decision DEGRADES the render — the loop
 * proceeds WITHOUT that capability — and the denial is ATTRIBUTABLE via `reason`; it never
 * crashes and never bypasses the gate (NFR-004, Principle 6).
 *
 * This is a SEAM only. The concrete gate is owned by 016-policy-gate; this contract requires only
 * that the gate be CALLED before access. No policy is implemented here.
 *
 * NOTE: this is the AGENTIC-PRIMITIVE access hook (tool/skill/memory). It is the same §58
 * policy-before-execution principle as `src/policy/` (016 / 026), but a different, narrower
 * surface: 016 gates generated CODE (`PolicyGate.gate(code, profile, ctx)`); this gates
 * render-time PRIMITIVE ACCESS. Both clear §58 before anything runs.
 */

import type { DisclosureLevel } from "./skills.js";
import type { MemoryOp } from "./memory.js";

/** A single primitive access the gate is asked to clear BEFORE execution (§58, FR-014). */
export type PrimitiveAccess =
  | { readonly kind: "tool"; readonly tool: string }
  | { readonly kind: "skill"; readonly skill: string; readonly level: DisclosureLevel }
  | { readonly kind: "memory"; readonly op: MemoryOp; readonly path: string };

/** The gate's decision. On deny the render degrades (proceeds without the capability), attributably. */
export interface GateDecision {
  readonly allow: boolean;
  /** When denied, a truthy human-readable reason so the degrade is ATTRIBUTABLE (FR-021, NFR-004). */
  readonly reason?: string;
}

/**
 * The gate hook the agentic loop calls before every primitive access (§58). Implemented by
 * 016-policy-gate; this contract only requires that `check(...)` be invoked BEFORE the access and
 * that a deny degrade rather than bypass (FR-014, FR-021).
 */
export interface PolicyGateHook {
  check(access: PrimitiveAccess): Promise<GateDecision>;
}

/**
 * A no-op gate that ALLOWS everything — for tests/conformance ONLY, never production. A real
 * deployment injects 016's gate. Kept here so the seam is exercisable without 016 present.
 */
export const ALLOW_ALL_GATE: PolicyGateHook = {
  async check(): Promise<GateDecision> {
    return { allow: true };
  },
};

/** The canonical "allow" {@link GateDecision}. Frozen so it can be shared without aliasing risk. */
export const ALLOW: GateDecision = Object.freeze({ allow: true });

/**
 * Construct an ATTRIBUTABLE deny {@link GateDecision}. The `reason` is required so a denial is never
 * silent — the render degrades attributably (FR-021, NFR-004).
 */
export function deny(reason: string): GateDecision {
  return { allow: false, reason };
}

/** Narrowing guard: did the gate clear this access? (`decision.allow === true`.) */
export function isAllowed(decision: GateDecision): boolean {
  return decision.allow === true;
}
