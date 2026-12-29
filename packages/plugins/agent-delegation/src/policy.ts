/** 060 FR-001–002 · Copy host grants and recheck live policy at each tool call. */
import { isToolDef, type PolicyGateHook, type ToolSet } from "@ever-zero/core";
import { DelegationError, type AgentPolicy, type RootGrant } from "./types.js";

export function positive(n: number): boolean {
  return Number.isSafeInteger(n) && n > 0;
}

function name(value: string): boolean {
  return typeof value === "string" && value.trim() !== "" && value.trim() === value;
}

export function names(values: readonly string[]): readonly string[] {
  if (!Array.isArray(values) || !values.every(name) || new Set(values).size !== values.length) {
    throw new DelegationError("grant");
  }
  return Object.freeze([...values]);
}

export function snapshot(grant: RootGrant) {
  const { root, agents, tools, gate, deadline, maxDepth, signal } = grant;
  const { application, tenant, principal, runId } = root ?? {};
  if (![application, tenant, principal, runId].every(name)) throw new DelegationError("unauthenticated");
  if (![grant.steps, grant.cost, maxDepth, deadline].every(positive)) throw new DelegationError("budget");
  if (typeof gate?.check !== "function" || !agents || !tools) throw new DelegationError("grant");
  const approved: ToolSet = Object.create(null);
  for (const [key, tool] of Object.entries(tools)) {
    if (!name(key) || !isToolDef(tool) || tool.name !== key) throw new DelegationError("grant");
    approved[key] = Object.freeze({ ...tool });
  }
  const roster = new Map<string, AgentPolicy>();
  for (const [id, agent] of Object.entries(agents)) {
    if (!name(id) || typeof agent?.executor !== "function" ||
        !positive(agent.costPerStep) || !positive(agent.maxSteps)) throw new DelegationError("grant");
    roster.set(id, { ...agent, tools: names(agent.tools), delegates: names(agent.delegates ?? []) });
  }
  return {
    root: Object.freeze({ application, tenant, principal, runId }),
    roster, approved, deadline, maxDepth, signal, gate,
    remaining: { steps: grant.steps, cost: grant.cost },
  };
}

export function narrowTools(
  approved: ToolSet, selected: readonly string[], gate: PolicyGateHook, check: () => void,
): ToolSet {
  const narrowed: ToolSet = Object.create(null);
  for (const key of selected) {
    const { name, description, inputSchema, source, execute } = approved[key]!;
    narrowed[key] = Object.freeze({
      name, description, inputSchema, source,
      ...(execute && {
        async execute(input: unknown) {
          check();
          const decision = await gate.check({ kind: "tool", tool: key });
          check();
          if (decision.allow !== true) throw new DelegationError("grant");
          const result = await execute(input);
          check();
          return result;
        },
      }),
    });
  }
  return Object.freeze(narrowed);
}
