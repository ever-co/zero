/**
 * console/agents/dispatch — dispatch a sub-agent, optionally backgrounded, always scope-gated
 * (T036, FR-017/-018, NFR-004).
 *
 * Complements agents.test.ts (which loads defs from disk). Here we drive the dispatch primitive
 * directly with synthetic `SubAgentDef`s: the background flag resolution precedence, that the runner
 * result (stopped/reason) propagates through `done`, the default no-op completion, and that
 * `assertScopedTool` enforces least privilege both ways. The runner is a MOCK — no model, no network.
 */

import { describe, expect, it, vi } from "vitest";
import { dispatchAgent, assertScopedTool } from "../../src/console/agents/dispatch.js";
import { agentMayUse } from "../../src/console/agents/registry.js";
import type { SubAgentDef } from "../../src/console/contracts-v2.js";
import type { LoopBudget } from "../../src/contracts.js";

const budget: LoopBudget = { evalBar: 0.8, toolCallCeiling: 10 };

function def(overrides: Partial<SubAgentDef> = {}): SubAgentDef {
  return {
    name: "sweeper",
    description: "scoped agent",
    tools: ["eval", "why"],
    context: "separate",
    background: false,
    ...overrides,
  };
}

describe("sub-agent dispatch (FR-017/-018, NFR-004)", () => {
  it("background defaults from the def, and the option force-overrides it", () => {
    const fg = dispatchAgent(def({ background: false }), { budget });
    expect(fg.background).toBe(false);

    const bg = dispatchAgent(def({ background: true }), { budget });
    expect(bg.background).toBe(true);

    // A `0 loop`/`0 workflow` can opt a foreground def into the background.
    const forced = dispatchAgent(def({ background: false }), { budget, background: true });
    expect(forced.background).toBe(true);
  });

  it("the dispatch handle carries the agent name and a done promise", async () => {
    const dispatch = dispatchAgent(def({ name: "eval-sweeper" }), { budget, run: async () => ({ stopped: false }) });
    expect(dispatch.agent).toBe("eval-sweeper");
    await expect(dispatch.done).resolves.toEqual({ stopped: false });
  });

  it("the runner result (stopped + reason) propagates through done", async () => {
    const run = vi.fn(async () => ({ stopped: true, reason: "budget exhausted" }));
    const dispatch = dispatchAgent(def(), { budget, run });
    const result = await dispatch.done;
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.stopped).toBe(true);
    expect(result.reason).toBe("budget exhausted");
  });

  it("the runner receives the dispatched def (so it runs under that agent's scope)", async () => {
    const run = vi.fn(async () => ({ stopped: false }));
    const d = def({ name: "router", tools: ["preview"] });
    await dispatchAgent(d, { budget, run }).done;
    expect(run).toHaveBeenCalledWith(d);
  });

  it("with no runner injected, dispatch completes as a no-op (not stopped)", async () => {
    const dispatch = dispatchAgent(def(), { budget });
    await expect(dispatch.done).resolves.toEqual({ stopped: false });
  });

  it("agentMayUse is the scope predicate; assertScopedTool enforces it both ways", () => {
    const d = def({ tools: ["eval", "why"] });
    expect(agentMayUse(d, "eval")).toBe(true);
    expect(agentMayUse(d, "deploy")).toBe(false);

    expect(() => assertScopedTool(d, "eval")).not.toThrow();
    expect(() => assertScopedTool(d, "deploy")).toThrow(/outside the agent's scoped set/i);
    // The error names the agent + the denied tool (FR-018, NFR-004).
    expect(() => assertScopedTool(d, "deploy")).toThrow(/sweeper/);
    expect(() => assertScopedTool(d, "deploy")).toThrow(/deploy/);
  });
});
