/**
 * console/permission/modes — the FIVE-mode permission model (T033, FR-014).
 *
 * Extends the original four-mode `PermissionMode` (console/permission.ts, feature 006) with the
 * fifth `plan` member (propose-only). Reads run in parallel; edits/builds run sequentially;
 * allow-rules persist per repo (§39). The existing code-shaped-write rejection is kept INTACT — the
 * five-mode gate reuses `console/permission.ts`'s `PermissionGate`, it does not replace it.
 *
 * RESOLVED: `plan` is a distinct, first-class FIFTH PermissionMode (not a transient
 *  state over the four). It is modeled
 *  here as a fifth member the user explicitly enters/exits, exactly as the decision binds.
 */

import { PermissionGate } from "../permission.js";
import type { GateDecision, PermissionGateOptions } from "../permission.js";
import type { RepoEdit, AllowRule } from "../contracts.js";
import type { PermissionMode } from "../contracts-v2.js";

export type { PermissionMode } from "../contracts-v2.js";

/** The five permission modes, in escalation order (read-only is the safest, bypass the most open). */
export const PERMISSION_MODES: readonly PermissionMode[] = [
  "plan",
  "read-only",
  "accept-edits",
  "prompt",
  "bypass",
];

/** Human-readable, one-line descriptions of each mode (for `/mode`, `/help`, and the footer). */
export const PERMISSION_MODE_DESCRIPTIONS: Readonly<Record<PermissionMode, string>> = Object.freeze({
  plan: "propose a data diff + a preview link, apply nothing",
  "read-only": "answer + inspect only; no write may land",
  "accept-edits": "auto-apply data edits + re-render",
  prompt: "confirm each write (standing allow-rules short-circuit)",
  bypass: "apply data edits without confirmation",
});

/** Whether a mode is one of the five known modes. */
export function isPermissionMode(value: string): value is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(value);
}

/** A one-line description for a mode (empty string for an unknown value — never throws). */
export function describePermissionMode(mode: string): string {
  return isPermissionMode(mode) ? PERMISSION_MODE_DESCRIPTIONS[mode] : "";
}

/** Whether a mode can EVER land a write (false for `plan` and `read-only`). */
export function modeCanWrite(mode: PermissionMode): boolean {
  return mode !== "plan" && mode !== "read-only";
}

/**
 * The five-mode gate. `plan` applies NOTHING — a pending write is always "deny" (the proposal is
 * surfaced by plan-mode.ts, not applied). Every other mode defers to the original four-mode gate so
 * the code-shaped-write rejection and allow-rule semantics stay identical (Principle 1, NFR-001).
 *
 * The optional {@link PermissionGateOptions} (e.g. a broader code-extension set) flows straight to
 * the underlying {@link PermissionGate}; the no-arg constructor preserves the exact original behavior.
 */
export class FiveModeGate {
  private readonly base: PermissionGate;

  constructor(options: PermissionGateOptions = {}) {
    this.base = new PermissionGate(options);
  }

  /** True iff a path is code-shaped under the underlying gate's configured extension set. */
  isCodeShaped(path: string): boolean {
    return this.base.isCodeShaped(path);
  }

  evaluate(input: {
    mode: PermissionMode;
    edit: RepoEdit;
    allowRules: ReadonlyArray<AllowRule>;
  }): GateDecision {
    // Plan mode proposes; it never lands a write (FR-015). Code-shaped writes are denied by the same
    // construction as every other mode — plan is simply additionally "deny" for legal data writes.
    if (input.mode === "plan") {
      return "deny";
    }
    // The remaining four modes share the original gate verbatim.
    return this.base.evaluate({ mode: input.mode, edit: input.edit, allowRules: input.allowRules });
  }

  /** Reject any code-shaped write outright (Principle 1) — same construction as the base gate. */
  assertNotCode(edit: RepoEdit): void {
    this.base.assertNotCode(edit);
  }
}
