/**
 * Additive coverage for the configurable trajectory budget on runTurn. Omitting `stopWhen` keeps
 * the exact current default (`stepCountIs(20)` = defaultStopCondition); supplying one hands the
 * agent a tighter cap. A pure turn (no host) hands NO tools/budget — but it STILL threads the kit
 * Output schema on `providerOptions.outputSchema` so a real adapter can validate the Output (gap #2,
 * FR-004/FR-013); a pure turn no longer hands a bare `undefined`.
 */

import { describe, expect, it, vi } from "vitest";
import { runTurn } from "../../src/console/turn-loop.js";
import { ToolHost } from "../../src/console/tool-host.js";
import { cannedOutput } from "../fakes.js";
import { partial, final, defaultStopCondition, stepCountIs } from "@ever-zero/core";
import type { AgentProvider, Delta, GenOpts, Prompt } from "@ever-zero/core";
import type { ConsoleTool, ToolContext } from "../../src/console/contracts.js";

const ctx: ToolContext = { sessionId: "s1", mode: "accept-edits", repoRoot: "/r" };

function recordingAgent(): AgentProvider & { streamOpts: (GenOpts | undefined)[] } {
  const streamOpts: (GenOpts | undefined)[] = [];
  const output = cannedOutput();
  return {
    streamOpts,
    generate: vi.fn(async () => output),
    async *stream(_p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      streamOpts.push(o);
      yield partial({ step: 1 });
      yield final(output);
    },
  };
}

const readTool = (): ConsoleTool => ({
  name: "why",
  source: "builtin",
  kind: "read",
  capabilities: [],
  inputSchema: {},
  invoke: async () => ({}),
});

describe("runTurn — configurable trajectory budget (additive)", () => {
  it("defaults to defaultStopCondition (stepCountIs(20)) when stopWhen is omitted", async () => {
    const agent = recordingAgent();
    const host = new ToolHost();
    host.mount(readTool());
    await runTurn(agent, "s1", { kind: "prompt", text: "go" }, { host, toolCtx: ctx });
    expect(agent.streamOpts[0]!.stopWhen).toEqual(defaultStopCondition);
    expect(agent.streamOpts[0]!.stopWhen).toEqual({ kind: "stepCount", n: 20 });
  });

  it("honors a caller-supplied tighter budget", async () => {
    const agent = recordingAgent();
    const host = new ToolHost();
    host.mount(readTool());
    await runTurn(agent, "s1", { kind: "prompt", text: "go" }, {
      host,
      toolCtx: ctx,
      stopWhen: stepCountIs(5),
    });
    expect(agent.streamOpts[0]!.stopWhen).toEqual({ kind: "stepCount", n: 5 });
  });

  it("a pure turn (no host) hands NO tools/budget but STILL threads the kit schema (FR-002/FR-004)", async () => {
    const agent = recordingAgent();
    await runTurn(agent, "s1", { kind: "prompt", text: "go" }, { stopWhen: stepCountIs(5) });
    const opts = agent.streamOpts[0];
    // No tools, and no budget without a host (stopWhen only rides the gated path) — but the schema is
    // threaded so a real adapter does not throw "missing kit outputSchema" (gap #2).
    expect(opts).toBeDefined();
    expect(opts!.tools).toBeUndefined();
    expect(opts!.stopWhen).toBeUndefined();
    expect(opts!.providerOptions?.["outputSchema"]).toBeDefined();
  });
});
