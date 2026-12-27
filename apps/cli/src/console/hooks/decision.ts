/**
 * console/hooks/decision — the PreToolUse decision path (T039, FR-020).
 *
 * A `PreToolUse` hook returns `allow | deny | ask | defer` and MAY modify tool input BEFORE
 * execution, routed through the policy-before-execution gate (§58, Principle 6). A `deny`/`ask`/
 * `defer` STOPS or gates the write before it executes — a hook widens governance, never opens a
 * bypass (NFR-004). The decision path REUSES `console/permission.ts`'s gate; it does not replace it.
 *
 * Precedence (most-restrictive wins): deny > ask > defer > allow. The policy gate has the final say —
 * even an `allow` from a hook is still subject to the active permission mode + code-shaped rejection.
 */

import type { ConsoleHook, HookContext, HookDecision } from "../contracts-v2.js";
import type { RepoEdit, AllowRule } from "../contracts.js";
import type { PermissionMode } from "../contracts-v2.js";
import { FiveModeGate } from "../permission/modes.js";

/** The resolved outcome of the PreToolUse path. */
export interface PreToolOutcome {
  /** The aggregated hook decision (most-restrictive wins), or `allow` when no hook objects. */
  readonly decision: HookDecision;
  /** Whether the write may proceed to execute (only `allow` AND a gate "allow"). */
  readonly proceed: boolean;
  /** The (possibly hook-modified) tool input to execute with. */
  readonly input: unknown;
  /** Why the write was stopped/gated, when it did not proceed. */
  readonly reason?: string;
}

/**
 * Decision precedence (most-restrictive wins): `deny` > `ask` > `defer` > `allow`. Exposed so a
 * caller can sort/compare decisions consistently with the PreToolUse aggregation.
 */
export const DECISION_RANK: Readonly<Record<HookDecision, number>> = Object.freeze({
  deny: 3,
  ask: 2,
  defer: 1,
  allow: 0,
});

/** Return the more-restrictive of two decisions (most-restrictive wins). */
export function moreRestrictive(a: HookDecision, b: HookDecision): HookDecision {
  return DECISION_RANK[a] >= DECISION_RANK[b] ? a : b;
}

/** Fold a list of decisions down to the single most-restrictive one (defaults to `allow`). */
export function aggregateDecisions(decisions: Iterable<HookDecision>): HookDecision {
  let result: HookDecision = "allow";
  for (const d of decisions) result = moreRestrictive(result, d);
  return result;
}

/**
 * Run every PreToolUse hook, aggregate the decision (most-restrictive wins) + apply any input
 * modification, then route through the policy gate. A `deny`/`ask`/`defer` — or a gate "deny"/
 * "confirm" — stops or gates the write before it executes (FR-020).
 */
export function resolvePreToolUse(input: {
  hooks: readonly ConsoleHook[];
  ctx: HookContext;
  mode: PermissionMode;
  edit: RepoEdit;
  allowRules: ReadonlyArray<AllowRule>;
}): PreToolOutcome {
  let decision: HookDecision = "allow";
  let toolInput: unknown = input.ctx.input;

  for (const hook of input.hooks) {
    if (hook.event !== "PreToolUse") continue;
    const result = hook.run({ ...input.ctx, input: toolInput });
    if (result === undefined) continue;
    if (result.modifiedInput !== undefined) toolInput = result.modifiedInput;
    if (result.decision !== undefined) decision = moreRestrictive(decision, result.decision);
  }

  if (decision !== "allow") {
    return { decision, proceed: false, input: toolInput, reason: `PreToolUse hook returned "${decision}"` };
  }

  // Even an allowed hook decision is still subject to the ONE permission model + the code-shaped
  // rejection (§58, NFR-004) — a hook never bypasses the gate.
  const gate = new FiveModeGate();
  const gateDecision = gate.evaluate({ mode: input.mode, edit: input.edit, allowRules: input.allowRules });
  if (gateDecision === "deny") {
    return { decision: "deny", proceed: false, input: toolInput, reason: "policy gate denied the write" };
  }
  if (gateDecision === "confirm") {
    return { decision: "ask", proceed: false, input: toolInput, reason: "policy gate requires confirmation" };
  }
  return { decision: "allow", proceed: true, input: toolInput };
}
