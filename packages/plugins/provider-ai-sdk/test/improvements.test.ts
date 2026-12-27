/**
 * improvements.test.ts — additive coverage for the flagship-hardening pass on @ever-zero/provider-ai-sdk.
 * Every test here exercises a NEW behavior added without changing any existing contract:
 *   - the agent reads the STABLE v6 result accessors (`output` / `partialOutputStream`), with the
 *     `@deprecated experimental_*` aliases still honored as a fallback;
 *   - the COMPLETE C3 mandated-metric set (totalTokens / cache read + write / reasoning tokens) is
 *     recorded on the trace when present — preferring the nested `*Details` shape, falling back to the
 *     deprecated flat aliases — and the STREAM path now also surfaces gateway cost;
 *   - the repair re-prompt framing is overridable via AgentDeps.frameRepairPrompt;
 *   - an agentic tool whose `execute` returns SYNCHRONOUSLY is handled identically to an async one;
 *   - the output spec guard fails loud on a missing/!Standard schema (FR-004);
 *   - memory path normalization drops `.`/`..` traversal segments (defense-in-depth).
 *
 * The `ai` module is mocked: NO network, NO real LLM, NO filesystem.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const generateText = vi.fn();
const streamText = vi.fn();

vi.mock("ai", () => {
  return {
    Output: { object: (spec: unknown) => ({ __output: spec }) },
    gateway: (id: string) => ({ __model: id }),
    createGateway: (_opts: { apiKey?: string }) => (id: string) => ({ __model: id }),
    dynamicTool: (cfg: unknown) => ({ __tool: cfg }),
    // jsonSchema() wraps a JSON Schema into the SDK's Schema (memory-tool.ts's PATH_SCHEMA); the mock
    // preserves the JSON-schema-bearing shape so the loop stores it verbatim into the tool.
    jsonSchema: (schema: unknown) => ({ jsonSchema: schema }),
    stepCountIs: (n: number) => ({ __stop: "stepCount", n }),
    hasToolCall: (name: string) => ({ __stop: "hasToolCall", name }),
    isLoopFinished: () => ({ __stop: "isLoopFinished" }),
    generateText: (opts: unknown) => generateText(opts),
    streamText: (opts: unknown) => streamText(opts),
  };
});

const { AiSdkAgent, defaultRepairPrompt } = await import("../src/agent.js");
const { outputSpecFor } = await import("../src/output.js");
const { unstorageMemoryStore } = await import("../src/memory-tool.js");
const { buildAgenticToolSet } = await import("../src/tool-loop.js");
const {
  planSchema,
  validPlan,
  invalidPlan,
  fakeConfig,
  fakeSecret,
  spanOpener,
  recordingSpan,
} = await import("./fixtures.js");

import type { CoreToolSet, PolicyGateHook } from "../src/tokens.js";

function opts(extra: Record<string, unknown> = {}) {
  return {
    providerOptions: { outputSchema: planSchema, kitVersion: "1.0.0", dataVersion: "d1", tier: 3 },
    ...extra,
  } as never;
}

const allowGate: PolicyGateHook = { async check() { return { allow: true }; } };

beforeEach(() => {
  generateText.mockReset();
  streamText.mockReset();
});

describe("stable v6 result accessors (the @deprecated experimental_* are a fallback)", () => {
  it("generate reads the STABLE `result.output` (not only experimental_output)", async () => {
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
    });
    // Only the stable `output` is set — the prior code (experimental_output only) would have failed.
    generateText.mockImplementation(async () => ({ output: validPlan }));
    const out = await agent.generate("render", opts({ tools: [] }));
    expect(out).toBeDefined();
  });

  it("generate still honors the @deprecated `experimental_output` when that is all the SDK returns", async () => {
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
    });
    generateText.mockImplementation(async () => ({ experimental_output: validPlan }));
    const out = await agent.generate("render", opts({ tools: [] }));
    expect(out).toBeDefined();
  });

  it("stream reads the STABLE `partialOutputStream` + `output`", async () => {
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
    });
    streamText.mockImplementation(() => ({
      partialOutputStream: (async function* () {
        yield { type: "page" };
        yield { type: "page", title: "He" };
      })(),
      output: Promise.resolve(validPlan),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 2 }),
    }));
    const deltas: { kind: string }[] = [];
    for await (const d of agent.stream("render", opts({ tools: [] }))) deltas.push(d);
    expect(deltas.filter((d) => d.kind === "partial").length).toBeGreaterThanOrEqual(2);
    expect(deltas.filter((d) => d.kind === "final")).toHaveLength(1);
  });
});

describe("richer usage metrics on the trace (additive)", () => {
  it("records total.tokens + cache.read.tokens when the SDK reports them (generate)", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });
    generateText.mockImplementation(async () => ({
      output: validPlan,
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
        inputTokenDetails: { cacheReadTokens: 7 },
      },
      providerMetadata: { gateway: { cost: 0.001 } },
    }));
    await agent.generate("render", opts({ tools: [] }));
    expect(sink.span!.attrs["total.tokens"]).toBe(30);
    expect(sink.span!.attrs["cache.read.tokens"]).toBe(7);
    expect(sink.span!.attrs["cost.usd"]).toBe(0.001);
  });

  it("completes the C3 metric set: cache.write.tokens + reasoning.tokens from the nested details (generate)", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });
    // The full ai@6 LanguageModelUsage shape: cache read+write under inputTokenDetails, reasoning
    // under outputTokenDetails. All four token detail counts must reach the trace verbatim.
    generateText.mockImplementation(async () => ({
      output: validPlan,
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
        inputTokenDetails: { cacheReadTokens: 7, cacheWriteTokens: 3 },
        outputTokenDetails: { reasoningTokens: 5 },
      },
    }));
    await agent.generate("render", opts({ tools: [] }));
    expect(sink.span!.attrs["cache.read.tokens"]).toBe(7);
    expect(sink.span!.attrs["cache.write.tokens"]).toBe(3);
    expect(sink.span!.attrs["reasoning.tokens"]).toBe(5);
  });

  it("falls back to the @deprecated flat usage aliases (cachedInputTokens / reasoningTokens)", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });
    // A gateway that fills ONLY the deprecated flat aliases (no `*Details`) must still surface the
    // cache-read + reasoning counts — the reader prefers nested, falls back to flat, invents nothing.
    generateText.mockImplementation(async () => ({
      output: validPlan,
      usage: { inputTokens: 4, outputTokens: 6, cachedInputTokens: 2, reasoningTokens: 1 },
    }));
    await agent.generate("render", opts({ tools: [] }));
    expect(sink.span!.attrs["cache.read.tokens"]).toBe(2);
    expect(sink.span!.attrs["reasoning.tokens"]).toBe(1);
    // cache.write was never reported, so the attribute is absent (nothing fabricated).
    expect(sink.span!.attrs).not.toHaveProperty("cache.write.tokens");
  });

  it("records the full C3 token set on the STREAM path too", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });
    streamText.mockImplementation(() => ({
      partialOutputStream: (async function* () { yield { type: "page" }; })(),
      output: Promise.resolve(validPlan),
      usage: Promise.resolve({
        inputTokens: 8,
        outputTokens: 9,
        totalTokens: 17,
        inputTokenDetails: { cacheReadTokens: 4, cacheWriteTokens: 2 },
        outputTokenDetails: { reasoningTokens: 3 },
      }),
    }));
    for await (const _ of agent.stream("render", opts({ tools: [] }))) { void _; }
    expect(sink.span!.attrs["prompt.tokens"]).toBe(8);
    expect(sink.span!.attrs["output.tokens"]).toBe(9);
    expect(sink.span!.attrs["total.tokens"]).toBe(17);
    expect(sink.span!.attrs["cache.read.tokens"]).toBe(4);
    expect(sink.span!.attrs["cache.write.tokens"]).toBe(2);
    expect(sink.span!.attrs["reasoning.tokens"]).toBe(3);
  });

  it("surfaces gateway cost on the STREAM path too (previously lost)", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });
    streamText.mockImplementation(() => ({
      partialOutputStream: (async function* () { yield { type: "page" }; })(),
      output: Promise.resolve(validPlan),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 2 }),
      providerMetadata: Promise.resolve({ gateway: { cost: 0.005 } }),
    }));
    for await (const _ of agent.stream("render", opts({ tools: [] }))) { void _; }
    expect(sink.span!.attrs["cost.usd"]).toBe(0.005);
  });
});

describe("repair re-prompt framing", () => {
  it("defaultRepairPrompt appends an inert validation-issues data block", () => {
    const out = defaultRepairPrompt({ basePrompt: "BASE", issues: [{ message: "boom" }], attempt: 1 });
    expect(out).toContain("BASE");
    expect(out).toContain('<validation-issues attempt="1">');
    expect(out).toContain("boom");
  });

  it("AgentDeps.frameRepairPrompt overrides the framing used on repair", async () => {
    let seenRepairPrompt = "";
    const agent = new AiSdkAgent({
      config: fakeConfig({ repair: { maxAttempts: 1, onExhaustion: "reject" } }),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      frameRepairPrompt: ({ basePrompt }) => `${basePrompt}\n<<CUSTOM-REPAIR>>`,
    });
    generateText
      .mockImplementationOnce(async () => ({ output: invalidPlan })) // first invalid → triggers repair
      .mockImplementationOnce(async (o: { prompt: string }) => {
        seenRepairPrompt = o.prompt;
        return { output: validPlan };
      });
    const out = await agent.generate("render", opts({ tools: [] }));
    expect(out).toBeDefined();
    expect(seenRepairPrompt).toContain("<<CUSTOM-REPAIR>>"); // the override was used
  });
});

describe("agentic tools — a SYNCHRONOUS execute is handled like an async one", () => {
  it("awaits a sync tool result and frames it as DATA", async () => {
    const tools: CoreToolSet = {
      "calc.now": {
        name: "calc.now",
        inputSchema: planSchema as never,
        source: "plugin",
        // returns a plain value, NOT a Promise.
        execute: ((): { value: 42 } => ({ value: 42 })) as never,
      },
    };
    const set = buildAgenticToolSet(tools, () => {}, allowGate);
    const tool = (set["calc.now"] as unknown as { __tool: { execute: (a: unknown) => Promise<string> } }).__tool;
    const out = await tool.execute({});
    expect(out).toContain("<tool-result");
    expect(out).toContain('"value":42');
  });
});

describe("outputSpecFor guard (FR-004)", () => {
  it("throws a clear error when handed a non-Standard-Schema (missing `~standard`)", () => {
    expect(() => outputSpecFor({} as never)).toThrow(/Standard Schema|FR-004/);
    expect(() => outputSpecFor(undefined as never)).toThrow();
  });

  it("accepts a real Standard Schema (the kit planSchema)", () => {
    expect(() => outputSpecFor(planSchema as never)).not.toThrow();
  });
});

describe("memory path normalization — traversal hardening", () => {
  function memoryDriver() {
    const map = new Map<string, string>();
    return {
      store: map,
      async getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
      async setItem(k: string, v: string) { map.set(k, v); },
      async removeItem(k: string) { map.delete(k); },
      async getKeys(base?: string) {
        const keys = [...map.keys()];
        return base ? keys.filter((k) => k.startsWith(base)) : keys;
      },
    };
  }

  it("drops `.`/`..` segments so a model path can't traverse out of the memory root", async () => {
    const driver = memoryDriver();
    const mem = unstorageMemoryStore(driver);
    await mem.write("../../etc/passwd", "nope");
    // The traversal segments are stripped: the note lands under the root as `etc:passwd`.
    const onlyKey = [...driver.store.keys()][0]!;
    expect(onlyKey).not.toContain("..");
    expect(onlyKey.startsWith(".ever:memory:")).toBe(true);
    expect(onlyKey.endsWith("etc:passwd")).toBe(true);
  });
});
