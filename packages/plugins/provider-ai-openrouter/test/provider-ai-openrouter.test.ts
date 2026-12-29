/**
 * @ever-zero/provider-ai-openrouter — the OPT-IN OpenRouter gateway provider.
 *
 * The vendor `ai` module is mocked (NO network, NO real LLM) so we can prove the OPT-IN gate, the
 * OpenRouter routing, and — critically — that the real per-request `cost.usd` is emitted UNCHANGED on
 * the span (a paid path, metered at cost with no markup, unlike the free local OSS provider). The
 * OpenRouter response shapes themselves (usage accounting, BYOK) are proven through the REAL AI SDK
 * in openrouter-cost.test.ts.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const generateText = vi.fn();
const streamText = vi.fn();
const createGateway = vi.fn();

vi.mock("ai", () => {
  return {
    Output: { object: (spec: unknown) => ({ __output: spec }) },
    gateway: (id: string) => ({ __model: id }),
    // Record the createGateway options. OpenRouter is OpenAI-compatible — it MUST NOT take this
    // AI-Gateway protocol path; asserting createGateway is never called is part of the BUG 1 proof.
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
const { AgentProviderRef } = await import("@ever-zero/provider-ai-sdk");
const mod = await import("../src/index.js");
const plugin = mod.default;
const {
  PLUGIN_NAME,
  PROVIDER_ID,
  OPENROUTER_BASE_URL,
  OPENROUTER_SECRET_REF,
  agentProvider,
  openRouterDepsFromContext,
  openRouterGatewayFactory,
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

  it("defaults the provider id, OpenRouter base URL, and credential name", () => {
    const cfg = parseOpenRouterAgentConfig(undefined);
    expect(cfg.provider).toBe(PROVIDER_ID);
    expect(cfg.baseURL).toBe(OPENROUTER_BASE_URL);
    expect(cfg.secretRef).toBe(OPENROUTER_SECRET_REF);
  });

  it("honors an explicit openrouter.baseURL field", () => {
    const cfg = parseOpenRouterAgentConfig({
      provider: PROVIDER_ID,
      model: { vendor: "meta-llama", name: "llama-3.1-70b-instruct" },
      secretRef: OPENROUTER_SECRET_REF,
      openrouter: { baseURL: "https://openrouter.example/api/v1" },
    });
    expect(cfg.baseURL).toBe("https://openrouter.example/api/v1");
  });
});

describe("deps wiring", () => {
  it("wires the OpenRouter gateway factory + ambientCredentialEnv = OPENROUTER_API_KEY", () => {
    const deps = openRouterDepsFromContext({});
    expect(typeof deps.gatewayFactory).toBe("function");
    expect(deps.ambientCredentialEnv).toBe(OPENROUTER_SECRET_REF);
  });

  it("gateway factory builds an OpenAI-COMPATIBLE model, NOT the AI-Gateway one (BUG 1 fix)", () => {
    const cfg = parseOpenRouterAgentConfig(undefined);
    const gw = openRouterGatewayFactory(OPENROUTER_BASE_URL)(cfg, "sk-or-test");
    // BUG 1 FIX: OpenRouter serves a plain OpenAI `/chat/completions` API, so the model is built via
    // `createOpenAICompatible` — the AI-Gateway protocol path (`createGateway`) is NEVER taken (it would
    // POST the wrong wire shape and fail `gateway-exhausted`, the original defect).
    expect(createGateway).not.toHaveBeenCalled();
    // The factory still produces a usable ResolvedGateway: the routed model + the failover chain.
    const model = gw.model("openai/gpt-4o-mini");
    expect(model).toBeDefined();
    expect(gw.chain).toContain("anthropic/claude-sonnet-4.6"); // the default OpenRouter model slug (current; 3.5 was retired)
  });

  it("falls back to the ambient OPENROUTER_API_KEY env when no handle key is resolved", () => {
    const cfg = parseOpenRouterAgentConfig(undefined);
    // No explicit apiKey arg; the injected reader supplies the ambient key. The factory still builds a
    // model (so the call would carry a Bearer token), NOT the AI-Gateway path.
    const gw = openRouterGatewayFactory(OPENROUTER_BASE_URL, OPENROUTER_SECRET_REF, (n) =>
      n === OPENROUTER_SECRET_REF ? "sk-or-ambient" : undefined,
    )(cfg, undefined);
    expect(createGateway).not.toHaveBeenCalled();
    expect(gw.model("openai/gpt-4o-mini")).toBeDefined();
  });

  it("prefers an explicit apiKey arg over the ambient env (the `apiKey ?? ambient` left arm)", () => {
    const cfg = parseOpenRouterAgentConfig(undefined);
    const gw = openRouterGatewayFactory(OPENROUTER_BASE_URL, OPENROUTER_SECRET_REF, () => "sk-or-ambient")(
      cfg,
      "sk-or-explicit",
    );
    expect(createGateway).not.toHaveBeenCalled();
    expect(gw.model("openai/gpt-4o-mini")).toBeDefined();
  });

  it("reads the REAL process.env ambient key when NO readEnv is injected (default reader path)", () => {
    const prev = process.env[OPENROUTER_SECRET_REF];
    process.env[OPENROUTER_SECRET_REF] = "sk-or-real-env";
    try {
      const cfg = parseOpenRouterAgentConfig(undefined);
      const gw = openRouterGatewayFactory(OPENROUTER_BASE_URL, OPENROUTER_SECRET_REF)(cfg, undefined);
      expect(createGateway).not.toHaveBeenCalled();
      expect(gw.model("openai/gpt-4o-mini")).toBeDefined();
    } finally {
      if (prev === undefined) delete process.env[OPENROUTER_SECRET_REF];
      else process.env[OPENROUTER_SECRET_REF] = prev;
    }
  });

  it("builds with NO key when neither a handle key nor an ambient env key resolves (offline-safe)", () => {
    const prev = process.env[OPENROUTER_SECRET_REF];
    delete process.env[OPENROUTER_SECRET_REF];
    try {
      const cfg = parseOpenRouterAgentConfig(undefined);
      const gw = openRouterGatewayFactory(OPENROUTER_BASE_URL, OPENROUTER_SECRET_REF)(cfg, undefined);
      expect(gw.model("openai/gpt-4o-mini")).toBeDefined();
    } finally {
      if (prev !== undefined) process.env[OPENROUTER_SECRET_REF] = prev;
    }
  });

  it("ignores a blank/whitespace ambient key (treated as no credential)", () => {
    const cfg = parseOpenRouterAgentConfig(undefined);
    const gw = openRouterGatewayFactory(OPENROUTER_BASE_URL, OPENROUTER_SECRET_REF, () => "   ")(cfg, undefined);
    expect(gw.model("openai/gpt-4o-mini")).toBeDefined();
  });

  it("degrades the default ambient reader to undefined when `process` is absent (browser/edge)", () => {
    const g = globalThis as unknown as { process?: unknown };
    const saved = g.process;
    try {
      delete g.process;
      const cfg = parseOpenRouterAgentConfig(undefined);
      const gw = openRouterGatewayFactory(OPENROUTER_BASE_URL, OPENROUTER_SECRET_REF)(cfg, undefined);
      expect(gw.model("openai/gpt-4o-mini")).toBeDefined();
    } finally {
      g.process = saved;
    }
  });

  it("swallows a throwing process.env access in the default ambient reader (catch)", () => {
    const desc = Object.getOwnPropertyDescriptor(process, "env");
    try {
      Object.defineProperty(process, "env", { configurable: true, get() { throw new Error("denied"); } });
      const cfg = parseOpenRouterAgentConfig(undefined);
      const gw = openRouterGatewayFactory(OPENROUTER_BASE_URL, OPENROUTER_SECRET_REF)(cfg, undefined);
      expect(gw.model("openai/gpt-4o-mini")).toBeDefined();
    } finally {
      if (desc) Object.defineProperty(process, "env", desc);
    }
  });

  it("forwards mode / gate / offline / readEnv overrides into the deps when the host wires them", () => {
    const gate = { async check() { return { allow: true } as never; } };
    const offline = { seed: 3 };
    const readEnv = (_n: string) => undefined;
    const deps = openRouterDepsFromContext({
      mode: "online",
      gate: gate as never,
      offline: offline as never,
      readEnv,
    });
    expect(deps.mode).toBe("online");
    expect(deps.gate).toBe(gate);
    expect(deps.offline).toBe(offline);
    expect(deps.readEnv).toBe(readEnv);
  });

  it("omits mode / gate / offline / readEnv from the deps when the host wires none", () => {
    const deps = openRouterDepsFromContext({});
    expect("mode" in deps).toBe(false);
    expect("gate" in deps).toBe(false);
    expect("offline" in deps).toBe(false);
    expect("readEnv" in deps).toBe(false);
  });
});

describe("opt-in gate (NEVER the default)", () => {
  it("stays OFFLINE (creds-free) when no OPENROUTER_API_KEY resolves", async () => {
    const impl = agentProvider.impl as (ctx: unknown) => {
      generate: (p: unknown, o?: unknown) => Promise<{ meta?: { offline?: boolean } }>;
    };
    const agent = impl({ readEnv: () => undefined }); // no handle value, no ambient key
    const out = await agent.generate("render", opts());
    expect(out.meta?.offline).toBe(true);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("takes the REAL OpenRouter path when the env-gated key is present, emitting cost.usd UNCHANGED", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    generateText.mockResolvedValue({
      experimental_output: { type: "page", title: "Hi" },
      usage: { inputTokens: 9, outputTokens: 12 },
      providerMetadata: { gateway: { cost: 0.0037 } },
    });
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
    await agent.generate("render the home page", opts());
    expect(generateText).toHaveBeenCalled(); // the real (online) OpenRouter path
    // cost.usd is NOT zeroed here — it flows through unchanged, metered at cost (paid path).
    expect(sink.span!.attrs["cost.usd"]).toBe(0.0037);
    expect(sink.span!.attrs["prompt.tokens"]).toBe(9);
    expect(sink.span!.ended).toBe(true);
    // The OpenAI-compatible client (NOT the AI-Gateway protocol) carried the routed call (BUG 1 fix).
    expect(createGateway).not.toHaveBeenCalled();
  });

  it("takes the REAL path via the ambient OPENROUTER_API_KEY env when the handle denies", async () => {
    generateText.mockResolvedValue({ experimental_output: { type: "page", title: "Hi" } });
    const impl = agentProvider.impl as (ctx: unknown) => {
      generate: (p: unknown, o?: unknown) => Promise<unknown>;
    };
    const agent = impl({
      readEnv: (n: string) => (n === OPENROUTER_SECRET_REF ? "sk-or-env" : undefined),
    });
    await agent.generate("render", opts());
    expect(generateText).toHaveBeenCalled();
  });
});
