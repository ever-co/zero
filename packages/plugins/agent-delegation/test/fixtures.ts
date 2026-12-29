import { makeOutput, type AgentProvider, type StandardSchema } from "@ever-zero/core";
import { vi } from "vitest";
import {
  createDelegation, type ChildGrant, type DelegationExecutor, type RootGrant, type ServiceBinding,
} from "../src/index.js";

const schema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) },
};
export const output = makeOutput({ schema, plan: { type: "summary", props: { text: "untrusted" } } });
export const ask = { agent: "review", prompt: "Review this request" };
export function agent(generate: AgentProvider["generate"]): AgentProvider {
  return { generate, async *stream() { throw new Error("No implicit streaming"); } };
}

export function binding(accepted: ChildGrant): ServiceBinding {
  return {
    handle: { kind: "service" }, accepted,
    enforces: {
      privateSession: true, gatedTools: true, stepLimit: true,
      costLimit: true, deadline: true, cancellation: true,
    },
  };
}

export function fixture(executor: DelegationExecutor, overrides: Partial<RootGrant> = {}) {
  const check = vi.fn(async () => ({ allow: true }));
  const execute = vi.fn(async (value: unknown) => value);
  const review = { executor, maxSteps: 2, costPerStep: 3, tools: ["read"], delegates: ["review", "summarize"] };
  const host: RootGrant = {
    root: { application: "site", tenant: "tenant-1", principal: "user-2", runId: "run-3" },
    agents: { review, summarize: { ...review, tools: ["read", "write"], delegates: [] } },
    steps: 6, cost: 18, maxDepth: 2, deadline: Date.now() + 60_000,
    tools: {
      read: { name: "read", source: "wired", inputSchema: schema, execute },
      write: { name: "write", source: "wired", inputSchema: schema, execute },
    },
    gate: { check },
    ...overrides,
  };
  return { host, check, execute, open: () => createDelegation(async () => host) };
}
