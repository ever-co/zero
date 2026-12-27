/**
 * Additive coverage for the CREDS-FREE degrade path (residual 034: turn loop must NOT crash when no
 * model/agent is provisioned). With a `null` agent, `runTurn` surfaces a clear, vendor-free system
 * notice and returns `degraded: true` — it generates nothing, applies nothing, and never throws
 * (Principle 8). A resolved agent runs the normal gated turn (`degraded: false`).
 */

import { describe, expect, it } from "vitest";
import { runTurn, NO_AGENT_NOTICE } from "../../src/console/turn-loop.js";
import { makeFakeAgent } from "../fakes.js";
import type { UserInput } from "../../src/console/contracts.js";

describe("runTurn — degrades gracefully with NO agent (creds-free, residual 034)", () => {
  it("does NOT crash: returns a degraded TurnResult with the clear notice", async () => {
    const input: UserInput = { kind: "prompt", text: "make the homepage warmer" };
    const result = await runTurn(null, "sess-1", input);
    expect(result.degraded).toBe(true);
    expect(result.finalReached).toBe(false);
    expect(result.text).toBe("");
  });

  it("appends a system transcript entry carrying the vendor-free notice", async () => {
    const result = await runTurn(null, "sess-1", { kind: "prompt", text: "hi" });
    // user line, then a single system notice — no agent line (nothing was generated).
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({ role: "user", content: "hi" });
    expect(result.entries[1]).toMatchObject({ role: "system", content: NO_AGENT_NOTICE });
    expect(result.entries.some((e) => e.role === "agent")).toBe(false);
  });

  it("the notice names no model vendor (Principle 8)", () => {
    expect(NO_AGENT_NOTICE).toMatch(/no model resolved/i);
    expect(NO_AGENT_NOTICE.toLowerCase()).not.toMatch(/openai|anthropic|claude|gpt|gemini/);
  });

  it("a resolved agent runs the normal turn (degraded: false) — behavior preserved", async () => {
    const result = await runTurn(makeFakeAgent(), "sess-1", { kind: "prompt", text: "go" });
    expect(result.degraded).toBe(false);
    expect(result.finalReached).toBe(true);
  });
});
