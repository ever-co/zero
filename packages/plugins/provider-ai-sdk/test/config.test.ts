/**
 * config.ts + secrets.ts — declarative selection and secrets-by-name (FR-007, FR-009, NFR-005).
 *
 * Acceptance scenario 5 (model named in ever.yml as a config string) and the FR-009 invariant
 * that a secretRef is a NAME, never an inlined value.
 */

import { describe, expect, it } from "vitest";
import {
  parseAgentConfig,
  modelChain,
  modelFieldToString,
  DEFAULT_REPAIR_POLICY,
  PROVIDER_ID,
} from "../src/config.js";
import {
  needsFor,
  resolveGatewayKey,
  assertNoInlineSecret,
  GATEWAY_HOST,
} from "../src/secrets.js";
import { fakeSecret } from "./fixtures.js";

describe("parseAgentConfig", () => {
  it("parses a minimal block and defaults provider + repair policy", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "AI_GATEWAY_API_KEY",
    });
    expect(cfg.provider).toBe(PROVIDER_ID);
    expect(cfg.model).toEqual({ vendor: "anthropic", name: "claude-sonnet-4-5" });
    expect(cfg.repair).toEqual(DEFAULT_REPAIR_POLICY);
    expect(cfg.repair.onExhaustion).toBe("reject");
  });

  it("preserves an explicit repair bound when supplied", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "openai", name: "gpt-5" },
      secretRef: "GW_KEY",
      repair: { maxAttempts: 1, onExhaustion: "reject" },
    });
    expect(cfg.repair.maxAttempts).toBe(1);
  });

  it("normalizes routing fallbacks (FR-008)", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "GW_KEY",
      routing: { fallbacks: [{ vendor: "openai", name: "gpt-5" }] },
    });
    expect(cfg.routing?.fallbacks).toEqual([{ vendor: "openai", name: "gpt-5" }]);
  });

  // FR-009 / NFR-005 / Principle 9: a secret VALUE in ever.yml must fail loud.
  it("rejects a secretRef that looks like an inlined key (sk- prefix)", () => {
    expect(() =>
      parseAgentConfig({
        model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
        secretRef: "sk-live-abcdef123456",
      }),
    ).toThrow();
  });

  it("rejects a secretRef containing whitespace (not a name)", () => {
    expect(() =>
      parseAgentConfig({
        model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
        secretRef: "my key with spaces",
      }),
    ).toThrow();
  });

  it("rejects an over-long opaque token as a secretRef", () => {
    expect(() =>
      parseAgentConfig({
        model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
        secretRef: "x".repeat(80),
      }),
    ).toThrow();
  });

  it("accepts a plain env-style NAME as the secretRef", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "AI_GATEWAY_API_KEY",
    });
    expect(cfg.secretRef).toBe("AI_GATEWAY_API_KEY");
  });

  it("rejects an empty model vendor/name", () => {
    expect(() =>
      parseAgentConfig({ model: { vendor: "", name: "x" }, secretRef: "GW_KEY" }),
    ).toThrow();
  });
});

describe("modelChain — primary then ordered failover (FR-008, scenario 6)", () => {
  it("is [primary] with no routing", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "GW_KEY",
    });
    expect(modelChain(cfg)).toEqual(["anthropic/claude-sonnet-4-5"]);
  });

  it("is [primary, ...fallbacks] in declared order", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "GW_KEY",
      routing: {
        fallbacks: [
          { vendor: "openai", name: "gpt-5" },
          { vendor: "google", name: "gemini-2.5-pro" },
        ],
      },
    });
    expect(modelChain(cfg)).toEqual([
      "anthropic/claude-sonnet-4-5",
      "openai/gpt-5",
      "google/gemini-2.5-pro",
    ]);
  });

  // A fallback identical to the primary (or a duplicate) only wastes a hop — dedupe it, keep order.
  it("dedupes a fallback equal to the primary while preserving first-seen order", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "GW_KEY",
      routing: {
        fallbacks: [
          { vendor: "anthropic", name: "claude-sonnet-4-5" }, // dup of primary
          { vendor: "openai", name: "gpt-5" },
          { vendor: "openai", name: "gpt-5" }, // dup of a fallback
        ],
      },
    });
    expect(modelChain(cfg)).toEqual(["anthropic/claude-sonnet-4-5", "openai/gpt-5"]);
  });
});

describe("modelFieldToString", () => {
  it("renders a model field as the gateway provider/model string", () => {
    expect(modelFieldToString({ vendor: "anthropic", name: "claude-sonnet-4-5" })).toBe(
      "anthropic/claude-sonnet-4-5",
    );
  });
});

describe("secrets-by-name boundary (FR-009)", () => {
  it("needsFor declares least-privilege gateway host + the named secret only", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "AI_GATEWAY_API_KEY",
    });
    const needs = needsFor(cfg);
    expect(needs.net).toEqual([GATEWAY_HOST]);
    expect(needs.secrets).toEqual(["AI_GATEWAY_API_KEY"]);
  });

  it("resolveGatewayKey reads the value through the injected handle, lazily", async () => {
    const handle = fakeSecret("AI_GATEWAY_API_KEY", "secret-value");
    await expect(resolveGatewayKey(handle)).resolves.toBe("secret-value");
  });

  it("resolveGatewayKey returns undefined when the handle denies", async () => {
    const handle = fakeSecret("AI_GATEWAY_API_KEY"); // no value -> denied
    await expect(resolveGatewayKey(handle)).resolves.toBeUndefined();
  });

  it("resolveGatewayKey treats a blank/whitespace value as ABSENT (undefined), and trims a real one", async () => {
    await expect(resolveGatewayKey(fakeSecret("K", "   "))).resolves.toBeUndefined();
    await expect(resolveGatewayKey(fakeSecret("K", ""))).resolves.toBeUndefined();
    await expect(resolveGatewayKey(fakeSecret("K", "  gw-key  "))).resolves.toBe("gw-key");
  });

  it("assertNoInlineSecret passes for a real config and throws when secretRef is empty", () => {
    const cfg = parseAgentConfig({
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "GW_KEY",
    });
    expect(() => assertNoInlineSecret(cfg)).not.toThrow();
    expect(() => assertNoInlineSecret({ ...cfg, secretRef: "" })).toThrow();
  });
});
