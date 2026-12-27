/**
 * @ever-zero/plugin-client-sandbox-ses · index.ts — the SES client sandbox plugin (026 FR-009; NFR-006).
 *
 * §9.4 / 026 FR-009 / NFR-006. This plugin provides the LIGHTER untrusted-client `ClientSandbox`
 * backend — an SES `lockdown()` + `Compartment` with an endowment allow-list — behind the token
 * {@link ClientSandboxSesRef} (`ever.client-sandbox.ses`), selected by token in ever.yml, NOT
 * build-wired (Constitution P8, P9). It runs a `GatePass`'d, already-compiled artifact in a hardened
 * in-realm OCap sandbox with NO ambient authority by default (no host fetch/cookies/DOM/process unless
 * an endowment is explicitly allow-listed — FR-009), for the case "where a WASM hop is too heavy and
 * `ShadowRealm` is unavailable" (§9.4). Creds-free. No ~1MB WASM first-load cost (NFR-006).
 *
 * The `ClientSandbox` SEAM is owned by `@ever-zero/core` (`policy/sandbox.ts`); this plugin IMPLEMENTS it
 * (it does not redefine it) by wrapping `ses`, and is swappable for the stricter
 * `@ever-zero/plugin-client-sandbox-quickjs` (the WASM boundary) or any other `ClientSandbox` (NFR-005,
 * NFR-006). An iframe is NEVER used (FR-017). `definePlugin` keeps the entry WORK-FREE at import
 * (FR-020) — `lockdown()` is applied lazily on the first run (or eagerly via an option), never at import.
 */

import { definePlugin, defineToken, type ProviderRef, type PluginContext } from "@ever-zero/plugin";
import type { ClientSandbox } from "@ever-zero/core";
import { createSesClientSandbox } from "./sandbox.js";

/**
 * The provider token the `@ever-zero/plugin-client-sandbox-ses` plugin binds its {@link ClientSandbox}
 * behind. The placement runtime resolves THIS ref (token-selected, never a string, never a vendor wire
 * at the call site — NFR-005) when a route opts for the lighter `worker-ses` boundary. Distinct from
 * the ever.yml capability token.
 */
export const ClientSandboxSesRef: ProviderRef<ClientSandbox> = defineToken<ClientSandbox>(
  "ever.client-sandbox.ses",
);

/** The capability token this plugin provides — selected by token in ever.yml (P8/P9). */
export const CLIENT_SANDBOX_SES_TOKEN = "ever.client-sandbox.ses" as const;

/**
 * The `@ever-zero/plugin-client-sandbox-ses` plugin. A `definePlugin` value (typed identity — no work at
 * import, FR-020). `provides` binds the SES {@link ClientSandbox} behind {@link ClientSandboxSesRef};
 * the kernel constructs the adapter once at boot when the token is selected (`lockdown()` applies
 * lazily on the first run). Creds-free.
 */
export const clientSandboxSesPlugin = definePlugin({
  name: "@ever-zero/plugin-client-sandbox-ses",
  provides: [
    {
      ref: ClientSandboxSesRef,
      // Factory over the PluginContext — constructed once at boot (singleton lifetime). Creds-free.
      // The default `clearedJs` runs an empty program and the default endowment set is EMPTY (no
      // ambient authority); a deployment threads the projection layer's compiled-JS accessor + the
      // route's endowment allow-list + CSP allow-lists via `createSesClientSandbox` options.
      impl: (_ctx: PluginContext): ClientSandbox => createSesClientSandbox(),
    },
  ],
});

export default clientSandboxSesPlugin;

// --- The host building blocks, re-exported so a runtime/Worker shell can drive them directly --------
export { createSesClientSandbox } from "./sandbox.js";
export type {
  SesClientSandbox,
  SesClientSandboxOptions,
} from "./sandbox.js";
export {
  runInSes,
  runClearedInSes,
  ensureLockdown,
  isLockedDown,
  SES_BOUNDARY,
  DEFAULT_SES_LIMITS,
  __resetLockdownFlagForTest,
} from "./host.js";
export type {
  SesRunResult,
  SesRunOutcome,
  SesRunOptions,
} from "./host.js";
