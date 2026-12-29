/**
 * The Agent prepends the 041 INSTRUCTION-LAYER preamble as the leading `<instructions>` block of the
 * prompt and stamps its contentHash on the span (041-agent-instructions; FR-007/FR-013/FR-014).
 * @ever-zero/provider-ai-sdk · test/instruction-preamble.test.ts
 *
 * The runtime folds the authored identity/rules/duties + the canonical sink into ONE preamble and
 * threads it onto the turn via `GenOpts.providerOptions.instructionPreamble`. This pins the adapter
 * behavior:
 *   - the composed `prompt` opens with `<instructions>…</instructions>` carrying the preamble text,
 *     BEFORE the intent + the grounded `<data>` block (guidance about WHO/HOW, distinct from data —
 *     Principle 5);
 *   - the `agent.generate` span carries `ever.instructions_hash` = the preamble contentHash;
 *   - WITHOUT a preamble the prompt is unchanged (no `<instructions>` block) and no hash is stamped
 *     (the greenfield zero-cost case, FR-010).
 *
 * The `ai` vendor SDK is fully mocked (no network, no LLM); we capture the composed `prompt`.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const generateText = vi.fn();
const streamText = vi.fn();

vi.mock("ai", () => {
  return {
    Output: { object: (spec: unknown) => ({ __output: spec }) },
    gateway: (id: string) => ({ __model: id }),
    createGateway: (_opts: { apiKey?: string }) => (id: string) => ({ __model: id }),
    dynamicTool: (cfg: { execute: (args: unknown) => Promise<unknown> }) => ({ __tool: cfg }),
    jsonSchema: (schema: unknown) => ({ jsonSchema: schema }),
    isStepCount: (n: number) => ({ __stop: n }),
    generateText: (opts: unknown) => generateText(opts),
    streamText: (opts: unknown) => streamText(opts),
  };
});

const { AiSdkAgent } = await import("../src/agent.js");
const { planSchema, validPlan, fakeConfig, fakeSecret, spanOpener, recordingSpan } = await import(
  "./fixtures.js"
);

/** The GenOpts.providerOptions slice the runtime threads (kit schema + an optional preamble). */
function opts(extra: Record<string, unknown> = {}) {
  return {
    providerOptions: {
      outputSchema: planSchema,
      kitVersion: "1.2.3",
      dataVersion: "d9",
      tier: 3,
      ...extra,
    },
  } as never;
}

const PREAMBLE = { text: "I am a calm, concise agent. Always cite a source.", contentHash: "abc12345" };

beforeEach(() => {
  generateText.mockReset();
  streamText.mockReset();
  generateText.mockImplementation(async () => ({
    experimental_output: validPlan,
    usage: { inputTokens: 5, outputTokens: 6 },
    providerMetadata: { gateway: { cost: 0 } },
  }));
});

describe("041 · the Agent prepends the instruction-layer preamble as the leading <instructions> block (FR-014)", () => {
  it("composes `<instructions>…</instructions>` BEFORE the intent + grounded data", async () => {
    let seenPrompt = "";
    generateText.mockImplementation(async (o: { prompt: string }) => {
      seenPrompt = o.prompt;
      return { experimental_output: validPlan, usage: {}, providerMetadata: { gateway: { cost: 0 } } };
    });
    const agent = new AiSdkAgent({ config: fakeConfig(), secret: fakeSecret("AI_GATEWAY_API_KEY", "k") });

    await agent.generate("render the jobs page", opts({ instructionPreamble: PREAMBLE }));

    expect(seenPrompt).toContain("<instructions>");
    expect(seenPrompt).toContain("Always cite a source.");
    expect(seenPrompt).toContain("</instructions>");
    // the <instructions> block leads — it appears BEFORE the intent text.
    expect(seenPrompt.indexOf("<instructions>")).toBeLessThan(seenPrompt.indexOf("render the jobs page"));
  });

  it("stamps ever.instructions_hash (the preamble contentHash) on the agent.generate span (FR-008)", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "k"),
      startSpan: spanOpener(sink as never),
    });

    await agent.generate("render the jobs page", opts({ instructionPreamble: PREAMBLE }));

    expect(sink.span!.attrs["ever.instructions_hash"]).toBe("abc12345");
  });

  it("WITHOUT a preamble: no <instructions> block, no hash (zero-cost, FR-010)", async () => {
    let seenPrompt = "";
    generateText.mockImplementation(async (o: { prompt: string }) => {
      seenPrompt = o.prompt;
      return { experimental_output: validPlan, usage: {}, providerMetadata: { gateway: { cost: 0 } } };
    });
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "k"),
      startSpan: spanOpener(sink as never),
    });

    await agent.generate("render the jobs page", opts()); // no preamble

    expect(seenPrompt).not.toContain("<instructions>");
    expect(sink.span!.attrs["ever.instructions_hash"]).toBeUndefined();
  });

  it("an EMPTY-text preamble is treated as ABSENT (no block, no hash; FR-010)", async () => {
    let seenPrompt = "";
    generateText.mockImplementation(async (o: { prompt: string }) => {
      seenPrompt = o.prompt;
      return { experimental_output: validPlan, usage: {}, providerMetadata: { gateway: { cost: 0 } } };
    });
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "k"),
      startSpan: spanOpener(sink as never),
    });

    await agent.generate("render the jobs page", opts({ instructionPreamble: { text: "   \n", contentHash: "x" } }));

    expect(seenPrompt).not.toContain("<instructions>");
    expect(sink.span!.attrs["ever.instructions_hash"]).toBeUndefined();
  });
});
