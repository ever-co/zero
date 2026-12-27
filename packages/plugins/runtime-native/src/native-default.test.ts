/**
 * @ever-zero/runtime-native — RED-first tests over the plugin entrypoint + the native runtime wrapper.
 *
 * Role under test: the native, vendor-free `RuntimeProvider` plugin for EXPLICIT selection behind
 *   `AgentRuntimeRef` (the `@ever-zero/core:agent-runtime` token). It reuses `createNativeRuntime` from
 *   @ever-zero/core (never duplicating the logic), so the request-path facet is the EXACT agent passed in
 *   (byte-identical hot path), and the honest capabilities report sessions/channels/schedules absent.
 *
 * FR/CON: FR-001 (the primary runtime seam), FR-002/NFR-001 (`requestFacet` returns the EXACT agent),
 *   FR-010/NFR-004 (the native runtime is the OSS default — named explicitly here), FR-013 (honest
 *   capabilities), FR-015 (additive — the plugin only PROVIDES, never breaks an existing export).
 *
 * Creds-free + deterministic: no live model, no network, no secrets (creds-free is a feature).
 */

import { describe, expect, it, vi } from "vitest";

import { AgentRuntimeRef } from "@ever-zero/core";
import type {
  AgentProvider,
  RuntimeProvider,
  RuntimeHandle,
  RuntimeCtx,
  Output,
} from "@ever-zero/core";

import plugin, { VERSION, createNativeRuntime } from "./index.js";
import { makeNativeRuntime, NATIVE_RUNTIME_TOKEN_ID } from "./native-runtime.js";

// --- a fake AgentProvider (no live creds; identity is what we assert on) -------

function fakeAgent(): AgentProvider {
  return {
    generate: vi.fn(async (): Promise<Output> => {
      throw new Error("not called in these creds-free tests");
    }),
    stream: vi.fn(() => {
      throw new Error("not called in these creds-free tests");
    }) as unknown as AgentProvider["stream"],
  };
}

const FAKE_HANDLE: RuntimeHandle = { kind: "in-process" };

function fakeRuntimeCtx(agent: AgentProvider): RuntimeCtx & { agent: AgentProvider } {
  return {
    options: {},
    secret: () => undefined,
    agent,
  };
}

// --- the native runtime wrapper (reuses createNativeRuntime from @ever-zero/core) ---

describe("makeNativeRuntime — the explicit-selection native RuntimeProvider", () => {
  it("requestFacet(handle) returns the EXACT agent (byte-identical hot path, NFR-001)", async () => {
    const agent = fakeAgent();
    const runtime: RuntimeProvider = makeNativeRuntime(agent);
    const handle = await runtime.boot(fakeRuntimeCtx(agent));
    // Identity, not equality: the native runtime must return the same object reference.
    expect(runtime.requestFacet(handle)).toBe(agent);
  });

  it("reports honest capabilities: request always; sessions/channels/schedules absent (FR-013)", () => {
    const runtime = makeNativeRuntime(fakeAgent());
    expect(runtime.capabilities.request).toBe(true);
    expect(runtime.capabilities.sessions.provided).toBe(false);
    expect(runtime.capabilities.channels.provided).toBe(false);
    expect(runtime.capabilities.schedules.provided).toBe(false);
  });

  it("exposes NO optional facets and no requiredArtifacts (facts-shaped, omission IS honest)", () => {
    const runtime = makeNativeRuntime(fakeAgent());
    expect(runtime.sessions).toBeUndefined();
    expect(runtime.channels).toBeUndefined();
    expect(runtime.schedules).toBeUndefined();
    expect(runtime.requiredArtifacts).toBeUndefined();
  });

  it("has idempotent, no-op-safe lifecycle (boot/attach/teardown — NFR-008)", async () => {
    const runtime = makeNativeRuntime(fakeAgent());
    const handle = await runtime.boot(fakeRuntimeCtx(fakeAgent()));
    await expect(runtime.attach(handle)).resolves.toBeUndefined();
    await expect(runtime.teardown(handle)).resolves.toBeUndefined();
    // Safe to call teardown twice (idempotent).
    await expect(runtime.teardown(handle)).resolves.toBeUndefined();
  });
});

// --- createNativeRuntime is re-exported (reused, not duplicated) ---------------

describe("createNativeRuntime re-export (reused from @ever-zero/core, never duplicated)", () => {
  it("createNativeRuntime(agent).requestFacet(handle) === agent (the reused core hot path)", async () => {
    const agent = fakeAgent();
    const runtime = createNativeRuntime(agent);
    const handle = await runtime.boot(fakeRuntimeCtx(agent));
    expect(runtime.requestFacet(handle)).toBe(agent);
  });

  it("makeNativeRuntime delegates to createNativeRuntime (same capabilities shape)", () => {
    const agent = fakeAgent();
    const a = makeNativeRuntime(agent);
    const b = createNativeRuntime(agent);
    expect(a.capabilities).toEqual(b.capabilities);
    expect(a.requestFacet(FAKE_HANDLE)).toBe(b.requestFacet(FAKE_HANDLE));
  });
});

// --- the default plugin object: provides AgentRuntimeRef -----------------------

describe("default plugin definition (provides AgentRuntimeRef, §32 — one winner per ref)", () => {
  it("declares the @ever-zero/runtime-native identity", () => {
    expect(plugin.name).toBe("@ever-zero/runtime-native");
    expect(VERSION).toBe("0.0.0");
  });

  it("provides exactly one RuntimeProvider behind AgentRuntimeRef (the @ever-zero/core token)", () => {
    expect(plugin.provides).toHaveLength(1);
    const [registration] = plugin.provides ?? [];
    expect(registration?.ref).toBe(AgentRuntimeRef);
    // The provide/resolve token is the @ever-zero/core token, not the cosmetic plugin mirror.
    expect(registration?.ref.id).toBe(NATIVE_RUNTIME_TOKEN_ID);
    expect(registration?.ref.id).toBe("@ever-zero/core:agent-runtime");
  });

  it("registers the provider as a singleton (resolved once at boot, §75.3)", () => {
    const [registration] = plugin.provides ?? [];
    expect(registration?.lifetime).toBe("singleton");
  });

  it("the provider impl is a factory over the plugin context (impl: (ctx) => RuntimeProvider)", () => {
    const [registration] = plugin.provides ?? [];
    expect(typeof registration?.impl).toBe("function");
  });
});

// --- the agent-injection seam: honest error when no agent is available ---------

describe("agent injection (honest seam — never fakes an agent)", () => {
  it("builds the native runtime when the context supplies an agent (host-injected default)", async () => {
    const agent = fakeAgent();
    const [registration] = plugin.provides ?? [];
    const impl = registration?.impl as (ctx: unknown) => RuntimeProvider;
    const runtime = impl(fakeRuntimeCtx(agent));
    const handle = await runtime.boot(fakeRuntimeCtx(agent));
    expect(runtime.requestFacet(handle)).toBe(agent);
  });

  it("surfaces a typed, actionable error (never a fake agent) when no agent can be obtained", () => {
    const [registration] = plugin.provides ?? [];
    const impl = registration?.impl as (ctx: unknown) => RuntimeProvider;
    // No agent on the context, no host-injected default → fail loud, not a fabricated agent.
    expect(() => impl({ options: {}, secret: () => undefined })).toThrow(
      /agent|runtime-native|inject/i,
    );
  });

  it("boots against the EXACT kernel-shaped factory ctx, via ctx.agent AND ctx.boot.agent", async () => {
    // This is the precise context shape @ever-zero/kernel resolve-runtime.ts `resolveRegistration` builds
    // for an explicitly-selected runtime: { plugin, config, env, grant, agent, boot: { agent } }.
    // Booting against it proves `runtime: native` selection works end-to-end (no throw at boot).
    const [registration] = plugin.provides ?? [];
    const impl = registration?.impl as (ctx: unknown) => RuntimeProvider;
    const grant = { net: [] as string[], fs: [] as string[], secret: () => undefined };

    // a) the default agent injected as ctx.agent (the kernel's primary injection)
    const agentA = fakeAgent();
    const kernelCtxA = { plugin: "@ever-zero/runtime-native", config: {}, env: {}, grant, agent: agentA };
    const runtimeA = impl(kernelCtxA);
    const handleA = await runtimeA.boot(fakeRuntimeCtx(agentA));
    expect(runtimeA.requestFacet(handleA)).toBe(agentA);

    // b) the default agent injected only as ctx.boot.agent (the kernel's fallback field)
    const agentB = fakeAgent();
    const kernelCtxB = {
      plugin: "@ever-zero/runtime-native",
      config: {},
      env: {},
      grant,
      boot: { agent: agentB },
    };
    const runtimeB = impl(kernelCtxB);
    const handleB = await runtimeB.boot(fakeRuntimeCtx(agentB));
    expect(runtimeB.requestFacet(handleB)).toBe(agentB);
  });
});
