/**
 * runTurn — the streaming-first console turn driver (§39, FR-002).
 *
 * The console drives the RESOLVED AgentProvider only (Principle 2/8) — never generation itself.
 * One turn: prompt → stream deltas → terminate on the single `final`, producing append-only
 * transcript entries. Uses local agents without a model.
 */

import { describe, expect, it } from "vitest";
import { runTurn } from "../src/console/turn-loop.js";
import { makeOfflineAgent } from "../src/offline-agent.js";
import { makeFakeAgent, makeNoFinalAgent } from "./fakes.js";
import type { UserInput } from "../src/console/contracts.js";

describe("runTurn — drives the resolved AgentProvider.stream (FR-002)", () => {
  it("streams a free-text prompt and stops at the single `final`", async () => {
    const agent = makeFakeAgent();
    const input: UserInput = { kind: "prompt", text: "make the homepage warmer" };
    const result = await runTurn(agent, "sess-1", input);

    expect(result.finalReached).toBe(true);
    // the fake streamed the raw prompt text to the resolved agent.
    expect(agent.streamCalls).toEqual(["make the homepage warmer"]);
  });

  it("produces append-only transcript entries: one user, then one agent", async () => {
    const agent = makeFakeAgent();
    const result = await runTurn(agent, "sess-1", { kind: "prompt", text: "hello" });

    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({ role: "user", content: "hello" });
    expect(result.entries[1]).toMatchObject({ role: "agent" });
    // both entries share the one turn id.
    expect(result.entries[0]!.turnId).toBe(result.entries[1]!.turnId);
  });

  it("projects the FINAL Output's plan copy into readable agent text (NOT raw JSON patches)", async () => {
    const agent = makeFakeAgent("hello world");
    const result = await runTurn(agent, "sess-1", { kind: "prompt", text: "go" });
    // The fake yields opaque `{step:1}`/`{step:2}` partials then a `final` whose plan is
    // `{type:"Text", props:{text:"hello world"}}`. The projector surfaces the plan's readable copy —
    // it must NOT dump the opaque partial patches as "agent text" (the prior lie).
    expect(result.text).toBe("hello world");
    expect(result.text).not.toContain("step");
    expect(result.text).not.toContain("{");
  });

  it("surfaces a real token estimate as usage when the adapter reports none (NFR-007)", async () => {
    const agent = makeFakeAgent("alpha beta gamma");
    const result = await runTurn(agent, "sess-1", { kind: "prompt", text: "go" });
    // The offline-style fake reports no usage → the loop estimates tokens over the projected text
    // (3 words → 3 tokens), a real approximation, never a char-count (which would be 16).
    expect(result.usage?.totalTokens).toBe(3);
  });

  it("renders a slash UserInput into the streamed prompt and the user transcript", async () => {
    const agent = makeFakeAgent();
    const result = await runTurn(agent, "sess-1", { kind: "slash", name: "fact", args: "x is y" });
    // transcript user line uses the `/name args` form; the streamed prompt uses `name args`.
    expect(result.entries[0]!.content).toBe("/fact x is y");
    expect(agent.streamCalls).toEqual(["fact x is y"]);
  });

  it("keeps readable text if a wrapped plan stream stops before the final", async () => {
    const offline = makeOfflineAgent();
    const result = await runTurn({
      generate: offline.generate.bind(offline),
      async *stream(prompt, opts) {
        for await (const event of offline.stream(prompt, opts)) {
          if (event.kind === "final") return;
          yield event;
        }
      },
    }, "sess-1", { kind: "prompt", text: "Nearby Trails" });
    expect(result.finalReached).toBe(false);
    expect(result.text).toBe("Nearby Trails");
    expect(result.entries.at(-1)).toMatchObject({ role: "agent", content: result.text });
  });

  it("reports finalReached=false when the stream ends without a `final` (aborted-style)", async () => {
    const agent = makeNoFinalAgent();
    const result = await runTurn(agent, "sess-1", { kind: "prompt", text: "go" });
    expect(result.finalReached).toBe(false);
  });
});
