/**
 * @ever-zero/runtime · governance/tool-scope.ts — tier-conditional least-privilege tool scope
 * (039-risk-tiers; native, generic phrasing). Acceptance #5, FR-011, NFR-003.
 *
 * At `high`/`critical` (`posture.toolScopeEnforced`), an agent receives ONLY its declared `tools`
 * set: a requested tool OUTSIDE the declared set is unreachable, and the scope grants nothing the
 * agent does not list nor bypasses the active mode/gate (the gate remains authoritative on top of
 * this filter). At `low`/`standard` the scope is NOT enforced and the requested set passes through
 * unchanged (existing behavior preserved).
 *
 * Consumes the EXISTING scope SEMANTICS: the real exported helper is `agentMayUse(def, tool)`
 * (apps/cli/src/console/agents/registry.ts:177). The CLI lives downstream of the runtime, so it
 * cannot be imported here without a cycle; we mirror the predicate over a minimal runtime-local
 * `ScopedAgent` shape (the declared-tools subset of `SubAgentDef`) and expose BOTH the real name
 * `agentMayUse` and the additive alias `isToolInScope` the spec docs cite. The CLI's `SubAgentDef`
 * is structurally assignable to `ScopedAgent` (it has the same readonly `tools`), so the CLI may pass
 * its own def directly.
 *
 * @ever-zero/runtime double-quote house style. Additive — the existing registry helper is untouched.
 */

import type { GovernancePosture } from "@ever-zero/core/governance";

/**
 * The minimal scope shape this module reads — the declared-tools subset of the CLI's `SubAgentDef`.
 * A `SubAgentDef` (apps/cli) is structurally assignable to this, so the CLI may pass its def directly.
 */
export interface ScopedAgent {
  readonly tools: readonly string[];
}

/**
 * Whether a tool is within an agent's SCOPED set — the EXISTING `agentMayUse` semantics. An agent
 * cannot touch a seam its scope does not grant; the active permission mode/gate still gates on top.
 */
export function agentMayUse(agent: ScopedAgent, tool: string): boolean {
  return agent.tools.includes(tool);
}

/** Additive alias of {@link agentMayUse} under the name the 039 spec docs cite (`isToolInScope`). */
export const isToolInScope = agentMayUse;

/**
 * Tier-conditional least-privilege filter. At an enforced tier (`high`/`critical`), narrow the
 * requested tool set to ONLY the agent's declared tools (least privilege, never widening). At a
 * non-enforced tier (`low`/`standard`), return the requested set UNCHANGED (existing behavior).
 *
 * Returns a fresh array; order/identity of the requested set is preserved for the kept tools.
 */
export function enforceToolScope(
  posture: GovernancePosture,
  agent: ScopedAgent,
  requestedTools: readonly string[],
): string[] {
  if (!posture.toolScopeEnforced) return [...requestedTools];
  return requestedTools.filter((tool) => agentMayUse(agent, tool));
}
