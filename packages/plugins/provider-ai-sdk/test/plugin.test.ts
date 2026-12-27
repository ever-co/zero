/**
 * plugin.ts — manifest wiring + boot (FR-001, FR-010, FR-014, FR-009).
 *
 * Acceptance scenario 1: the plugin provides the AgentProvider token as the default winner with
 * no agent: block required for resolution. FR-014: no "model" in the name. FR-009: declared needs
 * are least-privilege (gateway host + the named secret).
 */

import { describe, expect, it } from "vitest";
import defaultExport from "../src/index.js";
import {
  plugin,
  agentProvider,
  agentDepsFromContext,
  declaredNeeds,
  PLUGIN_NAME,
  GATEWAY_HOST,
} from "../src/plugin.js";
import { AiSdkAgent } from "../src/agent.js";
import { MaybeOfflineAgent } from "../src/maybe-offline.js";
import { AgentProviderRef } from "../src/tokens.js";
import { fakeSecret } from "./fixtures.js";

describe("plugin manifest (FR-001, FR-010, FR-014)", () => {
  it("provides exactly the AgentProvider token (the default winner)", () => {
    expect(plugin.provides).toHaveLength(1);
    expect(plugin.provides?.[0]?.ref).toBe(AgentProviderRef);
    expect(agentProvider.ref.id).toBe("@ever-zero/core:agent-provider");
  });

  it("is the package default export the kernel discovers (FR-001)", () => {
    expect(defaultExport).toBe(plugin);
    expect(defaultExport.name).toBe(PLUGIN_NAME);
  });

  it("resolves as a singleton (decided once at boot, never re-decided per request)", () => {
    expect(agentProvider.lifetime).toBe("singleton");
  });

  it("names contain no 'model' (FR-014)", () => {
    expect(PLUGIN_NAME).toBe("@ever-zero/provider-ai-sdk");
    expect(PLUGIN_NAME.toLowerCase()).not.toContain("model");
    expect(agentProvider.ref.id.toLowerCase()).not.toContain("model");
  });
});

describe("agentDepsFromContext (boot)", () => {
  it("constructs an AiSdkAgent with NO agent: block (default block, scenario 1)", () => {
    const deps = agentDepsFromContext({});
    expect(deps.config.provider).toBe("provider-ai-sdk");
    expect(deps.config.secretRef).toBe("AI_GATEWAY_API_KEY");
    // the factory builds a working provider instance with zero ever.yml wiring.
    expect(new AiSdkAgent(deps)).toBeInstanceOf(AiSdkAgent);
  });

  it("binds the kernel-granted secret handle when supplied", () => {
    const secret = fakeSecret("AI_GATEWAY_API_KEY", "v");
    const deps = agentDepsFromContext({ secret });
    expect(deps.secret).toBe(secret);
  });

  it("falls back to a denying secret handle when the kernel granted none", async () => {
    const deps = agentDepsFromContext({});
    expect(deps.secret.name).toBe("AI_GATEWAY_API_KEY");
    await expect(deps.secret.resolve()).resolves.toBeUndefined();
  });

  it("parses a supplied agent: block over the default", () => {
    const deps = agentDepsFromContext({
      agent: { model: { vendor: "openai", name: "gpt-5" }, secretRef: "GW_KEY" },
    });
    expect(deps.config.model).toEqual({ vendor: "openai", name: "gpt-5" });
    expect(deps.config.secretRef).toBe("GW_KEY");
  });

  it("rejects an agent: block that inlines a secret VALUE (FR-009)", () => {
    expect(() =>
      agentDepsFromContext({
        agent: { model: { vendor: "openai", name: "gpt-5" }, secretRef: "sk-live-deadbeef" },
      }),
    ).toThrow();
  });
});

describe("declaredNeeds (FR-009 least-privilege)", () => {
  it("declares only the gateway host + the configured secret name", () => {
    const needs = declaredNeeds();
    expect(needs.net).toEqual([GATEWAY_HOST]);
    expect(needs.secrets).toEqual(["AI_GATEWAY_API_KEY"]);
  });
});

describe("agentProvider.impl factory", () => {
  it("builds the credential-aware MaybeOfflineAgent from the (augmented) plugin context", () => {
    const ctx = { cache: { write() {} } } as never;
    const instance = (agentProvider.impl as (c: unknown) => unknown)(ctx);
    // The default impl now wraps the real AiSdkAgent + the deterministic OfflineAgent so the
    // framework is demoable creds-free (it delegates to AiSdkAgent when a credential is present).
    expect(instance).toBeInstanceOf(MaybeOfflineAgent);
    // It still satisfies the vendor-free AgentProvider contract (generate/stream).
    const provider = instance as { generate: unknown; stream: unknown };
    expect(typeof provider.generate).toBe("function");
    expect(typeof provider.stream).toBe("function");
  });

  it("can still build the real AiSdkAgent directly from agentDepsFromContext (unchanged path)", () => {
    // The prior construction path is intact: a direct caller can build the AiSdkAgent as before.
    const instance = new AiSdkAgent(agentDepsFromContext({ cache: { write() {} } } as never));
    expect(instance).toBeInstanceOf(AiSdkAgent);
  });
});
