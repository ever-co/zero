/**
 * @ever-zero/plugin-sandbox-vercel · index.ts — the Vercel Sandbox server execution host (026 FR-005).
 *
 * §58.2 / Appendix F / FR-005. This plugin provides the SERVER-sandbox `ServerSandbox` backend — an
 * ephemeral Vercel Sandbox Firecracker microVM — behind the token {@link ServerSandboxVercelRef}
 * (`ever.sandbox.vercel`), selected by token in ever.yml, NOT build-wired (Constitution P8, P9). It
 * runs a `GatePass`'d artifact in an egress-firewalled microVM with a hard timeout, torn down after the
 * run — the recommended host for build steps, data transforms, and the eval harness.
 *
 * The `ServerSandbox` SEAM is owned by `@ever-zero/core` (`policy/sandbox.ts`); this plugin IMPLEMENTS it
 * (it does not redefine it) by wrapping `@vercel/sandbox`, and is SWAPPABLE: the creds-free default is
 * @ever-zero/core's bounded `node:vm` sandbox, and this microVM backend is selected ONLY when its dependency
 * is installed + provisioned (`VERCEL_TOKEN` + `VERCEL_TEAM_ID` + `VERCEL_PROJECT_ID`). Absent creds the
 * seam reports typed-pending (throws {@link import("@ever-zero/core").SandboxNotProvisionedError}) so the
 * caller degrades — it never fakes a run (NFR-005, FR-005). `definePlugin` keeps the entry WORK-FREE at
 * import (FR-020) — the `@vercel/sandbox` SDK loads lazily on the first provisioned run.
 */

import { definePlugin, defineToken, SandboxProviderRef, type ProviderRef, type PluginContext } from "@ever-zero/plugin";
import type { ServerSandbox } from "@ever-zero/core";
import { createVercelSandboxProvider, createVercelServerSandbox } from "./host.js";

/**
 * The provider token the `@ever-zero/plugin-sandbox-vercel` plugin binds its {@link ServerSandbox} behind.
 * The placement runtime resolves THIS ref (token-selected, never a string, never a vendor wire at the
 * call site — NFR-005) when the server-sandbox tier is selected and the microVM backend is provisioned.
 * Distinct from the ever.yml capability token.
 */
export const ServerSandboxVercelRef: ProviderRef<ServerSandbox> = defineToken<ServerSandbox>(
  "ever.sandbox.vercel",
);

/** The capability token this plugin provides — selected by token in ever.yml (P8/P9). */
export const SERVER_SANDBOX_VERCEL_TOKEN = "ever.sandbox.vercel" as const;

/**
 * The `@ever-zero/plugin-sandbox-vercel` plugin. A `definePlugin` value (typed identity — no work at import,
 * FR-020). `provides` binds the Vercel Sandbox {@link ServerSandbox} behind {@link ServerSandboxVercelRef};
 * the kernel constructs the adapter once at boot when the token is selected (the `@vercel/sandbox` SDK
 * loads lazily on the first provisioned run). Live runs require creds; absent them the host reports
 * typed-pending and the caller degrades to the bounded `node:vm` default.
 */
export const sandboxVercelPlugin = definePlugin({
  name: "@ever-zero/plugin-sandbox-vercel",
  provides: [
    { ref: SandboxProviderRef, impl: () => createVercelSandboxProvider() },
    {
      ref: ServerSandboxVercelRef,
      // Factory over the PluginContext — constructed once at boot (singleton lifetime). The default
      // `command` runs a benign liveness probe; a deployment threads the cleared artifact's run command.
      impl: (_ctx: PluginContext): ServerSandbox => createVercelServerSandbox(),
    },
  ],
});

export default sandboxVercelPlugin;

// --- The host building blocks, re-exported so a runtime/eval harness can drive them directly --------
export { createVercelSandboxProvider, createVercelServerSandbox, VERCEL_SANDBOX_BACKEND } from "./host.js";
export type {
  VercelServerSandboxOptions,
  VercelSandboxApi,
  VercelSandboxHandle,
} from "./host.js";
export { toNetworkPolicy, permitsEgress } from "./network-policy.js";
export {
  resolveVercelCredentials,
  missingVercelCredentials,
  isVercelSandboxProvisioned,
  VERCEL_CRED_ENV,
} from "./credentials.js";
export type { VercelSandboxCredentials } from "./credentials.js";
