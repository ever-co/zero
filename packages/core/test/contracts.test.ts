/**
 * Drives the parameterised conformance suite against the in-memory fakes, proving the suite is
 * GREEN for a conforming trio and exercising the seam contracts end to end.
 * @ever-zero/core · packages/core/test/contracts.test.ts
 */

import { describe, it, expect } from "vitest";

import {
  runAgentConformance,
  runGroundingConformance,
  runDecodeConformance,
  runDecodeAbsentEquivalence,
} from "./conformance.js";
import {
  makeFakeAgent,
  makeFakeGrounding,
  makeFakeDecode,
  fakeSchema,
} from "./fakes.js";
import { grammarFromSchema } from "../src/index.js";

// A1–A5: the hosted-style fake.
runAgentConformance(() => makeFakeAgent("hosted"));

// A4: the SAME assertions pass for local- and in-browser-style fakes — interface, not location.
describe("AgentProvider A4: identical contract across backend locations", () => {
  runAgentConformance(() => makeFakeAgent("local"));
  runAgentConformance(() => makeFakeAgent("browser"));
});

// B1–B5: grounding, including the embed-absent and embed-present variants.
runGroundingConformance(() => makeFakeGrounding());
describe("GroundingProvider B3: embed-present variant still conforms", () => {
  runGroundingConformance(() => makeFakeGrounding(undefined, true));
});

// C1d: decode (present). Concatenated tokens must satisfy the JSON grammar.
runDecodeConformance(() => makeFakeDecode(), {
  prompt: { intent: {} },
  grammar: grammarFromSchema(fakeSchema),
  validate: (decoded) => {
    try {
      JSON.parse(decoded);
      return true;
    } catch {
      return false;
    }
  },
});

// C2d: with NO decode backend, the Agent contract is byte-identical — same assertions pass.
runDecodeAbsentEquivalence(() => makeFakeAgent("hosted-no-decode"));

// Extra smoke assertions beyond the parameterised suite.
describe("contract smoke", () => {
  it("generate and stream converge on the same kind of Output", async () => {
    const agent = makeFakeAgent("hosted");
    const gen = await agent.generate({ intent: {} });
    let streamed: unknown;
    for await (const d of agent.stream({ intent: {} })) {
      if (d.kind === "final") streamed = d.output;
    }
    expect((gen as { plan: { type: string } }).plan.type).toBe(
      (streamed as { plan: { type: string } }).plan.type,
    );
  });
});
