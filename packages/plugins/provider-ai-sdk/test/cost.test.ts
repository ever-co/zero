/**
 * cost.ts + agent.ts — the AT-COST `cost.usd` (FR-012; Ever One parity R110/R124: metered at cost,
 * no markup).
 *
 * Every provider shape the Agent runs on, read the way each provider reports a call's price:
 *   - the Vercel AI Gateway's `providerMetadata.gateway.cost` (a string on the live gateway), and its
 *     BYOK form (the gateway charges 0; the provider bills the key at `marketCost`);
 *   - OpenRouter's usage accounting in the SDK's `usage.raw` — `cost` alone, or on BYOK `cost` (the
 *     fee) plus `cost_details.upstream_inference_cost` (ever-co/one#69's rule), and the camelCase
 *     `providerMetadata.openrouter.usage` form;
 *   - Anthropic direct / local servers: no price → unknown, never invented.
 * Then through the Agent (the `ai` module mocked — no network): the span's `cost.usd` sums EVERY
 * billed call of the turn — each tool-loop step and each repair re-prompt — on generate and stream.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const generateText = vi.fn();
const streamText = vi.fn();

vi.mock("ai", () => ({
  Output: { object: (spec: unknown) => ({ __output: spec }) },
  gateway: (id: string) => ({ __model: id }),
  createGateway: (_opts: unknown) => (id: string) => ({ __model: id }),
  dynamicTool: (cfg: unknown) => ({ __tool: cfg }),
  jsonSchema: (schema: unknown) => ({ jsonSchema: schema }),
  stepCountIs: (n: number) => ({ __stop: n }),
  generateText: (opts: unknown) => generateText(opts),
  streamText: (opts: unknown) => streamText(opts),
}));

const { callCostUsd, resultCostUsd, streamResultCostUsd, sumCosts } = await import("../src/cost.js");
const { AiSdkAgent } = await import("../src/agent.js");
const { planSchema, validPlan, invalidPlan, fakeConfig, fakeSecret, spanOpener } = await import("./fixtures.js");

/** OpenRouter's response `usage` (snake_case), as the SDK keeps it on `usage.raw`. */
function openRouterUsage(over: Record<string, unknown> = {}) {
  return { raw: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13, ...over }, inputTokens: 9, outputTokens: 4 };
}

describe("callCostUsd — each provider's shape", () => {
  it("AI Gateway: providerMetadata.gateway.cost, the live string normalized to a number", () => {
    expect(callCostUsd({ providerMetadata: { gateway: { cost: "0.0000234" } } })).toBe(0.0000234);
    expect(callCostUsd({ providerMetadata: { gateway: { cost: 0.0042, marketCost: 0.0042 } } })).toBe(0.0042);
  });

  it("AI Gateway BYOK: the gateway charges 0 and the provider bills the key at marketCost", () => {
    // The routing names the credential that served the call.
    const routed = (credentialType: string, cost: string) => ({
      gateway: {
        cost,
        marketCost: "0.0012",
        routing: { attempts: [{ provider: "anthropic", credentialType, success: true }] },
      },
    });
    expect(callCostUsd({ providerMetadata: routed("byok", "0") })).toBeCloseTo(0.0012, 12);
    expect(callCostUsd({ providerMetadata: routed("system", "0.0012") })).toBe(0.0012);
    // A failed system attempt before the BYOK one that served it: the serving attempt decides.
    const failover = {
      gateway: {
        cost: "0",
        marketCost: "0.0012",
        routing: {
          attempts: [
            { provider: "bedrock", credentialType: "system", success: false },
            { provider: "anthropic", credentialType: "byok", success: true },
          ],
        },
      },
    };
    expect(callCostUsd({ providerMetadata: failover })).toBeCloseTo(0.0012, 12);
    // No routing detail: a zero charge beside a positive market cost is a BYOK call.
    expect(callCostUsd({ providerMetadata: { gateway: { cost: "0", marketCost: "0.0012" } } })).toBeCloseTo(0.0012, 12);
    // A genuinely free call stays free.
    expect(callCostUsd({ providerMetadata: { gateway: { cost: "0", marketCost: "0" } } })).toBe(0);
    // A BYOK call with a non-zero `cost` beside `marketCost` is billed once, at the larger.
    expect(
      callCostUsd({
        providerMetadata: {
          gateway: {
            cost: "0.0002",
            marketCost: "0.0012",
            routing: { attempts: [{ success: true, credentialType: "byok" }] },
          },
        },
      }),
    ).toBeCloseTo(0.0012, 12);
  });

  it("OpenRouter: usage.cost is the whole price when the call is not BYOK (upstream never added twice)", () => {
    const usage = openRouterUsage({ cost: 0.00042, is_byok: false, cost_details: { upstream_inference_cost: 0.0004 } });
    expect(callCostUsd({ providerMetadata: { openrouter: {} }, usage })).toBe(0.00042);
  });

  it("OpenRouter BYOK: the fee (often 0) plus the provider-billed upstream inference", () => {
    const byok = (cost: number) =>
      callCostUsd({
        providerMetadata: { openrouter: {} },
        usage: openRouterUsage({ cost, is_byok: true, cost_details: { upstream_inference_cost: 0.000087 } }),
      });
    expect(byok(0)).toBeCloseTo(0.000087, 12);
    expect(byok(0.000005)).toBeCloseTo(0.000092, 12);
    // BYOK with no upstream figure reported: the fee alone, nothing invented.
    expect(callCostUsd({ usage: openRouterUsage({ cost: 0.000005, is_byok: true }) })).toBe(0.000005);
  });

  it("OpenRouter via the official provider's camelCase providerMetadata.openrouter.usage", () => {
    const meta = { openrouter: { usage: { cost: 0.00001, isByok: true, costDetails: { upstreamInferenceCost: 0.0002 } } } };
    expect(callCostUsd({ providerMetadata: meta })).toBeCloseTo(0.00021, 12);
  });

  it("Anthropic direct / a local server: tokens but no price — unknown, never invented", () => {
    expect(
      callCostUsd({
        providerMetadata: { anthropic: { cacheCreationInputTokens: 0 } },
        usage: { inputTokens: 12, outputTokens: 3, raw: { input_tokens: 12, output_tokens: 3 } },
      }),
    ).toBeUndefined();
    expect(callCostUsd({ usage: openRouterUsage() })).toBeUndefined();
    expect(callCostUsd({})).toBeUndefined();
  });

  it("garbage never throws and never yields a negative or non-finite cost", () => {
    expect(callCostUsd({ providerMetadata: { gateway: { cost: "n/a" } } })).toBeUndefined();
    expect(callCostUsd({ providerMetadata: { gateway: { cost: -1 } } })).toBeUndefined();
    expect(callCostUsd({ providerMetadata: "x", usage: 7 })).toBeUndefined();
    expect(sumCosts([undefined, undefined])).toBeUndefined();
    expect(sumCosts([0.1, undefined, 0.2])).toBeCloseTo(0.3, 12);
  });
});

describe("resultCostUsd / streamResultCostUsd — every step of the call", () => {
  it("sums result.steps (each tool-loop call), not only the final step", () => {
    const result = {
      // The final step's own fields describe only the LAST call.
      providerMetadata: { gateway: { cost: "0.003" } },
      steps: [
        { providerMetadata: { gateway: { cost: "0.001" } } },
        { providerMetadata: { gateway: { cost: "0.002" } } },
        { providerMetadata: { gateway: { cost: "0.003" } } },
      ],
    };
    expect(resultCostUsd(result)).toBeCloseTo(0.006, 12);
  });

  it("falls back to the result's own fields with no steps", () => {
    expect(resultCostUsd({ providerMetadata: { gateway: { cost: 0.0042 } } })).toBe(0.0042);
    expect(resultCostUsd(undefined)).toBeUndefined();
  });

  it("awaits a stream's steps; a rejected promise reads as unknown, never a throw", async () => {
    const steps = [
      { usage: openRouterUsage({ cost: 0, is_byok: true, cost_details: { upstream_inference_cost: 0.0001 } }) },
      { usage: openRouterUsage({ cost: 0.0002 }) },
    ];
    expect(await streamResultCostUsd({ steps: Promise.resolve(steps) })).toBeCloseTo(0.0003, 12);
    expect(
      await streamResultCostUsd({
        steps: Promise.reject(new Error("aborted")),
        providerMetadata: Promise.resolve({ gateway: { cost: "0.005" } }),
      }),
    ).toBe(0.005);
  });
});

function opts(extra: Record<string, unknown> = {}) {
  return { providerOptions: { outputSchema: planSchema, kitVersion: "1", dataVersion: "d", tier: 3, tools: [], ...extra } } as never;
}

function agentWithSpan(config = fakeConfig()) {
  const sink: { span?: ReturnType<typeof import("./fixtures.js").recordingSpan> } = {};
  const agent = new AiSdkAgent({
    config,
    secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
    startSpan: spanOpener(sink as never),
  });
  return { agent, sink };
}

beforeEach(() => {
  generateText.mockReset();
  streamText.mockReset();
});

describe("the agent's cost.usd counts every billed call of the turn", () => {
  it("generate: an OpenRouter BYOK tool loop of two calls reports both, at cost", async () => {
    const { agent, sink } = agentWithSpan();
    generateText.mockResolvedValue({
      output: validPlan,
      usage: openRouterUsage({ cost: 0, is_byok: true, cost_details: { upstream_inference_cost: 0.0002 } }),
      providerMetadata: { openrouter: {} },
      steps: [
        {
          usage: openRouterUsage({ cost: 0, is_byok: true, cost_details: { upstream_inference_cost: 0.0001 } }),
          providerMetadata: { openrouter: {} },
        },
        {
          usage: openRouterUsage({ cost: 0, is_byok: true, cost_details: { upstream_inference_cost: 0.0002 } }),
          providerMetadata: { openrouter: {} },
        },
      ],
    });
    await agent.generate("render", opts());
    // Before: 0 (only providerMetadata.gateway.cost was read, and only for the last call).
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.0003, 12);
  });

  it("generate: a repair re-prompt is a billed call too", async () => {
    const { agent, sink } = agentWithSpan();
    generateText
      .mockResolvedValueOnce({ output: invalidPlan, providerMetadata: { gateway: { cost: "0.001" } } })
      .mockResolvedValueOnce({ output: validPlan, providerMetadata: { gateway: { cost: "0.0005" } } });
    await agent.generate("render", opts());
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.0015, 12);
  });

  it("generate: a provider that reports no price reads 0 (unreported), as before", async () => {
    const { agent, sink } = agentWithSpan();
    generateText.mockResolvedValue({ output: validPlan, usage: { inputTokens: 3, outputTokens: 4 } });
    await agent.generate("render", opts());
    expect(sink.span!.attrs["cost.usd"]).toBe(0);
    expect(sink.span!.attrs["prompt.tokens"]).toBe(3);
  });

  it("stream: sums the streamed steps (AI Gateway BYOK here)", async () => {
    const { agent, sink } = agentWithSpan();
    streamText.mockImplementation(() => ({
      partialOutputStream: (async function* () {
        yield { type: "page" };
      })(),
      output: Promise.resolve(validPlan),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 2 }),
      providerMetadata: Promise.resolve({ gateway: { cost: "0", marketCost: "0.004" } }),
      steps: Promise.resolve([
        { providerMetadata: { gateway: { cost: "0.001" } } },
        { providerMetadata: { gateway: { cost: "0", marketCost: "0.004" } } },
      ]),
    }));
    for await (const _ of agent.stream("render", opts())) void _;
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.005, 12);
  });
});

describe("a turn that ends in an error still reports what its billed calls cost", () => {
  const rejecting = () => fakeConfig({ repair: { maxAttempts: 1, onExhaustion: "reject" } });

  it("generate: repairs run out — the first call and the repair are both metered", async () => {
    const { agent, sink } = agentWithSpan(rejecting());
    generateText
      .mockResolvedValueOnce({ output: invalidPlan, providerMetadata: { gateway: { cost: "0.001" } } })
      .mockResolvedValueOnce({ output: invalidPlan, providerMetadata: { gateway: { cost: "0.0005" } } });
    await expect(agent.generate("render", opts())).rejects.toMatchObject({ code: "validation-exhausted" });
    // Before: no cost.usd at all, so the two calls were never metered.
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.0015, 12);
    expect(sink.span!.errors.map((e) => e.code)).toEqual(["validation-exhausted"]);
  });

  it("stream: repairs run out after the stream — the stream's steps and the repair are metered", async () => {
    const { agent, sink } = agentWithSpan(rejecting());
    streamText.mockImplementation(() => ({
      partialOutputStream: (async function* () {
        yield { type: "page" };
      })(),
      output: Promise.resolve(invalidPlan),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 2 }),
      providerMetadata: Promise.resolve({ gateway: { cost: "0.002" } }),
      steps: Promise.resolve([{ providerMetadata: { gateway: { cost: "0.002" } } }]),
    }));
    generateText.mockResolvedValueOnce({ output: invalidPlan, providerMetadata: { gateway: { cost: "0.0005" } } });
    const drain = async () => {
      for await (const _ of agent.stream("render", opts())) void _;
    };
    await expect(drain()).rejects.toMatchObject({ code: "validation-exhausted" });
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.0025, 12);
    expect(sink.span!.errors.map((e) => e.code)).toEqual(["validation-exhausted"]);
  });

  it("stream: an output that does not parse rejects after the stream — its steps are still metered", async () => {
    // ai@6: `result.output` is `steps.then(parse)`; a final text that does not parse rejects it
    // (NoObjectGeneratedError) after every step was billed. The console's turns stream.
    const { agent, sink } = agentWithSpan();
    streamText.mockImplementation(() => ({
      partialOutputStream: (async function* () {
        yield { type: "page" };
      })(),
      get output() {
        return Promise.reject(new Error("No object generated: could not parse the response."));
      },
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 2 }),
      providerMetadata: Promise.resolve({ gateway: { cost: "0.003" } }),
      steps: Promise.resolve([{ providerMetadata: { gateway: { cost: "0.003" } } }]),
    }));
    const drain = async () => {
      for await (const _ of agent.stream("render", opts())) void _;
    };
    await expect(drain()).rejects.toThrow(/No object generated/);
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.003, 12);
    expect(sink.span!.errors).toHaveLength(1);
  });

  it("generate: every hop finishes a billed step and then fails to parse — each hop is metered", async () => {
    const { agent, sink } = agentWithSpan(fakeConfig({ routing: { fallbacks: [{ vendor: "openai", name: "gpt-5" }] } }));
    generateText.mockImplementation((o: { onStepFinish?: (step: unknown) => void }) => {
      o.onStepFinish?.({ providerMetadata: { gateway: { cost: "0.002" } } });
      return Promise.reject(new Error("No object generated: could not parse the response."));
    });
    await expect(agent.generate("render", opts())).rejects.toThrow();
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.004, 12);
    expect(sink.span!.errors).toHaveLength(1);
  });

  it("stream: a consumer that stops early still leaves what the turn spent", async () => {
    const { agent, sink } = agentWithSpan();
    streamText.mockImplementation((o: { onStepFinish?: (step: unknown) => void }) => {
      o.onStepFinish?.({ providerMetadata: { gateway: { cost: "0.001" } } });
      return {
        partialOutputStream: (async function* () {
          yield { type: "page" };
          yield { type: "page", title: "more" };
        })(),
        output: Promise.resolve(validPlan),
        usage: Promise.resolve({}),
        providerMetadata: Promise.resolve({}),
        steps: Promise.resolve([]),
      };
    });
    for await (const _ of agent.stream("render", opts())) break;
    // Stopped before the final: #finish never ran.
    expect(sink.span!.attrs["gateway.provider"]).toBeUndefined();
    expect(sink.span!.ended).toBe(true);
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.001, 12);
    expect(sink.span!.errors).toHaveLength(0);
  });

  it("generate: a repair whose output does not parse is metered too", async () => {
    const { agent, sink } = agentWithSpan(rejecting());
    generateText
      .mockResolvedValueOnce({ output: invalidPlan, providerMetadata: { gateway: { cost: "0.001" } } })
      .mockImplementationOnce((o: { onStepFinish?: (step: unknown) => void }) => {
        o.onStepFinish?.({ providerMetadata: { gateway: { cost: "0.0005" } } });
        return Promise.reject(new Error("No object generated: could not parse the response."));
      });
    await expect(agent.generate("render", opts())).rejects.toThrow();
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.0015, 12);
  });

  it("success after a failed hop counts the failed hop's billed steps too", async () => {
    const { agent, sink } = agentWithSpan(fakeConfig({ routing: { fallbacks: [{ vendor: "openai", name: "gpt-5" }] } }));
    generateText
      .mockImplementationOnce((o: { onStepFinish?: (step: unknown) => void }) => {
        o.onStepFinish?.({ providerMetadata: { gateway: { cost: "0.002" } } });
        return Promise.reject(new Error("No object generated: could not parse the response."));
      })
      .mockImplementationOnce((o: { onStepFinish?: (step: unknown) => void }) => {
        o.onStepFinish?.({ providerMetadata: { gateway: { cost: "0.001" } } });
        return Promise.resolve({ output: validPlan, providerMetadata: { gateway: { cost: "0.001" } } });
      });
    await agent.generate("render", opts());
    expect(generateText).toHaveBeenCalledTimes(2);
    // Before, the turn read only the winner's 0.001.
    expect(sink.span!.attrs["cost.usd"]).toBeCloseTo(0.003, 12);
  });

  it("a call that fails before returning reports no price (nothing is invented)", async () => {
    const { agent, sink } = agentWithSpan();
    generateText.mockRejectedValue(new Error("upstream 500"));
    await expect(agent.generate("render", opts())).rejects.toThrow();
    expect(sink.span!.attrs["cost.usd"]).toBeUndefined();
  });
});
