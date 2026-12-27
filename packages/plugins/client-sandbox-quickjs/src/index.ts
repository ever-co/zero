/**
 * @ever-zero/plugin-client-sandbox-quickjs · index.ts — the QuickJS-in-WASM client sandbox plugin (016/026).
 *
 * §9.4 / Appendix F / 016 FR-015/016/018 / 026 FR-008/009/016. This plugin provides the highest-
 * assurance `ClientSandbox` backend — a QuickJS-in-WASM interpreter — behind the token
 * {@link ClientSandboxQuickJsRef} (`ever.client-sandbox.quickjs`), selected by token in ever.yml, NOT
 * build-wired (Constitution P8, P9). It runs a `GatePass`'d, already-compiled artifact in an isolated
 * WASM realm with ZERO injected host capabilities (no host fetch/cookies/DOM/process — FR-009), bounded
 * by an interrupt deadline + a memory limit, deterministic. Creds-free (the WASM runs locally).
 *
 * The `ClientSandbox` SEAM is owned by `@ever-zero/core` (`policy/sandbox.ts`); this plugin IMPLEMENTS it
 * (it does not redefine it) by wrapping `quickjs-emscripten`, and is swappable for any other
 * `ClientSandbox` — e.g. the lighter `@ever-zero/plugin-client-sandbox-ses` (NFR-005, NFR-006). An iframe is
 * NEVER used (FR-017). `definePlugin` keeps the entry WORK-FREE at import (FR-020) — the WASM module is
 * loaded lazily on the first run, never at import.
 */

import { definePlugin, defineToken, type ProviderRef, type PluginContext } from "@ever-zero/plugin";
import type { ClientSandbox } from "@ever-zero/core";
import { createQuickJsClientSandbox } from "./sandbox.js";

/**
 * The provider token the `@ever-zero/plugin-client-sandbox-quickjs` plugin binds its {@link ClientSandbox}
 * behind. The placement runtime resolves THIS ref (token-selected, never a string, never a vendor wire
 * at the call site — NFR-005) when a route's profile requires the `worker-quickjs` boundary
 * (`clientExecution: 'allow-worker-quickjs'`). Distinct from the ever.yml capability token.
 */
export const ClientSandboxQuickJsRef: ProviderRef<ClientSandbox> = defineToken<ClientSandbox>(
  "ever.client-sandbox.quickjs",
);

/** The capability token this plugin provides — selected by token in ever.yml (P8/P9). */
export const CLIENT_SANDBOX_QUICKJS_TOKEN = "ever.client-sandbox.quickjs" as const;

/**
 * The `@ever-zero/plugin-client-sandbox-quickjs` plugin. A `definePlugin` value (typed identity — no work at
 * import, FR-020). `provides` binds the QuickJS-WASM {@link ClientSandbox} behind
 * {@link ClientSandboxQuickJsRef}; the kernel constructs the adapter once at boot when the token is
 * selected (the WASM module itself loads lazily on the first `execute`/`run`). Creds-free.
 */
export const clientSandboxQuickJsPlugin = definePlugin({
  name: "@ever-zero/plugin-client-sandbox-quickjs",
  provides: [
    {
      ref: ClientSandboxQuickJsRef,
      // Factory over the PluginContext — constructed once at boot (singleton lifetime). Creds-free.
      // The default `clearedJs` runs an empty program; a deployment threads the projection layer's
      // compiled-JS accessor + the route's CSP allow-lists via `createQuickJsClientSandbox` options.
      impl: (_ctx: PluginContext): ClientSandbox => createQuickJsClientSandbox(),
    },
  ],
});

export default clientSandboxQuickJsPlugin;

// --- The host building blocks, re-exported so a runtime/Worker shell can drive them directly --------
export {
  createQuickJsClientSandbox,
} from "./sandbox.js";
export type {
  QuickJsClientSandbox,
  QuickJsClientSandboxOptions,
} from "./sandbox.js";
export {
  runInQuickJs,
  runClearedInQuickJs,
  loadQuickJsModule,
  QUICKJS_BOUNDARY,
  DEFAULT_QUICKJS_LIMITS,
  __resetQuickJsModuleForTest,
} from "./host.js";
export type {
  QuickJsRunResult,
  QuickJsRunOutcome,
  QuickJsRunLimits,
} from "./host.js";
