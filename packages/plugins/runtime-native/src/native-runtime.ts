/**
 * @ever-zero/runtime-native · native-runtime.ts — the explicit-selection native `RuntimeProvider`.
 *
 * Role: a THIN wrapper that exposes the native, vendor-free runtime for EXPLICIT selection
 *   (`runtime: native` / `runtime: @ever-zero/runtime-native` in `ever.yml`). It REUSES
 *   `createNativeRuntime` from @ever-zero/core — it never duplicates the wrapping logic — so the
 *   request-path facet is the EXACT default `AgentProvider` (byte-identical hot path, NFR-001),
 *   the default capabilities are request-only (sessions/channels/schedules absent, FR-013), and
 *   the lifecycle is idempotent no-op-safe (NFR-008). The native runtime is ALSO the zero-config
 *   default (resolved by the kernel when no `runtime:` is set); this package merely lets the
 *   default be NAMED outright, with no behavioral difference.
 *
 * FR/CON: FR-001 (the primary runtime seam), FR-002/NFR-001 (request-path facet is the EXACT agent),
 *   FR-010/NFR-004 (the native runtime is the OSS default — fully OSS, creds-free), FR-013 (honest
 *   capabilities), FR-015 (additive — this only PROVIDES; it removes/renames nothing).
 *
 * Constitution: P2 (the Agent is the request handler; the runtime is a swappable FIELD — native is
 *   the default field value), P8 (selecting a guest replaces this without touching core), P6 (the
 *   facet's `Output` stays Untrusted — this wrapper adds NO trust-minting path).
 *
 * The token plugins PROVIDE/RESOLVE is the @ever-zero/core token `AgentRuntimeRef`
 *   (id `@ever-zero/core:agent-runtime`), exactly how `@ever-zero/provider-ai-sdk` provides the @ever-zero/core
 *   `AgentProviderRef`. The cosmetic `ever.runtime` mirror in @ever-zero/plugin is surface-only (CL-5);
 *   the `runtime:` selection LAYER key in `ever.yml` is independent of the token id.
 */

import { AgentRuntimeRef, createNativeRuntime } from "@ever-zero/core";
import type { AgentProvider, RuntimeProvider } from "@ever-zero/core";
import { withNativeSessions, type NativeSessionOptions, type NativeSessionRuntime } from "./sessions.js";

/**
 * The id of the token this plugin provides/resolves against — the @ever-zero/core runtime token, NOT
 * the cosmetic @ever-zero/plugin `ever.runtime` mirror. Exposed so tests/diagnostics can assert the
 * provide seam binds the real socket.
 */
export const NATIVE_RUNTIME_TOKEN_ID: string = AgentRuntimeRef.id;

/**
 * The structural shape this plugin needs from the boot/plugin context to obtain the default
 * request-path `AgentProvider`. The current `PluginContext` (lifecycle/index.ts) does NOT expose a
 * provider-resolution surface (`ctx.resolve(ref)`), so a plugin factory CANNOT resolve the default
 * `AgentProvider` itself. Instead the kernel's runtime resolution injects the resolved default agent
 * onto the factory context as `ctx.agent` (and `ctx.boot.agent`) — see `@ever-zero/kernel`
 * resolve-runtime.ts `resolveRegistration`. This mirror keeps the wrapper typed end-to-end without
 * depending on the kernel-side context shape.
 */
export interface NativeRuntimeContext {
  /** Optional, trusted host-provided session store and scope resolver (059). */
  readonly conversations?: NativeSessionOptions;
  /** The host-injected default request-path `AgentProvider` (the winner behind `AgentProviderRef`). */
  readonly agent?: AgentProvider;
  /** The host boot substrate; the resolved default agent may instead ride here as `boot.agent`. */
  readonly boot?: { readonly agent?: AgentProvider };
}

/**
 * Build the native `RuntimeProvider` around an explicit default `AgentProvider`.
 *
 * Delegates straight to @ever-zero/core's `createNativeRuntime` (no duplicated logic): `requestFacet`
 * returns the EXACT `agent`, sessions are opt-in, the default lifecycle is a no-op. This is
 * the function a host (or the wiring phase) calls once the default agent is in hand.
 *
 * @param agent the resolved default request-path `AgentProvider` (007).
 */
export function makeNativeRuntime(agent: AgentProvider, conversations: NativeSessionOptions): NativeSessionRuntime;
export function makeNativeRuntime(agent: AgentProvider, conversations?: NativeSessionOptions): RuntimeProvider;
export function makeNativeRuntime(agent: AgentProvider, conversations?: NativeSessionOptions): RuntimeProvider {
  const base = createNativeRuntime(agent);
  return conversations ? withNativeSessions(base, agent, conversations) : base;
}

/**
 * Obtain the default `AgentProvider` from the (augmented) plugin context, or fail LOUDLY.
 *
 * HONEST SEAM (FR-013, NFR-008): a plugin factory cannot resolve another provider through today's
 * `PluginContext` (no `ctx.resolve`), so the resolved default agent is injected by the kernel's
 * runtime resolution (as `ctx.agent` or `ctx.boot.agent`; resolve-runtime.ts `resolveRegistration`).
 * When neither is present we throw a typed, actionable error rather than fabricate a fake agent
 * (which would silently mask a misconfiguration and could bypass the policy gate) — a defensive
 * guarantee that holds even if a host boots this plugin outside the kernel path.
 */
export function agentFromContext(ctx: NativeRuntimeContext): AgentProvider {
  const agent = ctx.agent ?? ctx.boot?.agent;
  if (!agent) {
    throw new Error(
      "@ever-zero/runtime-native: cannot build the native runtime — no default AgentProvider was " +
        "injected on the plugin context (expected `ctx.agent` or `ctx.boot.agent`). The native " +
        "runtime wraps the default AgentProvider; a plugin factory cannot resolve it through the " +
        "current PluginContext. Wire the resolved default agent through the boot substrate, or " +
        "use the zero-config native default (omit `runtime:` so the kernel resolves both).",
    );
  }
  return agent;
}

/**
 * The factory the plugin registers behind `AgentRuntimeRef`: obtain the host-injected default agent
 * and wrap it as the native runtime. Surfaces the honest error above when no agent is available —
 * it never returns a runtime backed by a fabricated agent.
 */
export function nativeRuntimeFromContext(ctx: NativeRuntimeContext): RuntimeProvider {
  return makeNativeRuntime(agentFromContext(ctx), ctx.conversations);
}
