/**
 * @ever-zero/provider-ai-openrouter · test/error-mapping.test.ts — the ERROR + degradation branches of the
 * OPT-IN OpenRouter provider, driven by an INJECTED gateway/model that THROWS (no network, no real LLM):
 *
 *   - the ONLINE path where the routed `generateText` REJECTS → the shared `AiSdkAgent` walks the
 *     failover chain, exhausts it, and surfaces a fatal `gateway-exhausted` AgentError; the span
 *     `recordError`s the typed code (the error mapping, NOT a swallowed/fabricated success);
 *   - the same for `stream()` (the rejection invalidates the stream — no fake `final`);
 *   - the config parser's false ternary arms (a non-string `provider` / `secretRef` → the OpenRouter
 *     defaults, lines 64-66) — a malformed `agent:` block degrades to safe defaults, never crashes.
 *
 * (The `readAmbientEnv` `process`-undefined try/catch is NOT exercised here: an INJECTED `readEnv` is
 * called directly — its throw propagates by design — and the only guarded path is a missing global
 * `process`, which no injected fake can simulate. It is reported as credential-gated, not faked.)
 *
 * The vendor `ai` module is mocked so `generateText` can be scripted to reject; the OpenRouter plugin
 * imports no SDK (Principle 8). Creds-free + offline.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const generateText = vi.fn();
const streamText = vi.fn();
const createGateway = vi.fn();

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
    isStepCount: (n: number) => ({ __stop: n }),
    generateText: (opts: unknown) => generateText(opts),
    streamText: (opts: unknown) => streamText(opts),
  };
});

const { z } = await import("zod");
const mod = await import("../src/index.js");
const {
  PROVIDER_ID,
  OPENROUTER_BASE_URL,
  OPENROUTER_SECRET_REF,
  agentProvider,
  parseOpenRouterAgentConfig,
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
    errors: [] as { code: string; message: string }[],
    ended: false,
    setAttributes(a: Record<string, unknown>) {
      Object.assign(span.attrs, a);
    },
    addEvent() {},
    recordError(code: string, message: string) {
      span.errors.push({ code, message });
    },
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

describe("OpenRouter — error mapping when the routed model THROWS (online path)", () => {
  it("generate() surfaces a fatal gateway-exhausted AgentError + records it on the span", async () => {
    // The routed OpenRouter call rejects (a 5xx / network failure on the live host). The shared
    // AiSdkAgent's withFailover exhausts the chain and raises a typed `gateway-exhausted`.
    generateText.mockRejectedValue(new Error("HTTP 502 from openrouter.ai"));
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const impl = agentProvider.impl as (ctx: unknown) => {
      generate: (p: unknown, o?: unknown) => Promise<unknown>;
    };
    const agent = impl({
      secret: fakeSecret(OPENROUTER_SECRET_REF, "sk-or-live"),
      startSpan: (_n: "agent.generate") => {
        const s = recordingSpan();
        sink.span = s;
        return s as never;
      },
    });

    const err = await agent.generate("render the home page", opts()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe("gateway-exhausted");
    // The span recorded the typed error code (the mapping ran; nothing was swallowed) + closed.
    expect(sink.span!.errors.some((e) => e.code === "gateway-exhausted")).toBe(true);
    expect(sink.span!.ended).toBe(true);
    // It really attempted the live call (online path, not the offline degradation).
    expect(generateText).toHaveBeenCalled();
  });

  it("stream() rejects (no fabricated final) when the routed stream throws", async () => {
    streamText.mockRejectedValue(new Error("connection reset"));
    const impl = agentProvider.impl as (ctx: unknown) => {
      stream: (p: unknown, o?: unknown) => AsyncIterable<unknown>;
    };
    const agent = impl({ secret: fakeSecret(OPENROUTER_SECRET_REF, "sk-or-live") });

    const drain = async () => {
      const out: unknown[] = [];
      for await (const d of agent.stream("render", opts())) out.push(d);
      return out;
    };
    const err = await drain().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe("gateway-exhausted");
    expect(streamText).toHaveBeenCalled();
  });
});

describe("OpenRouter — config parser degrades a malformed agent: block to safe defaults (lines 64-66)", () => {
  it("a NON-string provider field falls back to the OpenRouter provider id", () => {
    const cfg = parseOpenRouterAgentConfig({ provider: 123, model: { vendor: "x", name: "y" } });
    expect(cfg.provider).toBe(PROVIDER_ID);
  });

  it("a NON-string secretRef field falls back to OPENROUTER_API_KEY", () => {
    const cfg = parseOpenRouterAgentConfig({ secretRef: { not: "a string" } });
    expect(cfg.secretRef).toBe(OPENROUTER_SECRET_REF);
  });

  it("a non-string openrouter.baseURL falls back to the canonical OpenRouter base URL", () => {
    const cfg = parseOpenRouterAgentConfig({ openrouter: { baseURL: 42 } });
    expect(cfg.baseURL).toBe(OPENROUTER_BASE_URL);
  });

  it("a blank openrouter.baseURL is treated as ABSENT (falls back, never an empty host)", () => {
    const cfg = parseOpenRouterAgentConfig({ openrouter: { baseURL: "   " } });
    expect(cfg.baseURL).toBe(OPENROUTER_BASE_URL);
  });
});
