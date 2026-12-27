/**
 * Swap seam — token-selected AgentProvider replacement, end-to-end (FR-010, NFR-004; T034/T051).
 *
 * This is the dedicated two-plugin swap test T051 scopes: it drives the REAL `@ever-zero/kernel` Registry
 * — the same seam a boot uses — to prove that selecting a DIFFERENT `AgentProvider` plugin by token
 * fully replaces this default, with NO edit to `@ever-zero/core` or `@ever-zero/provider-ai-sdk`. Both plugins
 * `provides` the SAME `AgentProviderRef`; config decides ONE winner (§32 "exactly one provider wins
 * per ref"), and the kernel binds that winner's registration. We assert (a) the default plugin binds
 * its `AiSdkAgent`, (b) a competing plugin's provider binds instead when it is the selected winner,
 * and (c) the registry refuses to bind BOTH in one scope (the clobber guard that makes selection a
 * single-winner decision, not an accident of order).
 */

import { describe, expect, it } from "vitest";
import { Registry, KernelError } from "@ever-zero/kernel";
import type { AgentProvider, Output, Prompt, Delta } from "@ever-zero/core";
import { plugin as aiSdkPlugin } from "../src/plugin.js";
import { AgentProviderRef } from "../src/tokens.js";
import { MaybeOfflineAgent } from "../src/maybe-offline.js";

/**
 * A competing AgentProvider from a HYPOTHETICAL third-party plugin — a minimal but real impl of the
 * vendor-free `@ever-zero/core` contract. It shares NO code with provider-ai-sdk; selecting it must win
 * purely by token, with the default plugin's source untouched.
 */
class AcmeAgent implements AgentProvider {
  static readonly marker = "acme-agent";
  async generate(_p: Prompt): Promise<Output> {
    return { kind: "object", value: { from: AcmeAgent.marker } } as unknown as Output;
  }
  async *stream(_p: Prompt): AsyncIterable<Delta> {
    yield { kind: "final", output: await this.generate(_p) } as unknown as Delta;
  }
}

/** A competing plugin that `provides` the SAME AgentProviderRef with its own impl (the swap target). */
const acmePlugin = {
  name: "ever-plugin-acme-agent",
  provides: [{ ref: AgentProviderRef, impl: new AcmeAgent() }],
};

describe("AgentProvider swap by token (FR-010, NFR-004)", () => {
  it("the default plugin binds its AgentProvider (MaybeOfflineAgent) under AgentProviderRef", () => {
    // The default `impl` is a factory over the plugin context (it builds the credential-aware
    // MaybeOfflineAgent that delegates to AiSdkAgent). The kernel threads a context; here we pass an
    // empty one (the offline floor resolves creds-free — no gateway key required).
    const registry = new Registry({ context: {} });
    const reg = aiSdkPlugin.provides![0]!;
    expect(reg.ref).toBe(AgentProviderRef);
    // The kernel binds the selected winner's registration; here the default plugin wins.
    registry.bindScoped(
      "root",
      aiSdkPlugin.name,
      reg.ref,
      reg.impl as (ctx: unknown) => AgentProvider,
      "singleton",
    );

    const resolved = registry.resolve(AgentProviderRef);
    expect(resolved).toBeInstanceOf(MaybeOfflineAgent);
  });

  it("selecting a competing plugin by token binds ITS provider instead — no edit to @ever-zero/provider-ai-sdk", async () => {
    const registry = new Registry({ context: {} });
    // Config chose the competitor as the AgentProvider winner: the kernel binds ITS registration.
    const reg = acmePlugin.provides[0]!;
    expect(reg.ref).toBe(AgentProviderRef); // same token — that IS the swap seam
    registry.bindScoped("root", acmePlugin.name, reg.ref, reg.impl as AgentProvider, "singleton");

    const resolved = registry.resolve(AgentProviderRef);
    // The DEFAULT is fully replaced — the resolved provider is the competitor, not the ai-sdk one.
    expect(resolved).toBeInstanceOf(AcmeAgent);
    expect(resolved).not.toBeInstanceOf(MaybeOfflineAgent);
    const out = (await resolved.generate({} as Prompt)) as unknown as { value: { from: string } };
    expect(out.value.from).toBe(AcmeAgent.marker);

    // Sanity: the default plugin's own registration is UNCHANGED — still the same token, and its impl
    // is still a factory that mints a MaybeOfflineAgent (we selected the competitor with NO edit here).
    expect(aiSdkPlugin.provides![0]!.ref).toBe(AgentProviderRef);
    const defaultImpl = aiSdkPlugin.provides![0]!.impl as (ctx: unknown) => AgentProvider;
    expect(typeof defaultImpl).toBe("function");
    expect(defaultImpl({})).toBeInstanceOf(MaybeOfflineAgent);
  });

  it("the registry refuses to bind BOTH providers in one scope — selection is a single winner (§32)", () => {
    const registry = new Registry({ context: {} });
    registry.bindScoped(
      "root",
      aiSdkPlugin.name,
      AgentProviderRef,
      aiSdkPlugin.provides![0]!.impl as (ctx: unknown) => AgentProvider,
      "singleton",
    );
    // A second binding of the SAME ref in the SAME scope is the TOKEN_REDECLARED clobber guard —
    // exactly one AgentProvider wins per environment; you swap by SELECTING, never by co-binding.
    expect(() =>
      registry.bindScoped("root", acmePlugin.name, AgentProviderRef, new AcmeAgent(), "singleton"),
    ).toThrow(KernelError);
  });
});
