/**
 * runTurn now hands the agent a GATED toolset + the trajectory budget when a ToolHost is wired
 * (residual 034: turn-loop wiring). The bounded loop the adapter runs can therefore only ever reach
 * a tool THROUGH the one permission model (FR-016/-020, NFR-004; §16b.3).
 */

import { describe, expect, it, vi } from "vitest";
import { runTurn } from "../../src/console/turn-loop.js";
import { ToolHost } from "../../src/console/tool-host.js";
import { cannedOutput } from "../fakes.js";
import type { AgentProvider, Delta, GenOpts, Prompt } from "@ever-zero/core";
import { partial, final } from "@ever-zero/core";
import type { ConsoleTool, ToolContext } from "../../src/console/contracts.js";

const ctx: ToolContext = { sessionId: "s1", mode: "accept-edits", repoRoot: "/r" };

/** A fake agent that RECORDS the GenOpts it was streamed with (to assert the gated toolset wiring). */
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

function readTool(): ConsoleTool {
  return { name: "why", source: "builtin", kind: "read", capabilities: [], inputSchema: {}, invoke: async () => ({}) };
}

describe("runTurn — gated toolset wiring (FR-016, §16b.3)", () => {
  it("hands the agent the mounted tools + a stop budget when a host is supplied", async () => {
    const agent = recordingAgent();
    const host = new ToolHost();
    host.mount(readTool());
    await runTurn(agent, "s1", { kind: "prompt", text: "go" }, { host, toolCtx: ctx });

    const opts = agent.streamOpts[0];
    expect(opts).toBeDefined();
    expect(opts!.tools).toBeDefined();
    expect(Object.keys(opts!.tools!)).toContain("why");
    // bounded by the trajectory budget so the loop can never thrash (§9.1).
    expect(opts!.stopWhen).toEqual({ kind: "stepCount", n: 20 });
  });

  it("a pure turn (no host) hands NO tools — a deterministic template-fill turn (FR-002)", async () => {
    const agent = recordingAgent();
    await runTurn(agent, "s1", { kind: "prompt", text: "go" });
    const opts = agent.streamOpts[0];
    // A pure turn carries NO tools / NO budget — but it STILL threads the kit Output schema so a real
    // adapter can validate the Output (FR-004/FR-013). The opts are therefore defined (schema-only).
    expect(opts).toBeDefined();
    expect(opts!.tools).toBeUndefined();
    expect(opts!.stopWhen).toBeUndefined();
    expect(opts!.providerOptions?.["outputSchema"]).toBeDefined();
  });

  it("threads the kit Output schema on every turn so a real adapter does not throw (FR-004)", async () => {
    const agent = recordingAgent();
    const host = new ToolHost();
    host.mount(readTool());
    await runTurn(agent, "s1", { kind: "prompt", text: "go" }, { host, toolCtx: ctx });
    // The gated turn ALSO carries providerOptions.outputSchema (the real adapter's precondition).
    expect(agent.streamOpts[0]!.providerOptions?.["outputSchema"]).toBeDefined();
  });
});
