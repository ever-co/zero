/**
 * @ever-zero/provider-ai-local — the OSS-default, creds-free local inference provider.
 *
 * Tests require no credentials or external network. Loopback fixtures check HTTP requests,
 * the local config defaults, the mode selection (local-when-configured else creds-free offline), the
 * zero-cost span guarantee, and that the provider renders a schema-valid Output with NO credentials.
 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AgentProviderRef, resetDefaultAgentSpanOpener } from "@ever-zero/provider-ai-sdk";
import type { SpanSink, AgentGenerateContext } from "@ever-zero/provider-ai-sdk";
import plugin, {
  PLUGIN_NAME,
  PROVIDER_ID,
  DEFAULT_LOCAL_BASE_URL,
  LOCAL_BASE_URL_ENV,
  agentProvider,
  localDepsFromContext,
  resolveLocalMode,
  parseLocalAgentConfig,
  localServerConfigured,
  localGatewayFactory,
  zeroCostSink,
} from "../src/index.js";
import { zeroCostStartSpan } from "../src/zero-cost-span.js";
import type { LocalAgentBootContext } from "../src/index.js";

/** A minimal kit Output schema (the validated terminal plan the Agent must produce). */
const planSchema = z.object({
  type: z.literal("page"),
  title: z.string().min(1),
}) as unknown as never;

/** A recording span sink so tests can assert what the provider reported (esp. cost.usd). */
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

describe("operator selection of separate tool steps", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([undefined, "auto", "separate"])("reads %s only from the host", (value) => {
    vi.stubEnv("EVER_LOCAL_AI_TOOL_MODE", value);
    const deps = localDepsFromContext({ agent: { local: { enabled: true, toolMode: "separate" } } });
    expect(deps.separateToolSelection).toBe(value === "separate" ? true : undefined);
  });
});

describe("plugin shape", () => {
  it("provides the AgentProviderRef token (one winner per environment, §32)", () => {
    expect(plugin.name).toBe(PLUGIN_NAME);
    expect(plugin.provides).toHaveLength(1);
    expect(plugin.provides?.[0]?.ref).toBe(AgentProviderRef);
    expect(agentProvider.ref).toBe(AgentProviderRef);
    expect(agentProvider.lifetime).toBe("singleton");
    expect(typeof agentProvider.impl).toBe("function");
  });

  it("declares no required secret — selectable as the DEFAULT with NO credentials", () => {
    // The factory is constructible with an EMPTY context (no secret, no agent block).
    const impl = agentProvider.impl as (ctx: unknown) => unknown;
    const agent = impl({});
    expect(agent).toBeDefined();
    expect(typeof (agent as { generate?: unknown }).generate).toBe("function");
    expect(typeof (agent as { stream?: unknown }).stream).toBe("function");
  });
});

describe("local config defaults (OSS-only-defaults)", () => {
  it("defaults provider id + local base URL with no ever.yml wiring", () => {
    const cfg = parseLocalAgentConfig(undefined);
    expect(cfg.provider).toBe(PROVIDER_ID);
    expect(cfg.baseURL).toBe(DEFAULT_LOCAL_BASE_URL);
    expect(cfg.model.vendor).toBe("ollama");
  });

  it("honors an explicit local.baseURL field over the default", () => {
    const cfg = parseLocalAgentConfig({
      provider: PROVIDER_ID,
      model: { vendor: "ollama", name: "qwen2.5" },
      secretRef: "LOCAL_AI_API_KEY",
      local: { baseURL: "http://127.0.0.1:1234/v1" },
    });
    expect(cfg.baseURL).toBe("http://127.0.0.1:1234/v1");
    expect(cfg.model.name).toBe("qwen2.5");
  });

  it("degrades to the default base URL when `process` is absent (browser/edge envRead guard)", () => {
    // The `typeof process !== "undefined"` false arm: a browser/edge runtime with no `process` global.
    // Delete the global to exercise the no-process branch, then restore it.
    const g = globalThis as unknown as { process?: unknown };
    const saved = g.process;
    try {
      delete g.process;
      const cfg = parseLocalAgentConfig({ provider: PROVIDER_ID, model: { vendor: "ollama", name: "llama3.1" }, secretRef: "LOCAL_AI_API_KEY" });
      expect(cfg.baseURL).toBe(DEFAULT_LOCAL_BASE_URL);
      expect(localServerConfigured(undefined)).toBe(false);
    } finally {
      g.process = saved;
    }
  });

  it("degrades to the default base URL when env access throws (browser/edge-safe envRead catch)", () => {
    // envRead wraps process.env access in try/catch so a sandbox that throws on env access (or a
    // poisoned getter) cannot break config parsing. Simulate a throwing `process.env` getter.
    const desc = Object.getOwnPropertyDescriptor(process, "env");
    try {
      Object.defineProperty(process, "env", {
        configurable: true,
        get() {
          throw new Error("env access denied");
        },
      });
      // No field + throwing env → falls back to the default (the catch returns undefined).
      const cfg = parseLocalAgentConfig({ provider: PROVIDER_ID, model: { vendor: "ollama", name: "llama3.1" }, secretRef: "LOCAL_AI_API_KEY" });
      expect(cfg.baseURL).toBe(DEFAULT_LOCAL_BASE_URL);
      // localServerConfigured also routes through envRead's catch → not configured.
      expect(localServerConfigured(undefined)).toBe(false);
    } finally {
      if (desc) Object.defineProperty(process, "env", desc);
    }
  });

  it("reads EVER_LOCAL_AI_BASE_URL when no field is set", () => {
    const prev = process.env[LOCAL_BASE_URL_ENV];
    process.env[LOCAL_BASE_URL_ENV] = "http://localhost:9999/v1";
    try {
      const cfg = parseLocalAgentConfig(undefined);
      expect(cfg.baseURL).toBe("http://localhost:9999/v1");
      expect(localServerConfigured(undefined)).toBe(true);
    } finally {
      if (prev === undefined) delete process.env[LOCAL_BASE_URL_ENV];
      else process.env[LOCAL_BASE_URL_ENV] = prev;
    }
  });
});

describe("mode selection (local-when-configured, else creds-free offline)", () => {
  it("defaults to AUTO (creds-free offline) when nothing is configured", () => {
    expect(resolveLocalMode({})).toBe("auto");
  });

  it("selects ONLINE when a local base URL field is set", () => {
    const ctx: LocalAgentBootContext = { agent: { local: { baseURL: "http://127.0.0.1:11434/v1" } } };
    expect(resolveLocalMode(ctx)).toBe("online");
  });

  it("selects ONLINE when local.enabled is true", () => {
    expect(resolveLocalMode({ agent: { local: { enabled: true } } })).toBe("online");
  });

  it("an explicit mode override always wins", () => {
    expect(resolveLocalMode({ mode: "offline", agent: { local: { enabled: true } } })).toBe("offline");
  });
});

describe("deps wiring", () => {
  it("wires the local gateway factory + the zero-cost span + the resolved mode", () => {
    const deps = localDepsFromContext({ agent: { local: { baseURL: "http://127.0.0.1:11434/v1" } } });
    expect(deps.mode).toBe("online");
    expect(typeof deps.gatewayFactory).toBe("function");
    // The gateway factory routes through the configured local base URL (resolveCustomGateway).
    const gw = deps.gatewayFactory!(deps.config, undefined);
    expect(Array.isArray(gw.chain)).toBe(true);
    expect(typeof gw.model).toBe("function");
  });

  it("localGatewayFactory builds a ResolvedGateway with the model chain", () => {
    const cfg = parseLocalAgentConfig(undefined);
    const gw = localGatewayFactory(DEFAULT_LOCAL_BASE_URL)(cfg, undefined);
    expect(gw.chain).toEqual(["ollama/llama3.1"]);
  });

  it("localGatewayFactory forwards an apiKey when the local server gates with a token", () => {
    // The apiKey-present branch: an operator named a token for a key-gated local server. The factory
    // threads it through resolveCustomGateway; a real, callable LanguageModel is still constructed
    // (creds-free + network-free — the client is side-effect-free until a live request).
    const cfg = parseLocalAgentConfig(undefined);
    const gw = localGatewayFactory(DEFAULT_LOCAL_BASE_URL)(cfg, "sk-local-token");
    expect(gw.chain).toEqual(["ollama/llama3.1"]);
    const model = gw.model("ollama/llama3.1");
    expect(model).toBeDefined();
    expect(typeof model).toBe("object");
  });

  it("forwards the boot gate + offline overrides into the runner deps", () => {
    // The gate/offline conditional-spread branches: a host that wires a §58 policy gate and offline
    // overrides must see them land on the MaybeOfflineDeps verbatim.
    const gate = { async check() { return { allow: true } as never; } } as unknown as NonNullable<
      LocalAgentBootContext["gate"]
    >;
    const offline = { seed: 7 } as unknown as NonNullable<LocalAgentBootContext["offline"]>;
    const deps = localDepsFromContext({ gate, offline });
    expect(deps.gate).toBe(gate);
    expect(deps.offline).toBe(offline);
  });

  it("omits gate/offline/startSpan from deps when the host wires none", () => {
    const deps = localDepsFromContext({});
    expect("gate" in deps).toBe(false);
    expect("offline" in deps).toBe(false);
    expect("startSpan" in deps).toBe(false);
  });

  it("localGatewayFactory builds an OpenAI-compatible LanguageModel at the LOCAL base URL (bug fix)", () => {
    // SAME BUG CLASS AS BUG 1 (the OpenRouter fix): a local server — Ollama (`/v1`), llama.cpp, LM
    // Studio, vLLM — serves a PLAIN OpenAI `/chat/completions` host, NOT the Vercel AI-Gateway protocol.
    // The factory MUST select the OpenAI-compatible client pointed at the local base URL; before the fix
    // it defaulted to the AI-Gateway path and a real local call would fail `gateway-exhausted`. We assert
    // construction here (no live Ollama required); the fine-grained `createOpenAICompatible`-was-selected
    // proof lives in @ever-zero/provider-ai-sdk's gateway-protocols suite (where the SDK mock resolves).
    const cfg = parseLocalAgentConfig({
      provider: PROVIDER_ID,
      model: { vendor: "ollama", name: "llama3.1" },
      secretRef: "LOCAL_AI_API_KEY",
      local: { baseURL: DEFAULT_LOCAL_BASE_URL },
    });
    const gw = localGatewayFactory(cfg.baseURL)(cfg, undefined);
    // A real, callable LanguageModel is constructed for the routed slug (the OpenAI-compatible client is
    // side-effect-free until a live request — so this is creds-free and network-free).
    const model = gw.model("ollama/llama3.1");
    expect(model).toBeDefined();
    expect(typeof model).toBe("object");
    expect(gw.chain).toEqual(["ollama/llama3.1"]);
  });
});

describe("model IDs sent to a local server", () => {
  function gateway(local: Record<string, unknown>) {
    const deps = localDepsFromContext({
      agent: {
        model: { vendor: "local", name: "model.one" },
        routing: { fallbacks: [{ vendor: "other", name: "group/model.two:4b" }] },
        local: { baseURL: "http://127.0.0.1:8080/v1", ...local },
      },
    });
    return deps.gatewayFactory!(deps.config, undefined);
  }

  it("uses the configured names for primary and fallback requests while keeping the route IDs", () => {
    const gw = gateway({ modelIdFormat: "name" });
    expect(gw.chain).toEqual(["local/model.one", "other/group/model.two:4b"]);
    expect(gw.model(gw.chain[0]!)).toMatchObject({ modelId: "model.one" });
    expect(gw.model(gw.chain[1]!)).toMatchObject({ modelId: "group/model.two:4b" });
    expect(gw.model("step/override")).toMatchObject({ modelId: "step/override" });
  });

  it("keeps qualified IDs by default and when explicitly requested", () => {
    for (const local of [{}, { modelIdFormat: "vendor/name" }]) {
      const gw = gateway(local);
      for (const id of gw.chain) expect(gw.model(id)).toMatchObject({ modelId: id });
    }
  });

  it("sends the advertised ID over HTTP and keeps the vendor in the trace", async () => {
    const calls: unknown[] = [];
    const server = createServer(async (req, res) => {
      req.setEncoding("utf8");
      let raw = "";
      for await (const chunk of req) raw += chunk;
      calls.push({ path: req.url, model: JSON.parse(raw).model });
      const content = JSON.stringify({ type: "page", title: "Garden walks" });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: "local", model: "model.one", object: "chat.completion", created: 1,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      }));
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    try {
      const { port } = server.address() as AddressInfo;
      const span = recordingSpan();
      const create = agentProvider.impl as (ctx: LocalAgentBootContext) => {
        generate(prompt: string, options: unknown): Promise<unknown>;
      };
      const agent = create({
        agent: {
          model: { vendor: "local", name: "model.one" },
          local: { baseURL: `http://127.0.0.1:${port}/v1`, modelIdFormat: "name" },
        },
        startSpan: () => span as unknown as SpanSink,
      });
      await agent.generate("Render Garden walks", { providerOptions: { outputSchema: planSchema } });
      expect(calls).toEqual([{ path: "/v1/chat/completions", model: "model.one" }]);
      expect(span.attrs).toMatchObject({ "gateway.provider": "local", "gateway.model": "model.one", "cost.usd": 0 });
    } finally {
      await new Promise<void>((closed) => server.close(() => closed()));
    }
  });

  it("rejects unknown formats without echoing the supplied value", () => {
    for (const modelIdFormat of ["bare", "", false, null]) {
      expect(() => gateway({ modelIdFormat })).toThrow(
        /^agent\.local\.modelIdFormat must be "vendor\/name" or "name"\.$/,
      );
    }
  });

  it("does not enable local inference just by selecting an ID format", () => {
    vi.stubEnv(LOCAL_BASE_URL_ENV, "");
    try {
      expect(localServerConfigured({ local: { modelIdFormat: "name" } })).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("zero-cost guarantee (local = free, never marked up — D6)", () => {
  it("forces cost.usd to 0 while forwarding every other attribute", () => {
    const inner = recordingSpan();
    const wrapped = zeroCostSink(inner as unknown as SpanSink);
    wrapped.setAttributes({ "cost.usd": 1.23, "gateway.provider": "ollama", "prompt.tokens": 5 });
    expect(inner.attrs["cost.usd"]).toBe(0);
    expect(inner.attrs["gateway.provider"]).toBe("ollama");
    expect(inner.attrs["prompt.tokens"]).toBe(5);
  });

  it("forwards setAttributes that omit cost.usd unchanged (no pinning)", () => {
    const inner = recordingSpan();
    const wrapped = zeroCostSink(inner as unknown as SpanSink);
    wrapped.setAttributes({ "gateway.provider": "ollama", "prompt.tokens": 9 });
    expect(inner.attrs["gateway.provider"]).toBe("ollama");
    expect(inner.attrs["prompt.tokens"]).toBe(9);
    expect("cost.usd" in inner.attrs).toBe(false);
  });

  it("forwards addEvent / recordError / end straight through to the inner sink", () => {
    const calls: string[] = [];
    const inner: SpanSink = {
      setAttributes() {},
      addEvent(e) {
        calls.push(`event:${(e as { name: string }).name}`);
      },
      recordError(code, message) {
        calls.push(`error:${code}:${message}`);
      },
      end() {
        calls.push("end");
      },
    };
    const wrapped = zeroCostSink(inner);
    wrapped.addEvent({ name: "generation.complete" } as never);
    wrapped.recordError("gateway-exhausted", "no local server");
    wrapped.end();
    expect(calls).toEqual([
      "event:generation.complete",
      "error:gateway-exhausted:no local server",
      "end",
    ]);
  });
});

describe("creds-free offline render (the OSS default with NO local server)", () => {
  it("generate() returns a schema-valid Output and the span records cost.usd = 0", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const startSpan = (_n: "agent.generate", ctx: AgentGenerateContext): SpanSink => {
      const s = recordingSpan();
      sink.span = s;
      return s as unknown as SpanSink;
    };
    const impl = agentProvider.impl as (ctx: LocalAgentBootContext) => {
      generate: (p: unknown, o?: unknown) => Promise<unknown>;
    };
    // No secret, no local server, no agent block → the creds-free deterministic offline path.
    const agent = impl({ startSpan });
    const out = await agent.generate("render the home page", {
      providerOptions: { outputSchema: planSchema, kitVersion: "1.0.0", tier: 2 },
    });
    expect(out).toBeDefined();
    expect(typeof out).toBe("object");
    // The offline path records cost.usd = 0 (no model called); the zero-cost wrapper keeps it 0.
    expect(sink.span!.attrs["cost.usd"]).toBe(0);
    expect(sink.span!.ended).toBe(true);
  });
});

describe("with no host opener, the environment's OTLP collector — still zero-cost", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetDefaultAgentSpanOpener();
  });

  it("zeroCostStartSpan() wraps the default opener: the exported span says cost.usd 0", async () => {
    const bodies: string[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString("utf8")));
      req.on("end", () => {
        bodies.push(body);
        res.end("{}");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    try {
      vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", `http://127.0.0.1:${port}/v1/traces`);
      for (const k of ["OTEL_EXPORTER_OTLP_TRACES_PROTOCOL", "OTEL_TRACES_EXPORTER", "OTEL_SDK_DISABLED"]) vi.stubEnv(k, "");
      resetDefaultAgentSpanOpener();
      const open = zeroCostStartSpan();
      expect(open).toBeDefined();
      const span = open!("agent.generate", { "ever.data_version": "d", "ever.kit_version": "1", "ever.tier": 3 });
      span.setAttributes({ "cost.usd": 0.42 });
      span.end();
      await vi.waitFor(() => expect(bodies).toHaveLength(1), { timeout: 3_000, interval: 20 });
      const sent = JSON.parse(bodies[0]!).resourceSpans[0].scopeSpans[0].spans[0];
      expect(sent.attributes).toContainEqual({ key: "cost.usd", value: { intValue: "0" } });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("without the variable it stays undefined (the Agent's no-op sink)", () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "");
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "");
    resetDefaultAgentSpanOpener();
    expect(zeroCostStartSpan()).toBeUndefined();
  });
});
