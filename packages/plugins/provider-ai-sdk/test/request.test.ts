/**
 * request.ts — normalizing the vendor-free Prompt + GenOpts into the internal AgentTurn
 * (data-model §2). The turn MUST carry a kit outputSchema (FR-004) or it cannot be validated.
 */

import { describe, expect, it } from "vitest";
import { toAgentTurn, turnModelString } from "../src/request.js";
import { planSchema, injectedGrounding } from "./fixtures.js";

describe("toAgentTurn", () => {
  it("throws when no kit outputSchema is provided (FR-004/FR-013)", () => {
    expect(() => toAgentTurn("render the jobs page", {}, false)).toThrow(/outputSchema/);
  });

  it("reads a bare string prompt as the intent with empty grounding + defaults", () => {
    const turn = toAgentTurn(
      "render the jobs page",
      { providerOptions: { outputSchema: planSchema } },
      false,
    );
    expect(turn.intent).toBe("render the jobs page");
    expect(turn.grounding).toEqual({ facts: [] });
    expect(turn.tier).toBe(2); // default synthesis tier
    expect(turn.tools).toEqual([]);
    expect(turn.stream).toBe(false);
  });

  it("pulls intent + grounding out of a structured prompt", () => {
    const grounding = injectedGrounding();
    const turn = toAgentTurn(
      { intent: "summarize", grounding },
      { providerOptions: { outputSchema: planSchema } },
      true,
    );
    expect(turn.intent).toBe("summarize");
    expect(turn.grounding).toBe(grounding);
    expect(turn.stream).toBe(true);
  });

  it("carries model/seed/maxTokens/signal from GenOpts", () => {
    const signal = new AbortController().signal;
    const turn = toAgentTurn(
      "x",
      {
        model: { provider: "openai", model: "gpt-5" },
        seed: 42,
        maxTokens: 256,
        signal,
        providerOptions: { outputSchema: planSchema, tier: 3 },
      },
      false,
    );
    expect(turn.model).toEqual({ provider: "openai", model: "gpt-5" });
    expect(turn.seed).toBe(42);
    expect(turn.maxTokens).toBe(256);
    expect(turn.signal).toBe(signal);
    expect(turn.tier).toBe(3);
  });
});

describe("turnModelString", () => {
  it("renders a structured ModelRef as provider/model", () => {
    const turn = toAgentTurn(
      "x",
      { model: { provider: "openai", model: "gpt-5" }, providerOptions: { outputSchema: planSchema } },
      false,
    );
    expect(turnModelString(turn)).toBe("openai/gpt-5");
  });

  it("is undefined when the turn pins no model", () => {
    const turn = toAgentTurn("x", { providerOptions: { outputSchema: planSchema } }, false);
    expect(turnModelString(turn)).toBeUndefined();
  });
});
