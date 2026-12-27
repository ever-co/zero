/**
 * @ever-zero/runtime-native · plugin.ts — the manifest + `provides` wiring for the native runtime.
 *
 * `definePlugin(...)` PROVIDES the @ever-zero/core `AgentRuntimeRef` token (id `@ever-zero/core:agent-runtime`)
 *   with the native `RuntimeProvider`, so `runtime: native` (or `runtime: @ever-zero/runtime-native`) in
 *   `ever.yml` selects the native runtime EXPLICITLY. Exactly one runtime wins per environment (§32);
 *   selecting a guest runtime replaces this with NO edit to this plugin or @ever-zero/core (FR-010, P8).
 *   The native runtime is ALSO the zero-config default the kernel resolves when no `runtime:` is set
 *   — this package names that default outright, with no behavioral difference.
 *
 * FR/CON: FR-001 (provide the primary runtime seam), FR-010/NFR-004 (the OSS default — creds-free,
 *   least-privilege `needs` are all empty), FR-013 (honest capabilities, owned by the wrapper),
 *   FR-015 (additive — only `provides`; nothing removed/renamed). The token plugins provide/resolve
 *   is the @ever-zero/core token, exactly how `@ever-zero/provider-ai-sdk` provides @ever-zero/core's
 *   `AgentProviderRef` (the cosmetic `ever.runtime` @ever-zero/plugin mirror is surface-only, CL-5).
 *
 * Agent injection: a plugin factory cannot resolve the default `AgentProvider` through today's
 *   `PluginContext` (no `ctx.resolve`). The kernel's runtime resolution threads the resolved default
 *   agent into this factory's context (`ctx.agent` / `ctx.boot.agent`) — see
 *   `@ever-zero/kernel` resolve-runtime.ts `resolveRegistration` — so explicit `runtime: native` selection
 *   boots with the EXACT default agent. The factory still fails LOUD if no agent is injected (never
 *   fabricates one) as a defensive guarantee. See native-runtime.ts.
 */

import { definePlugin } from "@ever-zero/plugin";
import type { ProviderRegistration } from "@ever-zero/plugin";
// The token plugins provide/resolve is the @ever-zero/core runtime token (NOT the @ever-zero/plugin mirror) —
// exactly how @ever-zero/provider-ai-sdk provides @ever-zero/core's AgentProviderRef.
import { AgentRuntimeRef } from "@ever-zero/core";

import { type NativeRuntimeContext, nativeRuntimeFromContext } from "./native-runtime.js";

/** This package's name (no vendor edge; the native runtime is fully OSS). */
export const PLUGIN_NAME = "@ever-zero/runtime-native";

/**
 * The single `provides` entry: the runtime token → the native `RuntimeProvider` (one winner, §32).
 * The registry passes the (least-privilege) plugin context; the factory obtains the host-injected
 * default agent and wraps it via `createNativeRuntime` (reused from @ever-zero/core). `singleton` —
 * resolved ONCE at boot; the request path never re-decides (§75.3).
 */
export const nativeRuntimeProvider: ProviderRegistration = {
  ref: AgentRuntimeRef,
  impl: (ctx: unknown) => nativeRuntimeFromContext(ctx as NativeRuntimeContext),
  lifetime: "singleton",
};

/**
 * The plugin value the kernel loads. `provides` the runtime token (FR-001); the least-privilege
 * `needs` (all empty — the native runtime touches no network/secret/filesystem) is declared in
 * package.json `ever.needs` and granted by the kernel (P9, FR-011, NFR-002).
 */
export const plugin = definePlugin({
  name: PLUGIN_NAME,
  provides: [nativeRuntimeProvider],
});
