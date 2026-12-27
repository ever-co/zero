/**
 * @ever-zero/provider-ai-anthropic · test/error-mapping.test.ts — the ERROR + degradation branches of the
 * OPT-IN direct-vendor (gateway-bypass) provider, driven by an INJECTED model that THROWS (no network,
 * no real LLM):
 *
 *   - the ONLINE path where the routed `generateText` REJECTS → the shared `AiSdkAgent` exhausts the
 *     failover chain and surfaces a fatal `gateway-exhausted` AgentError; the span `recordError`s the
 *     typed code (the error mapping ran; nothing was swallowed or fabricated);
 *   - `stream()` rejects (no fake `final`) when the routed stream throws;
 *   - the config parser's false ternary arms (a non-string `provider` / `secretRef` → the direct-vendor
 *     defaults, lines 69-70) — a malformed `agent:` block degrades to safe defaults, never crashes;
 *   - `anthropicDepsFromContext`'s optional-spread arms (mode / gate / offline absent vs present) —
 *     the deps object carries only the keys actually supplied (index lines 121-124).
 *
 * The vendor `ai` module is mocked so `generateText` can be scripted to reject; the real
 * `@ai-sdk/anthropic` client is NOT in THIS package's closure (it lives in @ever-zero/provider-ai-sdk;
 * Principle 8) and is side-effect-free at construction, so no live call ever happens. Creds-free.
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
    stepCountIs: (n: number) => ({ __stop: n }),
    generateText: (opts: unknown) => generateText(opts),
    streamText: (opts: unknown) => streamText(opts),
  };
});

const { z } = await import("zod");
const mod = await import("../src/index.js");
const {
  PROVIDER_ID,
  ANTHROPIC_BASE_URL,
  ANTHROPIC_SECRET_REF,
  agentProvider,
  anthropicDepsFromContext,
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

describe("Anthropic — error mapping when the routed model THROWS (online path)", () => {
  it("generate() surfaces a fatal gateway-exhausted AgentError + records it on the span", async () => {
    generateText.mockRejectedValue(new Error("HTTP 529 overloaded from api.anthropic.com"));
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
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

    const err = await agent.generate("render the home page", opts()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe("gateway-exhausted");
    expect(sink.span!.errors.some((e) => e.code === "gateway-exhausted")).toBe(true);
    expect(sink.span!.ended).toBe(true);
    expect(generateText).toHaveBeenCalled();
    // The direct-vendor path NEVER takes the AI-Gateway protocol (BUG-class proof).
    expect(createGateway).not.toHaveBeenCalled();
  });

  it("stream() rejects (no fabricated final) when the routed stream throws", async () => {
    streamText.mockRejectedValue(new Error("socket hang up"));
    const impl = agentProvider.impl as (ctx: unknown) => {
      stream: (p: unknown, o?: unknown) => AsyncIterable<unknown>;
    };
    const agent = impl({ secret: fakeSecret(ANTHROPIC_SECRET_REF, "sk-ant-live") });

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

describe("Anthropic — config parser degrades a malformed agent: block to safe defaults (lines 69-70)", () => {
  it("a NON-string provider field falls back to the direct-vendor provider id", () => {
    const cfg = parseAnthropicAgentConfig({ provider: 7, model: { vendor: "x", name: "y" } });
    expect(cfg.provider).toBe(PROVIDER_ID);
  });

  it("a NON-string secretRef field falls back to ANTHROPIC_API_KEY", () => {
    const cfg = parseAnthropicAgentConfig({ secretRef: ["not", "a", "string"] });
    expect(cfg.secretRef).toBe(ANTHROPIC_SECRET_REF);
  });

  it("a non-string / blank direct.baseURL falls back to the canonical Anthropic base URL", () => {
    expect(parseAnthropicAgentConfig({ direct: { baseURL: 0 } }).baseURL).toBe(ANTHROPIC_BASE_URL);
    expect(parseAnthropicAgentConfig({ direct: { baseURL: "  " } }).baseURL).toBe(ANTHROPIC_BASE_URL);
  });
});

describe("Anthropic — anthropicDepsFromContext optional-spread arms (index lines 121-124)", () => {
  it("omits mode/gate/offline/startSpan/readEnv when the context does not supply them", () => {
    const deps = anthropicDepsFromContext({});
    // The required wiring is always present.
    expect(typeof deps.gatewayFactory).toBe("function");
    expect(deps.ambientCredentialEnv).toBe(ANTHROPIC_SECRET_REF);
    // The optional keys are ABSENT (the false arm of each conditional spread).
    expect("mode" in deps).toBe(false);
    expect("gate" in deps).toBe(false);
    expect("offline" in deps).toBe(false);
    expect("startSpan" in deps).toBe(false);
    expect("readEnv" in deps).toBe(false);
  });

  it("carries mode/gate/offline/startSpan/readEnv when the context supplies them (the true arms)", () => {
    const gate = { check: () => Promise.resolve({ allow: true }) } as never;
    const offline = {} as never;
    const startSpan = (() => recordingSpan() as never) as never;
    const readEnv = (() => undefined) as never;
    const deps = anthropicDepsFromContext({ mode: "online", gate, offline, startSpan, readEnv });
    expect(deps.mode).toBe("online");
    expect(deps.gate).toBe(gate);
    expect(deps.offline).toBe(offline);
    expect(deps.startSpan).toBe(startSpan);
    expect(deps.readEnv).toBe(readEnv);
  });

  it("uses the denying secret default when the kernel granted no handle (offline-safe)", async () => {
    const deps = anthropicDepsFromContext({});
    // The denying default resolves to undefined → the opt-in gate stays offline (no live call).
    await expect(deps.secret.resolve()).resolves.toBeUndefined();
  });
});
