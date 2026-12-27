/**
 * gateway.ts — hosted-first routing + per-request failover (FR-006, FR-008).
 *
 * Acceptance scenario 6 (primary errors -> fall over to an alternate, request still completes)
 * and the edge case (all providers exhaust -> a surfaced fatal error, never fabricated output).
 */

import { describe, expect, it, vi } from "vitest";
import { resolveGateway, resolveCustomGateway, withFailover, AgentError, isAbortError } from "../src/gateway.js";
import { fakeConfig } from "./fixtures.js";

/** A ResolvedGateway whose `model(id)` just echoes the id, so we can assert routing by id. */
function gatewayWithChain(chain: string[]) {
  return { model: (id: string) => id as unknown as never, chain };
}

describe("withFailover", () => {
  it("returns the primary's value at hop 0 when it succeeds (no fallback)", async () => {
    const gw = gatewayWithChain(["anthropic/a", "openai/b"]);
    const attempt = vi.fn(async (_m: unknown, id: string) => `ok:${id}`);

    const out = await withFailover(gw, (m, id) => attempt(m, id));

    expect(out.value).toBe("ok:anthropic/a");
    expect(out.modelId).toBe("anthropic/a");
    expect(out.hop).toBe(0);
    expect(attempt).toHaveBeenCalledTimes(1); // never touched the fallback
  });

  // Scenario 6: primary unavailable -> fall over -> request still completes.
  it("falls over to the next provider when the primary errors", async () => {
    const gw = gatewayWithChain(["anthropic/a", "openai/b", "google/c"]);
    const seen: string[] = [];
    const attempt = async (_m: unknown, id: string): Promise<string> => {
      seen.push(id);
      if (id === "anthropic/a") throw new Error("primary down");
      return `served:${id}`;
    };

    const out = await withFailover(gw, attempt);

    expect(out.value).toBe("served:openai/b");
    expect(out.modelId).toBe("openai/b");
    expect(out.hop).toBe(1);
    expect(seen).toEqual(["anthropic/a", "openai/b"]); // stopped at first success
  });

  it("reports each attempted id+hop via onAttempt", async () => {
    const gw = gatewayWithChain(["anthropic/a", "openai/b"]);
    const onAttempt = vi.fn();
    await withFailover(
      gw,
      async (_m, id) => {
        if (id === "anthropic/a") throw new Error("down");
        return "ok";
      },
      onAttempt,
    );
    expect(onAttempt).toHaveBeenNthCalledWith(1, "anthropic/a", 0);
    expect(onAttempt).toHaveBeenNthCalledWith(2, "openai/b", 1);
  });

  // Edge case: all providers fail -> explicit fatal error, never partial/fabricated output.
  it("throws a fatal gateway-exhausted AgentError when every provider fails", async () => {
    const gw = gatewayWithChain(["anthropic/a", "openai/b"]);
    const cause = new Error("last failure");
    const err = await withFailover(gw, async (_m, id) => {
      throw id === "openai/b" ? cause : new Error("first failure");
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AgentError);
    const agentErr = err as AgentError;
    expect(agentErr.code).toBe("gateway-exhausted");
    expect(agentErr.fatal).toBe(true);
    expect(agentErr.message).toContain("anthropic/a");
    expect(agentErr.message).toContain("openai/b");
    expect((agentErr as { cause?: unknown }).cause).toBe(cause); // last error preserved
  });

  // Abort is a CANCEL, not a provider failure: it must STOP the chain, never burn every fallback.
  it("short-circuits with `aborted` (not gateway-exhausted) when an attempt throws an AbortError", async () => {
    const gw = gatewayWithChain(["anthropic/a", "openai/b", "google/c"]);
    const seen: string[] = [];
    const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
    const err = await withFailover(gw, async (_m, id) => {
      seen.push(id);
      throw abortErr; // the primary aborts
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AgentError);
    expect((err as AgentError).code).toBe("aborted");
    expect(seen).toEqual(["anthropic/a"]); // did NOT fall over to b/c after the abort
  });

  it("rejects with `aborted` BEFORE the next hop when the signal is already aborted", async () => {
    const gw = gatewayWithChain(["anthropic/a", "openai/b"]);
    const controller = new AbortController();
    let calls = 0;
    const err = await withFailover(
      gw,
      async (_m, id) => {
        calls++;
        if (id === "anthropic/a") {
          controller.abort(); // cancel between hops
          throw new Error("primary down");
        }
        return "served";
      },
      undefined,
      { signal: controller.signal },
    ).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AgentError);
    expect((err as AgentError).code).toBe("aborted");
    expect(calls).toBe(1); // never started the second provider after the cancel
  });

  it("rejects with `aborted` at the TOP of the next hop when the signal fires between hops", async () => {
    // The 281-282 guard: a hop-0 attempt fails with a NON-abort error while the signal is NOT yet
    // aborted (so the catch's `signal.aborted` is false and the chain continues), then the signal
    // becomes aborted before hop 1 starts → the top-of-loop check raises `aborted`, never starting b.
    const gw = gatewayWithChain(["anthropic/a", "openai/b"]);
    let reads = 0;
    // The loop reads `signal.aborted` at the TOP of every hop AND in the catch. For this scenario we
    // want: hop-0 top-check false, hop-0 catch false (so the chain continues past the non-abort error),
    // then hop-1 top-check true → the `before completing` guard fires. So stay false for the first two
    // reads and true thereafter.
    const signal = {
      get aborted() {
        reads++;
        return reads > 2;
      },
    } as unknown as AbortSignal;
    let calls = 0;
    const err = await withFailover(
      gw,
      async (_m, id) => {
        calls++;
        if (id === "anthropic/a") throw new Error("primary down (non-abort)");
        return "served";
      },
      undefined,
      { signal },
    ).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AgentError);
    expect((err as AgentError).code).toBe("aborted");
    expect((err as AgentError).message).toMatch(/before completing/);
    expect(calls).toBe(1); // the second provider was never started
  });

  it("rejects with gateway-exhausted for an empty chain (config error, never silent)", async () => {
    const gw = gatewayWithChain([]);
    const err = await withFailover(gw, async () => "unused").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect((err as AgentError).code).toBe("gateway-exhausted");
  });
});

describe("isAbortError", () => {
  it("recognizes AbortError / TimeoutError names and the `aborted` AgentError code", () => {
    expect(isAbortError(Object.assign(new Error("x"), { name: "AbortError" }))).toBe(true);
    expect(isAbortError(Object.assign(new Error("x"), { name: "TimeoutError" }))).toBe(true);
    expect(isAbortError(new AgentError("aborted", "x"))).toBe(true);
    expect(isAbortError(new AgentError("gateway-exhausted", "x"))).toBe(false);
    expect(isAbortError(new Error("plain"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });
});

describe("resolveGateway", () => {
  it("returns the model-chain from config and a callable model() factory", () => {
    const cfg = fakeConfig({
      routing: { fallbacks: [{ vendor: "openai", name: "gpt-5" }] },
    });
    const resolved = resolveGateway(cfg); // no apiKey -> ambient default provider (test-safe)
    expect(resolved.chain).toEqual(["anthropic/claude-sonnet-4-5", "openai/gpt-5"]);
    expect(typeof resolved.model).toBe("function");
  });
});

// The additive seam sibling providers (provider-ai-openrouter / -anthropic / -local) reuse to route
// the SAME AiSdkAgent through a custom OpenAI/gateway-compatible endpoint — without re-importing `ai`
// (the single vendor edge stays in THIS package; Principle 8). A custom baseURL never changes the
// default Vercel-gateway behavior (resolveGateway, above) — it is opt-in by passing { baseURL }.
describe("resolveCustomGateway", () => {
  it("returns the model-chain from config and a callable model() factory (custom baseURL + apiKey)", () => {
    const cfg = fakeConfig({
      provider: "provider-ai-openrouter",
      model: { vendor: "anthropic", name: "claude-3.5-sonnet" },
      routing: { fallbacks: [{ vendor: "openai", name: "gpt-4o" }] },
      secretRef: "OPENROUTER_API_KEY",
    });
    const resolved = resolveCustomGateway(cfg, {
      apiKey: "sk-or-test",
      baseURL: "https://openrouter.ai/api/v1",
    });
    expect(resolved.chain).toEqual(["anthropic/claude-3.5-sonnet", "openai/gpt-4o"]);
    expect(typeof resolved.model).toBe("function");
  });

  it("is constructible with no apiKey (ambient/OIDC) and no baseURL (falls back to the default host)", () => {
    const resolved = resolveCustomGateway(fakeConfig(), {});
    expect(resolved.chain).toEqual(["anthropic/claude-sonnet-4-5"]);
    expect(typeof resolved.model).toBe("function");
  });
});

describe("AgentError", () => {
  it("defaults to fatal and carries its code", () => {
    const e = new AgentError("tool-failed", "boom");
    expect(e.name).toBe("AgentError");
    expect(e.code).toBe("tool-failed");
    expect(e.fatal).toBe(true);
    expect(e).toBeInstanceOf(Error);
  });
});
