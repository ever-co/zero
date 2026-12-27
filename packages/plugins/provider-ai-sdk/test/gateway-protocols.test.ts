/**
 * gateway.ts protocol selection — the additive seam sibling AI-provider plugins reuse to route the
 * SAME AiSdkAgent through the CORRECT vendor client (Constitution Principle 8: the single vendor edge
 * lives in THIS package). OpenRouter (BUG 1) was fixed by adding the `"openai-compatible"` branch;
 * this suite pins the protocol → client mapping for the SAME class of fix applied to two more siblings:
 *
 *   - `provider-ai-local`  → `protocol: "openai-compatible"` → `createOpenAICompatible` (Ollama / vLLM /
 *      LM Studio serve a plain OpenAI `/chat/completions` host, NOT the Vercel AI-Gateway protocol);
 *   - `provider-ai-anthropic` → `protocol: "anthropic"` → `createAnthropic` (Anthropic speaks its OWN
 *      `/v1/messages` wire format — neither AI-Gateway NOR OpenAI-compatible at its native base URL).
 *
 * The bug both fixes share: WITHOUT the explicit protocol, `resolveCustomGateway` defaults to the
 * AI-Gateway path (`createGateway`), which POSTs the wrong wire shape at the vendor base URL, so every
 * real `generate()` fails `gateway-exhausted`. We mock all three vendor clients (NO network) and assert
 * EXACTLY ONE is selected per protocol, with the resolved key + baseURL, and that the routed slug is
 * forwarded correctly (Anthropic's leading `anthropic/` prefix is stripped to the bare model id).
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const createGateway = vi.fn();
const createOpenAICompatible = vi.fn();
const createAnthropic = vi.fn();
/** Model ids each mocked client was asked to build (proves the routed slug handling). */
const gatewayIds: string[] = [];
const openAICompatIds: string[] = [];
const anthropicIds: string[] = [];

vi.mock("ai", () => ({
  // The ambient default provider (used when no apiKey/baseURL is given).
  gateway: (id: string) => ({ __ambient: id }),
  createGateway: (opts: { apiKey?: string; baseURL?: string }) => {
    createGateway(opts);
    return (id: string) => {
      gatewayIds.push(id);
      return { __gatewayModel: id };
    };
  },
}));

vi.mock("@ai-sdk/openai-compatible", () => ({
  createOpenAICompatible: (opts: { apiKey?: string; baseURL?: string; name?: string }) => {
    createOpenAICompatible(opts);
    return (id: string) => {
      openAICompatIds.push(id);
      return { __openAICompatModel: id };
    };
  },
}));

vi.mock("@ai-sdk/anthropic", () => ({
  createAnthropic: (opts: { apiKey?: string; baseURL?: string }) => {
    createAnthropic(opts);
    return (id: string) => {
      anthropicIds.push(id);
      return { __anthropicModel: id };
    };
  },
}));

const { resolveCustomGateway, resolveOpenAICompatibleGateway, resolveAnthropicGateway } = await import(
  "../src/gateway.js"
);
const { fakeConfig } = await import("./fixtures.js");

beforeEach(() => {
  createGateway.mockReset();
  createOpenAICompatible.mockReset();
  createAnthropic.mockReset();
  gatewayIds.length = 0;
  openAICompatIds.length = 0;
  anthropicIds.length = 0;
});

const ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";
const LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";

describe("protocol selection (one correct client per sibling provider)", () => {
  it("default (no protocol) routes through the AI-Gateway client — UNCHANGED for every existing caller", () => {
    const cfg = fakeConfig();
    const gw = resolveCustomGateway(cfg, { apiKey: "key", baseURL: "https://gw.example/v1" });
    gw.model("anthropic/claude-sonnet-4-5");
    expect(createGateway).toHaveBeenCalledWith({ apiKey: "key", baseURL: "https://gw.example/v1" });
    expect(createOpenAICompatible).not.toHaveBeenCalled();
    expect(createAnthropic).not.toHaveBeenCalled();
    expect(gatewayIds).toEqual(["anthropic/claude-sonnet-4-5"]); // slug forwarded verbatim to the gateway
  });

  it("protocol:'openai-compatible' (local/OpenRouter) builds the OpenAI-compatible client at the host", () => {
    const cfg = fakeConfig({ provider: "provider-ai-local", model: { vendor: "ollama", name: "llama3.1" } });
    const gw = resolveCustomGateway(cfg, {
      baseURL: LOCAL_BASE_URL,
      protocol: "openai-compatible",
      name: "local",
    });
    gw.model("ollama/llama3.1");
    // The local-server fix: the OpenAI-compatible client is selected, NOT the AI-Gateway protocol.
    expect(createOpenAICompatible).toHaveBeenCalledTimes(1);
    expect(createOpenAICompatible).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: LOCAL_BASE_URL, name: "local" }),
    );
    expect(createGateway).not.toHaveBeenCalled();
    expect(createAnthropic).not.toHaveBeenCalled();
    // The model slug is forwarded verbatim as the request `model` field (OpenAI-compatible contract).
    expect(openAICompatIds).toEqual(["ollama/llama3.1"]);
  });

  it("protocol:'anthropic' builds the REAL Anthropic client and strips the anthropic/ vendor prefix", () => {
    const cfg = fakeConfig({
      provider: "provider-ai-anthropic",
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "ANTHROPIC_API_KEY",
    });
    const gw = resolveAnthropicGateway(cfg, { apiKey: "sk-ant-test", baseURL: ANTHROPIC_BASE_URL });
    const model = gw.model("anthropic/claude-sonnet-4-5");
    // The Anthropic fix: the REAL Anthropic client (its own /v1/messages wire format) is selected with
    // the resolved key + base URL — NOT the AI-Gateway protocol, NOT the OpenAI-compatible client.
    expect(createAnthropic).toHaveBeenCalledWith({ apiKey: "sk-ant-test", baseURL: ANTHROPIC_BASE_URL });
    expect(createGateway).not.toHaveBeenCalled();
    expect(createOpenAICompatible).not.toHaveBeenCalled();
    expect(model).toBeDefined();
    // Anthropic's API expects the BARE model id (no `provider/` prefix), so the slug is stripped...
    expect(anthropicIds).toEqual(["claude-sonnet-4-5"]);
    // ...while the canonical `provider/model` slug is preserved on the failover chain (for the trace).
    expect(gw.chain).toEqual(["anthropic/claude-sonnet-4-5"]);
  });

  it("protocol:'anthropic' routes via resolveCustomGateway too (the dispatch the sibling plugin uses)", () => {
    const cfg = fakeConfig({ secretRef: "ANTHROPIC_API_KEY" });
    const gw = resolveCustomGateway(cfg, {
      apiKey: "sk-ant-test",
      baseURL: ANTHROPIC_BASE_URL,
      protocol: "anthropic",
      name: "anthropic",
    });
    gw.model("anthropic/claude-haiku-4-5");
    expect(createAnthropic).toHaveBeenCalledWith({ apiKey: "sk-ant-test", baseURL: ANTHROPIC_BASE_URL });
    expect(createGateway).not.toHaveBeenCalled();
    expect(anthropicIds).toEqual(["claude-haiku-4-5"]);
  });

  it("anthropic prefix-strip leaves a bare or foreign model id untouched", () => {
    const cfg = fakeConfig({ secretRef: "ANTHROPIC_API_KEY" });
    const gw = resolveAnthropicGateway(cfg, { apiKey: "sk-ant-test", baseURL: ANTHROPIC_BASE_URL });
    gw.model("claude-opus-4-1"); // already bare → untouched
    gw.model("anthropic/claude-3-5-haiku"); // prefixed → stripped
    gw.model("openai/gpt-4o"); // foreign vendor (e.g. a failover) → untouched, never an anthropic/ strip
    expect(anthropicIds).toEqual(["claude-opus-4-1", "claude-3-5-haiku", "openai/gpt-4o"]);
  });

  it("resolveOpenAICompatibleGateway with no baseURL degrades to the AI-Gateway path (no host-less 404)", () => {
    const gw = resolveOpenAICompatibleGateway(fakeConfig(), { protocol: "openai-compatible" });
    gw.model("anthropic/claude-sonnet-4-5");
    // No base URL to point at → it must NOT construct a host-less OpenAI-compatible client; it falls
    // back to the AI-Gateway path (preserving the ambient-default / OIDC behavior).
    expect(createOpenAICompatible).not.toHaveBeenCalled();
  });

  it("extraBody rides every OpenAI-compatible request body (OpenRouter's usage accounting); absent, the body is untouched", () => {
    resolveOpenAICompatibleGateway(fakeConfig(), { protocol: "openai-compatible", baseURL: LOCAL_BASE_URL });
    expect(createOpenAICompatible.mock.calls[0]![0]).not.toHaveProperty("transformRequestBody");

    resolveOpenAICompatibleGateway(fakeConfig(), {
      protocol: "openai-compatible",
      baseURL: "https://openrouter.ai/api/v1",
      extraBody: { usage: { include: true } },
    });
    const { transformRequestBody } = createOpenAICompatible.mock.calls[1]![0] as {
      transformRequestBody: (body: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(transformRequestBody({ model: "openai/gpt-4o-mini", stream: true })).toEqual({
      model: "openai/gpt-4o-mini",
      stream: true,
      usage: { include: true },
    });
  });
});
