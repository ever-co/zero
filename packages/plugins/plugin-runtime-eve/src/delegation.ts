/** 060 FR-013. Provider project entry for authenticated, resumable child tasks. */
import { defineDynamic, type DynamicContext, type DynamicToolResult } from "eve/tools";
import { agent, type AgentToolModel } from "eve/tools/agent";
import { agentRouter } from "eve/tools/agent_router";

export type ServiceDelegation =
  | { readonly mode: "current" }
  | { readonly mode: "router" }
  | { readonly mode: "models"; readonly choices: Readonly<Record<string, Exclude<AgentToolModel, string>>> };

/** Call only after approving the current model and all inherited capabilities. */
export function serviceDelegationTool(binding: ServiceDelegation): DynamicToolResult {
  switch (binding.mode) {
    case "current": return agent();
    case "router": return agentRouter();
    case "models": {
      const pairs = Object.entries(binding.choices);
      if (!pairs.length || pairs.length > 64 || pairs.some(([name, choice]) =>
        !/^[a-z][a-z0-9_-]{0,63}$/.test(name) || Object.hasOwn(Object.prototype, name) ||
        !choice || typeof choice !== "object" || typeof choice.description !== "string" ||
        !choice.description.trim() || choice.description.length > 1024 || !choice.model ||
        choice.model === "*")) throw new TypeError("Invalid delegation menu");
      return agent({ models: Object.fromEntries(pairs.map(([name, choice]) => [name, { ...choice }])) });
    }
    default: throw new TypeError("Unknown delegation mode");
  }
}

/** Resolve at each offer. Never broaden a menu after an authorization failure. */
export function defineServiceDelegation(
  authorize: (context: DynamicContext) => ServiceDelegation | null | Promise<ServiceDelegation | null>,
) {
  return defineDynamic(async context => {
    if (!context.session.auth.current || context.session.parent || context.parentSessionId) return null;
    const binding = await authorize(context);
    return binding === null ? null : serviceDelegationTool(binding);
  });
}
