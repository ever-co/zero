/**
 * @ever-zero/plugin-sandbox-agentos · index.ts — the AgentOS server-sandbox backend plugin
 * (054-server-sandbox-providers FR-003/FR-004/FR-007/FR-008/FR-017, NFR-002/NFR-003/NFR-008).
 *
 * §58.2 / Appendix F. This plugin provides the ACTIVE SERVER-SANDBOX provider — a `SandboxProvider`
 * over the AgentOS in-process VM kernel (rivet-dev/agentos, Apache-2.0) — behind the 054 token
 * {@link SandboxProviderRef} (`ever.sandbox`), selected by `ever.yml` `sandbox: agentos`, NOT
 * build-wired (Constitution P8, P9). It ALSO binds the constructed host behind the per-backend
 * token {@link ServerSandboxAgentosRef} (`ever.sandbox.agentos`), mirroring
 * `@ever-zero/plugin-sandbox-vercel`'s `ServerSandboxVercelRef` EXACTLY — the two tokens COEXIST
 * (FR-004): the active-provider ref selects the winning FACTORY; the per-backend ref keeps
 * resolving the host directly.
 *
 * The `ServerSandbox`/`SandboxProvider` SEAMS are owned by `@ever-zero/core` (`policy/sandbox.ts`);
 * this plugin IMPLEMENTS them (it does not redefine them). OSS OPT-IN, NEVER A DEFAULT (FR-007,
 * NFR-003 — OSS-only-defaults): `node:vm` stays the LOCKED default; this backend runs ONLY when
 * installed + selected. Absent the `@rivet-dev/agentos-core` SDK (self-hosted) or the managed
 * host/BY-NAME token (managed), the seam reports typed-pending (throws
 * `SandboxNotProvisionedError`) so the caller degrades to `node:vm` — it never fakes a run and
 * never attempts an install. `definePlugin` keeps the entry WORK-FREE at import; the SDK loads
 * lazily on the first provisioned run (NFR-008).
 */

import { definePlugin, defineToken, SandboxProviderRef, type ProviderRef, type PluginContext } from "@ever-zero/plugin";
import type { ServerSandbox } from "@ever-zero/core";
import { createAgentosSandboxProvider, createAgentosServerSandbox } from "./host.js";

/**
 * The per-backend provider token this plugin binds its constructed {@link ServerSandbox} behind —
 * `ProviderRef<ServerSandbox>`, minted IDENTICALLY to sandbox-vercel's `ServerSandboxVercelRef`
 * (and DISTINCT from the active-provider `SandboxProviderRef: ProviderRef<SandboxProvider>`).
 * The two coexist (FR-004).
 */
export const ServerSandboxAgentosRef: ProviderRef<ServerSandbox> = defineToken<ServerSandbox>(
  "ever.sandbox.agentos",
);

/**
 * The `@ever-zero/plugin-sandbox-agentos` plugin. A `definePlugin` value (typed identity — no work at
 * import). `provides` binds (a) the AgentOS `SandboxProvider` FACTORY behind the 054
 * active-provider ref `ever.sandbox` — the winner `resolve-sandbox.ts` threads the heal loop's
 * cleared-artifact accessor into via the provider's `withClearedJs` seam (contract I12) — and
 * (b) the constructed host behind the per-backend `ever.sandbox.agentos` ref. Both are
 * constructed once at boot when selected; the SDK loads lazily on the first provisioned run.
 */
export const sandboxAgentosPlugin = definePlugin({
  name: "@ever-zero/plugin-sandbox-agentos",
  provides: [
    {
      ref: SandboxProviderRef,
      // Factory over the PluginContext — constructed once at boot (singleton lifetime). The boot
      // resolver threads `clearedJs` through `withClearedJs`; a deployment may also select the
      // managed mode via plugin options (host + BY-NAME token), never a secret value.
      impl: (_ctx: PluginContext) => createAgentosSandboxProvider(),
    },
    {
      ref: ServerSandboxAgentosRef,
      // The per-backend host — the sandbox-vercel precedent: the placement runtime resolves THIS
      // ref directly when the AgentOS backend is driven without the active-provider factory.
      impl: (_ctx: PluginContext): ServerSandbox => createAgentosServerSandbox(),
    },
  ],
});

export default sandboxAgentosPlugin;

// --- The host building blocks, re-exported so a runtime/eval harness can drive them directly ----
export {
  createAgentosServerSandbox,
  createAgentosSandboxProvider,
  AGENTOS_SANDBOX_BACKEND,
} from "./host.js";
export type {
  AgentosMode,
  AgentosSandboxOptions,
  AgentosSandboxProvider,
  AgentosSecretsResolver,
  AgentosSession,
  AgentosVm,
} from "./host.js";
export { toAgentosAllowlist, permitsAgentosEgress } from "./network-policy.js";
export { toAgentosLimits } from "./limits.js";
export type { AgentosKernelLimits } from "./limits.js";
export {
  AGENTOS_MANAGED_TOKEN_NAME,
  AGENTOS_MANIFEST,
  AGENTOS_SANDBOX_DESCRIPTOR,
  AGENTOS_SELECTION_ID,
  SERVER_SANDBOX_AGENTOS_TOKEN_ID,
} from "./manifest.js";
export type { AgentosSandboxDescriptor } from "./manifest.js";
