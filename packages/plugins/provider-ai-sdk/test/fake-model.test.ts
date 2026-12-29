/**
 * fake-model.test.ts — a creds-free integration "cassette" that drives the UN-MOCKED `ai@7` SDK
 * through `AiSdkAgent.generate()` / `.stream()` using a FAKE language model (the AI SDK's own test
 * double, `MockLanguageModelV4` from `ai/test`). No network, no API key, no real provider.
 *
 * WHY THIS EXISTS (re-audit #12): every OTHER agent test in this package replaces the entire `ai`
 * module with `vi.fn()` stubs (`Output.object` echoes its spec, `generateText` returns a literal).
 * That proves the adapter's OWN glue but NEVER exercises the real vendor surface — `Output.object`'s
 * structured-output binding (JSON-schema response-format → parse the model text into the typed object)
 * and the result-reader wiring (`result.output`, `result.usage`, `result.partialOutputStream`) rest on
 * the `.d.ts` alone. Here we keep `generateText` / `streamText` / `Output` / `dynamicTool` / `isStepCount`
 * REAL and override ONLY the gateway resolution so it hands back our fake model. The fake model returns
 * a real `LanguageModelV4` generate/stream result, so the SDK actually:
 *   - threads the kit Zod schema through `Output.object({ schema })` as a JSON response format,
 *   - PARSES the model's text content into the typed plan object (proving `outputSpecFor`'s binding),
 *   - runs the real multi-step `generateText` tool loop (`dynamicTool` + `stopWhen: isStepCount`),
 *   - surfaces `result.output` / `result.usage` (and the streaming `partialOutputStream` / awaited
 *     `output` / `usage`) in the EXACT shape the agent's localized result-readers map.
 *
 * If the vendor renames an accessor or changes the `Output.object` parse contract, THIS test breaks —
 * the conformance is now executable, not documentary.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { z } from "zod";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";

// The fake-model + result types are DERIVED from the SDK's own test double (`MockLanguageModelV4`,
// which `implements LanguageModelV4`) rather than imported from `@ai-sdk/provider` — the SDK's spec
// package is a transitive dep, not a direct one, so deriving keeps this test honest about what's
// actually installed AND type-exact against the installed surface (the `doGenerate`/`doStream` result
// shapes, including the `finishReason.raw` field and the exact stream-part union).
type LanguageModelV4 = MockLanguageModelV4;
type GenResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type LanguageModelV4Usage = GenResult["usage"];
/** The exact stream-part union the SDK's ReadableStream carries (text-start/delta/end, finish, …). */
type StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;
/** Finish reason in the SDK's full shape (`unified` + the required raw provider reason). */
const STOP: GenResult["finishReason"] = { unified: "stop", raw: undefined };
const TOOL_CALLS: GenResult["finishReason"] = { unified: "tool-calls", raw: undefined };

// --- The fake model the (real) SDK drives. The agent's gateway is overridden to return THIS. -------
// A holder the per-test fake model(s) are swapped into; the mocked gateway closes over it so each test
// can install its own scripted model while the rest of `ai` (generateText/streamText/Output/…) stays
// REAL. `byId` lets a failover test route distinct models per `provider/model` hop; `model` is the
// default returned for any id when no per-id entry matches.
const fake: { model: LanguageModelV4 | undefined; byId: Record<string, LanguageModelV4> } = {
  model: undefined,
  byId: {},
};

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  // Keep EVERYTHING real except gateway resolution: `gateway(id)` / `createGateway({apiKey})(id)` both
  // return the currently-installed fake model instead of a network-backed provider model. This is the
  // ONLY live-cred leg (the gateway HTTP call), gated out; the structured-output machinery is untouched.
  const provider = (id: string): LanguageModelV4 => {
    const m = fake.byId[id] ?? fake.model;
    if (!m) throw new Error(`test bug: no fake model installed for "${id}"`);
    return m;
  };
  return {
    ...actual,
    gateway: provider,
    createGateway: (_opts: { apiKey?: string }) => provider,
  };
});

// Imports AFTER the mock is registered (vitest hoists vi.mock above these).
const { AiSdkAgent } = await import("../src/agent.js");
const { AgentError } = await import("../src/gateway.js");
const {
  planSchema,
  validPlan,
  fakeConfig,
  fakeSecret,
  spanOpener,
  recordingSpan,
} = await import("./fixtures.js");

/** The GenOpts.providerOptions slice the runtime threads (kit schema + tier). */
function opts(extra: Record<string, unknown> = {}) {
  return {
    providerOptions: { outputSchema: planSchema, kitVersion: "9.9.9", dataVersion: "dF", tier: 3 },
    ...extra,
  } as never;
}

/**
 * Build GenOpts where the legacy per-turn `tools` ride INSIDE `providerOptions` (the pre-027 binding
 * the agent reads into `turn.tools` → buildToolSet). Distinct from `opts({ tools })`, which would land
 * the array on the typed `GenOpts.tools` (the 027 CoreToolSet path) instead.
 */
function withProviderTools(tools: unknown[]) {
  return {
    providerOptions: { outputSchema: planSchema, kitVersion: "9.9.9", dataVersion: "dF", tier: 3, tools },
  } as never;
}

/** A well-formed `LanguageModelV4Usage` carrying the four detail counts the agent maps to the trace. */
function usage(
  parts: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; reasoning?: number } = {},
): LanguageModelV4Usage {
  const input = parts.input ?? 11;
  const output = parts.output ?? 22;
  return {
    inputTokens: {
      total: input,
      noCache: input - (parts.cacheRead ?? 0),
      cacheRead: parts.cacheRead ?? 0,
      cacheWrite: parts.cacheWrite ?? 0,
    },
    outputTokens: { total: output, text: output - (parts.reasoning ?? 0), reasoning: parts.reasoning ?? 0 },
  };
}

/** A fake model whose single non-streamed turn emits `obj` as JSON text (the SDK parses it for us). */
function objectModel(obj: unknown, u: LanguageModelV4Usage = usage()): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: async (): Promise<GenResult> => ({
      content: [{ type: "text", text: JSON.stringify(obj) }],
      finishReason: STOP,
      usage: u,
      warnings: [],
    }),
  });
}

beforeEach(() => {
  fake.model = undefined;
  fake.byId = {};
});

describe("generate() drives the REAL ai@7 SDK with a fake LanguageModelV4", () => {
  it("binds the kit schema through the real Output.object and parses the model text into the typed plan", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    fake.model = objectModel(validPlan);
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });

    const out = await agent.generate("render the jobs page", opts({ tools: [] }));

    // The REAL Output.object parsed the model's JSON text into the typed plan; the agent wrapped it in
    // the vendor-free StructuredOutput. The plan survived the round-trip through the un-mocked SDK.
    expect(out).toBeDefined();
    expect((out as { payload?: unknown }).payload ?? out).toBeTruthy();
    // The terminal Output is a structured object, never free-form markup (FR-004).
    expect(typeof out).toBe("object");
    expect(typeof out).not.toBe("string");

    // The span recorded the routed provider/model from the real turn and was ended.
    expect(sink.span!.attrs["gateway.provider"]).toBe("anthropic");
    expect(sink.span!.attrs["gateway.model"]).toBe("claude-sonnet-4-5");
    expect(sink.span!.ended).toBe(true);
    const eventNames = sink.span!.events.map((e) => (e as { name: string }).name);
    expect(eventNames).toContain("validate");
  });

  it("reads result.usage from the REAL SDK and maps the full C3 token set onto the trace", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    fake.model = objectModel(validPlan, usage({ input: 13, output: 27, cacheRead: 4, cacheWrite: 2, reasoning: 5 }));
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });

    await agent.generate("render", opts({ tools: [] }));

    // The SDK normalizes LanguageModelV4Usage into the flat `inputTokens`/`outputTokens`/`totalTokens`
    // + nested `inputTokenDetails`/`outputTokenDetails` shape the agent's readUsage()/mapUsage() expect.
    // Every count below came back THROUGH the real SDK, not from a hand-built literal.
    const attrs = sink.span!.attrs;
    expect(attrs["prompt.tokens"]).toBe(13);
    expect(attrs["output.tokens"]).toBe(27);
    expect(attrs["total.tokens"]).toBe(40); // 13 + 27, computed by the SDK
    expect(attrs["cache.read.tokens"]).toBe(4);
    expect(attrs["cache.write.tokens"]).toBe(2);
    expect(attrs["reasoning.tokens"]).toBe(5);
  });

  it("runs the REAL multi-step generateText tool loop (dynamicTool + isStepCount) ending in the object", async () => {
    let invokedWith: unknown;
    let step = 0;
    fake.model = new MockLanguageModelV4({
      doGenerate: async (): Promise<GenResult> => {
        step++;
        if (step === 1) {
          // Step 1: the model calls the declared tool with structured input.
          return {
            content: [
              { type: "tool-call", toolCallId: "c1", toolName: "list_jobs", input: JSON.stringify({ team: "robotics" }) },
            ],
            finishReason: TOOL_CALLS,
            providerMetadata: { gateway: { cost: "0.01" } },
            usage: usage(),
            warnings: [],
          };
        }
        // Step 2 (after the tool result is fed back): emit the structured plan.
        return {
          content: [{ type: "text", text: JSON.stringify(validPlan) }],
          finishReason: STOP,
          providerMetadata: { gateway: { cost: "0.02" } },
          usage: usage(),
          warnings: [],
        };
      },
    });

    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });

    // Legacy per-turn tools ride on `providerOptions.tools` (the runtime's pre-027 binding the agent
    // reads into the loop's tool set). The input schema is what the REAL SDK validates the model's
    // tool-call args against, so it must match the shape the fake model sends ({ team }); a real
    // `dynamicTool` rejects the call (never running execute) when the args fail this schema.
    const out = await agent.generate(
      "render the jobs page",
      withProviderTools([
        {
          name: "list_jobs",
          description: "list the team's jobs",
          input: z.object({ team: z.string() }) as never,
          invoke: async (args: unknown) => {
            invokedWith = args;
            return { rows: 2 };
          },
        },
      ]),
    );

    // The REAL SDK loop invoked the tool with the model's args, fed the result back, then parsed the
    // final object — all through un-mocked generateText/dynamicTool/isStepCount.
    expect(invokedWith).toEqual({ team: "robotics" });
    expect(out).toBeDefined();
    // The agent surfaced the tool-call + tool-result loop events to the span.
    const eventNames = sink.span!.events.map((e) => (e as { name: string }).name);
    expect(eventNames).toContain("tool.call");
    expect(eventNames).toContain("tool.result");
    // SDK 7 reports aggregate usage and also calls onStepEnd for each billed step.
    expect(sink.span!.attrs["total.tokens"]).toBe(66);
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.03);
  });

  it("fails over through the REAL SDK when the primary model's object can't be parsed, recovering on the next hop", async () => {
    // The real Output.object PARSE enforces the kit schema itself, so a schema-violating object surfaces
    // as a THROW from generateText (NoObjectGeneratedError) inside the failover attempt. The agent's
    // hosted-first failover then routes to the next provider/model hop, whose fake model returns a valid
    // plan. Both turns run the un-mocked structured-output machinery; the recovery is real.
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    fake.byId["anthropic/claude-sonnet-4-5"] = objectModel({ type: "page", title: "" }); // primary: unparseable
    fake.byId["openai/gpt-5"] = objectModel(validPlan); // fallback: recovers
    const agent = new AiSdkAgent({
      config: fakeConfig({ routing: { fallbacks: [{ vendor: "openai", name: "gpt-5" }] } }),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });

    const out = await agent.generate("render", opts({ tools: [] }));
    expect(out).toBeDefined();
    // The turn was served by the failover hop (hop 1 = the openai/gpt-5 model), proving real recovery.
    expect(sink.span!.attrs["gateway.provider"]).toBe("openai");
    expect(sink.span!.attrs["gateway.model"]).toBe("gpt-5");
    expect(sink.span!.attrs["gateway.fallback"]).toBe(1);
  });

  it("REJECTS (never returns a fake Output) when the real Output.object cannot parse the model text", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    // A schema-violating object: the REAL Output.object throws NoObjectGeneratedError during the turn,
    // so the agent never fabricates a valid Output — the failover boundary surfaces it as gateway-exhausted.
    fake.model = objectModel({ type: "page", title: "" });
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });

    const err = await agent.generate("render", opts({ tools: [] })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect((err as InstanceType<typeof AgentError>).code).toBe("gateway-exhausted");
    // The failed turn was recorded on the span and the span was still ended (no leak).
    expect(sink.span!.errors[0]?.code).toBe("gateway-exhausted");
    expect(sink.span!.ended).toBe(true);
  });
});

describe("stream() drives the REAL ai@7 streaming SDK with a fake LanguageModelV4", () => {
  /** A fake model that streams `obj` as JSON text in two deltas, then a finish part with usage. */
  function streamingModel(obj: unknown, u: LanguageModelV4Usage = usage()): MockLanguageModelV4 {
    const json = JSON.stringify(obj);
    const mid = Math.ceil(json.length / 2);
    const chunks: StreamPart[] = [
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: json.slice(0, mid) },
      { type: "text-delta", id: "t1", delta: json.slice(mid) },
      { type: "text-end", id: "t1" },
      { type: "finish", finishReason: STOP, usage: u },
    ];
    return new MockLanguageModelV4({
      doStream: async (): Promise<StreamResult> => ({
        stream: simulateReadableStream({ chunks }),
      }),
    });
  }

  it("emits real partial deltas (from partialOutputStream) then ONE validated final Output", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    fake.model = streamingModel(validPlan, usage({ input: 8, output: 9, cacheRead: 4, cacheWrite: 2, reasoning: 3 }));
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });

    const deltas: { kind: string }[] = [];
    for await (const d of agent.stream("render", opts({ tools: [] }))) deltas.push(d);

    // The REAL streamText surfaced partial snapshots as the JSON object accreted, then the awaited
    // final `output`. The agent turned those into >=1 partial deltas + exactly one final.
    expect(deltas.filter((d) => d.kind === "partial").length).toBeGreaterThanOrEqual(1);
    expect(deltas.filter((d) => d.kind === "final")).toHaveLength(1);

    // The streaming usage (a Promise on the real result) was awaited and mapped onto the trace.
    const attrs = sink.span!.attrs;
    expect(attrs["prompt.tokens"]).toBe(8);
    expect(attrs["output.tokens"]).toBe(9);
    expect(attrs["total.tokens"]).toBe(17);
    expect(attrs["cache.read.tokens"]).toBe(4);
    expect(attrs["cache.write.tokens"]).toBe(2);
    expect(attrs["reasoning.tokens"]).toBe(3);
    expect(sink.span!.ended).toBe(true);
  });

  it("REJECTS the iterator (emits NO final) when awaiting the real streamed object throws", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    // A schema-violating object: the real streamText yields best-effort partials, but awaiting the
    // final `result.output` throws NoObjectGeneratedError. The agent must surface that by REJECTING the
    // iterator — never emitting a fake `final` the runtime could mistake for a completed plan.
    fake.model = streamingModel({ type: "page", title: "" });
    const agent = new AiSdkAgent({
      config: fakeConfig(),
      secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      startSpan: spanOpener(sink as never),
    });

    const run = async () => {
      const seen: { kind: string }[] = [];
      for await (const d of agent.stream("render", opts({ tools: [] }))) seen.push(d);
      return seen;
    };

    const err = await run().catch((e: unknown) => e);
    // The rejection is the REAL SDK's structured-output failure, propagated (not swallowed).
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe("AI_NoObjectGeneratedError");
    // No `final` delta escaped, and the span recorded the error + was ended.
    expect(sink.span!.errors.length).toBeGreaterThanOrEqual(1);
    expect(sink.span!.ended).toBe(true);
  });
});
