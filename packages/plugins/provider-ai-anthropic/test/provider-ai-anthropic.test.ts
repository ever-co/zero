/**
 * @ever-zero/provider-ai-anthropic — the OPT-IN direct-vendor (gateway-bypass) provider.
 *
 * The vendor `ai` module + the real Anthropic client (`@ai-sdk/anthropic`) are mocked (NO network, NO
 * real LLM) so we can prove the OPT-IN gate, the direct-vendor routing through the REAL Anthropic
 * client (Anthropic's own `/v1/messages` wire format — NOT the AI-Gateway protocol, NOT
 * OpenAI-compatible), and that whatever `cost.usd` the agent reads is emitted UNCHANGED on the span (a
 * paid path, metered at cost with no markup).
 *
 * BUG (same class as OpenRouter BUG 1): this plugin previously routed through
 * `createGateway` (the Vercel AI-Gateway protocol) pointed at `https://api.anthropic.com/v1`. Anthropic
 * does NOT speak the AI-Gateway protocol there, so every real `generate()` would fail
 * `gateway-exhausted`. The fix routes through `createAnthropic` (`@ai-sdk/anthropic`), Anthropic's
 * actual protocol — so `createGateway` must NEVER be called, and `createAnthropic` must be called with
 * the resolved key + Anthropic base URL. The routed slug's `anthropic/` prefix is stripped to the bare
 * model id Anthropic expects.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const generateText = vi.fn();
const streamText = vi.fn();
const createGateway = vi.fn();

// NOTE: the REAL Anthropic client (`@ai-sdk/anthropic`) is NOT mocked here — it is a dependency of
// `@ever-zero/provider-ai-sdk` (where the single vendor edge lives, Principle 8) and is therefore NOT in
// THIS package's resolution closure, so `vi.mock("@ai-sdk/anthropic")` would not apply. Construction of
// the real client is side-effect-free (no network until a real generate), and `generateText` is mocked,
// so no live call ever happens. This suite proves the plugin does NOT take the AI-Gateway protocol path
// (`createGateway` must never be called) and still builds a usable model; the fine-grained assertion that
// `createAnthropic` is selected with the right key/baseURL + the `anthropic/` prefix is stripped lives in
// `@ever-zero/provider-ai-sdk`'s gateway test, where the `@ai-sdk/anthropic` mock resolves.
vi.mock("ai", () => {
  return {
    Output: { object: (spec: unknown) => ({ __output: spec }) },
    gateway: (id: string) => ({ __model: id }),
    createGateway: (opts: { apiKey?: string; baseURL?: string }) => {
      createGateway(opts);
      return (id: string) => ({ __model: id });
    },
    dynamicTool: (cfg: unknown) => ({ __tool: cfg }),
    jsonSchema: (schema: unknown) => ({ jsonSchema: schema }),
    stepCountIs: (n: number) => ({ __stop: n }),
    generateText: (opts: unknown) => generateText(opts),
    streamText: (opts: unknown) => streamText(opts),
  };
});

const { z } = await import("zod");
const { AgentProviderRef } = await import("@ever-zero/provider-ai-sdk");
const mod = await import("../src/index.js");
const plugin = mod.default;
const {
  PLUGIN_NAME,
  PROVIDER_ID,
  ANTHROPIC_BASE_URL,
  ANTHROPIC_SECRET_REF,
  agentProvider,
  anthropicDepsFromContext,
  anthropicGatewayFactory,
  parseAnthropicAgentConfig,
} = mod;

const planSchema = z.object({
  type: z.literal("page"),
  title: z.string().min(1),
}) as unknown as never;

function opts(extra: Record<string, unknown> = {}) {
  return {
    providerOptions: { outputSchema: planSchema, kitVersion: "1.0.0", tier: 2, ...extra },
  } as never;
}

function recordingSpan() {
  const span = {
    attrs: {} as Record<string, unknown>,
    ended: false,
    setAttributes(a: Record<string, unknown>) {
      Object.assign(span.attrs, a);
    },
    addEvent() {},
    recordError() {},
    end() {
      span.ended = true;
    },
  };
  return span;
}

function fakeSecret(name: string, value?: string) {
  return { name, async resolve() { return value; } };
}

beforeEach(() => {
  generateText.mockReset();
  streamText.mockReset();
  createGateway.mockReset();
});

describe("plugin shape", () => {
  it("provides the AgentProviderRef token (one winner per environment, §32)", () => {
    expect(plugin.name).toBe(PLUGIN_NAME);
    expect(plugin.provides?.[0]?.ref).toBe(AgentProviderRef);
    expect(agentProvider.lifetime).toBe("singleton");
  });

  it("defaults the provider id, vendor base URL, and credential name", () => {
    const cfg = parseAnthropicAgentConfig(undefined);
    expect(cfg.provider).toBe(PROVIDER_ID);
    expect(cfg.baseURL).toBe(ANTHROPIC_BASE_URL);
    expect(cfg.secretRef).toBe(ANTHROPIC_SECRET_REF);
  });

  it("honors an explicit direct.baseURL field (e.g. a vendor-compatible proxy)", () => {
    const cfg = parseAnthropicAgentConfig({
      provider: PROVIDER_ID,
      model: { vendor: "anthropic", name: "claude-opus-4-1" },
      secretRef: ANTHROPIC_SECRET_REF,
      direct: { baseURL: "https://proxy.example/anthropic/v1" },
    });
    expect(cfg.baseURL).toBe("https://proxy.example/anthropic/v1");
  });
});

describe("deps wiring", () => {
  it("wires the direct-vendor gateway factory + ambientCredentialEnv = ANTHROPIC_API_KEY", () => {
    const deps = anthropicDepsFromContext({});
    expect(typeof deps.gatewayFactory).toBe("function");
    expect(deps.ambientCredentialEnv).toBe(ANTHROPIC_SECRET_REF);
  });

  it("gateway factory builds via the REAL Anthropic client, NOT the AI-Gateway protocol (bug fix)", () => {
    const cfg = parseAnthropicAgentConfig(undefined);
    const gw = anthropicGatewayFactory(ANTHROPIC_BASE_URL)(cfg, "sk-ant-test");
    // FIX: Anthropic speaks its OWN `/v1/messages` wire format, so the model is built via
    // `createAnthropic` (`protocol: "anthropic"`). The AI-Gateway protocol path (`createGateway`) is
    // NEVER taken — it would POST the wrong wire shape at api.anthropic.com and fail `gateway-exhausted`.
    expect(createGateway).not.toHaveBeenCalled();
    // The factory still produces a usable ResolvedGateway: the routed model (built by the real Anthropic
    // client, side-effect-free until a live generate) + the canonical failover chain for the trace.
    const model = gw.model("anthropic/claude-sonnet-4-5");
    expect(model).toBeDefined();
    expect(gw.chain).toContain("anthropic/claude-sonnet-4-5");
  });
});

describe("opt-in gate (NEVER the default)", () => {
  it("stays OFFLINE (creds-free) when no ANTHROPIC_API_KEY resolves", async () => {
    const impl = agentProvider.impl as (ctx: unknown) => {
      generate: (p: unknown, o?: unknown) => Promise<{ meta?: { offline?: boolean } }>;
    };
    const agent = impl({ readEnv: () => undefined });
    const out = await agent.generate("render", opts());
    expect(out.meta?.offline).toBe(true);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("takes the REAL direct-vendor path when the env-gated key is present, emitting cost.usd UNCHANGED", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    generateText.mockResolvedValue({
      experimental_output: { type: "page", title: "Hi" },
      usage: { inputTokens: 7, outputTokens: 10 },
      providerMetadata: { gateway: { cost: 0.0091 } },
    });
    const impl = agentProvider.impl as (ctx: unknown) => {
      generate: (p: unknown, o?: unknown) => Promise<unknown>;
    };
    const agent = impl({
      secret: fakeSecret(ANTHROPIC_SECRET_REF, "sk-ant-live"),
      startSpan: (_n: "agent.generate") => {
        const s = recordingSpan();
        sink.span = s;
        return s as never;
      },
    });
    await agent.generate("render the home page", opts());
    expect(generateText).toHaveBeenCalled();
    // cost.usd is NOT zeroed — it flows through unchanged, metered at cost (paid path).
    expect(sink.span!.attrs["cost.usd"]).toBe(0.0091);
    expect(sink.span!.attrs["output.tokens"]).toBe(10);
    expect(sink.span!.ended).toBe(true);
    // The REAL Anthropic client carried the call (bug fix) — the AI-Gateway protocol is NEVER taken.
    expect(createGateway).not.toHaveBeenCalled();
  });

  it("takes the REAL path via the ambient ANTHROPIC_API_KEY env when the handle denies", async () => {
    generateText.mockResolvedValue({ experimental_output: { type: "page", title: "Hi" } });
    const impl = agentProvider.impl as (ctx: unknown) => {
      generate: (p: unknown, o?: unknown) => Promise<unknown>;
    };
    const agent = impl({
      readEnv: (n: string) => (n === ANTHROPIC_SECRET_REF ? "sk-ant-env" : undefined),
    });
    await agent.generate("render", opts());
    expect(generateText).toHaveBeenCalled();
  });
});
