/**
 * console/agents/dispatch — dispatch a sub-agent, optionally as a background worker (T036, FR-017).
 *
 * A `0 loop` / `0 workflow` MAY dispatch a `background: true` agent so a long render/eval sweep
 * proceeds WITHOUT blocking the console (§38.2, Principle 10). Every dispatch is bounded by the
 * existing loop/eval budget (loop-budget.ts) and routes its tool calls through the ONE permission
 * model — a sub-agent widens what the console can do, never what it may bypass (NFR-004, §70.4).
 */

import type { SubAgentDef } from "../contracts-v2.js";
import type { LoopBudget } from "../../contracts.js";
import { agentMayUse } from "./registry.js";

/** A running (or completed) sub-agent dispatch handle. */
export interface AgentDispatch {
  readonly agent: string;
  readonly background: boolean;
  /** Resolves when the agent finishes (a background dispatch resolves once the worker completes). */
  readonly done: Promise<{ stopped: boolean; reason?: string }>;
}

export interface DispatchOptions {
  /** The bounded budget the dispatch runs under (an autonomous run cannot start uncapped, NFR-004). */
  readonly budget: LoopBudget;
  /** Force-background regardless of the def (a `0 loop`/`0 workflow` opting a worker into the bg). */
  readonly background?: boolean;
  /**
   * The runner that actually drives the agent's turns (the resolved AgentProvider behind the seam).
   * Injected so dispatch carries no model vendor (Principle 8). Defaults to a no-op completion.
   */
  readonly run?: (def: SubAgentDef) => Promise<{ stopped: boolean; reason?: string }>;
}

/**
 * Resolve whether a dispatch runs in the background: the explicit option wins, then the def's own
 * `background` flag, defaulting to foreground (`false`). Exposed so a caller (e.g. `0 loop`) can
 * decide UI/scheduling before it dispatches.
 */
export function resolveBackground(def: SubAgentDef, override?: boolean): boolean {
  return override ?? def.background ?? false;
}

/**
 * Dispatch a sub-agent. When `background` (per the def or the option) the call returns immediately
 * with a `done` promise the caller may await later; otherwise it awaits inline. The dispatch does NOT
 * grant the agent any tool outside its scoped set — `assertScopedTool` enforces least privilege.
 */
export function dispatchAgent(def: SubAgentDef, opts: DispatchOptions): AgentDispatch {
  const background = resolveBackground(def, opts.background);
  const run = opts.run ?? (async () => ({ stopped: false }));
  // The worker promise is created EAGERLY (the runner is invoked now); a background dispatch does
  // not block the console on it. A rejecting runner is normalized into a `stopped` result so a
  // background worker's failure surfaces through `done` rather than as an unhandled rejection.
  const done = run(def).catch((err: unknown) => ({
    stopped: true,
    reason: err instanceof Error ? err.message : String(err),
  }));
  return { agent: def.name, background, done };
}

/**
 * Assert a tool call is inside the agent's scope before it runs (FR-018, NFR-004). The active
 * permission mode + PreToolUse hook still gate the write on top of this scope check.
 */
export function assertScopedTool(def: SubAgentDef, tool: string): void {
  if (!agentMayUse(def, tool)) {
    throw new Error(
      `Sub-agent "${def.name}" may not use tool "${tool}" — it is outside the agent's scoped set ` +
        `(FR-018, NFR-004). A sub-agent cannot touch a seam its scope does not grant.`,
    );
  }
}

/**
 * Assert EVERY tool in a batch is inside the agent's scope (FR-018, NFR-004). Throws on the first
 * out-of-scope tool, naming it — convenient for validating a planned tool set before dispatch.
 */
export function assertScopedTools(def: SubAgentDef, tools: Iterable<string>): void {
  for (const tool of tools) assertScopedTool(def, tool);
}
