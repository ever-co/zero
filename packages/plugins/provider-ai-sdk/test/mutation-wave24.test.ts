/**
 * Mutation-killing tests for the gateway credential-SCOPING decision (gateway.ts).
 *
 * Both blocks were driven by SURVIVING mutants the existing `gateway.test.ts` / `gateway-protocols.test.ts`
 * suites failed to catch (they assert the ambient-default path + the protocol dispatch, but never that a
 * RESOLVED credential is bound to a SCOPED client rather than leaking to the ambient default):
 *
 *  - SURVIVOR (resolveGateway · `apiKey ? createGateway({ apiKey }) : defaultGateway`): the apiKey arm
 *    was untested — a resolved key must build a SCOPED `createGateway({ apiKey })` so the credential
 *    stays under the plugin's least-privilege grant, never the ambient `AI_GATEWAY_API_KEY` default.
 *  - SURVIVOR (resolveCustomGateway · `apiKey !== undefined || baseURL !== undefined`): the `||`
 *    (scope when EITHER is set) was flippable to `&&`. With `&&`, an apiKey-ONLY call would fall through
 *    to the ambient default — leaking the credential. These pin the apiKey-only and baseURL-only arms.
 *
 * The vendor `ai` SDK is mocked (NO network), exactly like the sibling protocol-selection suite, so we
 * can assert which client constructor was invoked and with which options.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const createGateway = vi.fn();
const ambientCalls: string[] = [];
const scopedCalls: string[] = [];

vi.mock("ai", () => ({
  // The ambient default provider — used when NO apiKey/baseURL is resolved.
  gateway: (id: string) => {
    ambientCalls.push(id);
    return { __ambient: id };
  },
  createGateway: (opts: { apiKey?: string; baseURL?: string }) => {
    createGateway(opts);
    return (id: string) => {
      scopedCalls.push(id);
      return { __scoped: id };
    };
  },
}));
// resolveCustomGateway's non-ai-gateway branches import these — keep them inert (never reached here).
vi.mock("@ai-sdk/openai-compatible", () => ({ createOpenAICompatible: vi.fn(() => () => ({})) }));
vi.mock("@ai-sdk/anthropic", () => ({ createAnthropic: vi.fn(() => () => ({})) }));

const { resolveGateway, resolveCustomGateway } = await import("../src/gateway.js");
const { fakeConfig } = await import("./fixtures.js");

beforeEach(() => {
  createGateway.mockReset();
  ambientCalls.length = 0;
  scopedCalls.length = 0;
});

describe("resolveGateway — credential scoping (least-privilege grant)", () => {
  it("binds a RESOLVED apiKey to a SCOPED createGateway (never the ambient default)", () => {
    const gw = resolveGateway(fakeConfig(), "sk-resolved");
    gw.model("anthropic/claude-sonnet-4-5");
    // The key is bound to a scoped client so it stays under the plugin's grant.
    expect(createGateway).toHaveBeenCalledTimes(1);
    expect(createGateway).toHaveBeenCalledWith({ apiKey: "sk-resolved" });
    expect(scopedCalls).toEqual(["anthropic/claude-sonnet-4-5"]);
    expect(ambientCalls).toEqual([]); // the credential never leaked to the ambient default
  });

  it("uses the ambient default provider when NO apiKey is resolved (test-safe / OIDC)", () => {
    const gw = resolveGateway(fakeConfig()); // no apiKey
    gw.model("anthropic/claude-sonnet-4-5");
    expect(createGateway).not.toHaveBeenCalled();
    expect(ambientCalls).toEqual(["anthropic/claude-sonnet-4-5"]);
  });
});

describe("resolveCustomGateway (ai-gateway protocol) — scope when EITHER apiKey OR baseURL is set", () => {
  it("scopes on apiKey ALONE (no baseURL) — the credential must not fall through to the ambient default", () => {
    const gw = resolveCustomGateway(fakeConfig(), { apiKey: "sk-only" });
    gw.model("anthropic/claude-sonnet-4-5");
    expect(createGateway).toHaveBeenCalledWith({ apiKey: "sk-only" });
    expect(scopedCalls).toEqual(["anthropic/claude-sonnet-4-5"]);
    expect(ambientCalls).toEqual([]);
  });

  it("scopes on baseURL ALONE (no apiKey) — a custom host must reach createGateway, not the ambient one", () => {
    const gw = resolveCustomGateway(fakeConfig(), { baseURL: "https://gw.example/v1" });
    gw.model("openai/gpt-5");
    expect(createGateway).toHaveBeenCalledWith({ baseURL: "https://gw.example/v1" });
    expect(scopedCalls).toEqual(["openai/gpt-5"]);
    expect(ambientCalls).toEqual([]);
  });

  it("falls back to the ambient default ONLY when NEITHER apiKey NOR baseURL is set", () => {
    const gw = resolveCustomGateway(fakeConfig(), {});
    gw.model("anthropic/claude-sonnet-4-5");
    expect(createGateway).not.toHaveBeenCalled();
    expect(ambientCalls).toEqual(["anthropic/claude-sonnet-4-5"]);
  });
});
