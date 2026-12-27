/**
 * @ever-zero/shadow · index.ts — the plugin entry + least-privilege manifest (014-shadow-mode; T041).
 *
 * §24.6 / R1 / FR-015 / contract `ShadowPluginManifest`. Exports the `definePlugin` value
 * (`shadowPlugin`, the default export the kernel discovers), the provided `SHADOW_TOKEN` (`"shadow"`,
 * selected by token in ever.yml — NOT build-wired), and `declaredCapabilities(...)`, which computes
 * the LEAST-PRIVILEGE capability grant from the configured origin: `networkHosts` is EXACTLY the
 * origin host(s) (no wildcard, no undeclared host), `secrets` are referenced BY NAME only (never a
 * value), and `storage` is `"unstorage"` (corpus + parity series; never the data repo — NFR-002).
 *
 * The eight building blocks (proxy-handler / observer / privacy-gate / learner / shadow-renderer /
 * parity-scorer / cutover-controller / storage) are re-exported as named factories. The END-TO-END
 * BOOT SEAM (T043, SHIPPED) is {@link bootShadowLoop} in `boot.ts`: when the `shadow` token is selected
 * it assembles all eight blocks from the origin + injected `AgentProvider`/`RenderEngine`/driver and
 * returns the `config.shadow` the runtime's `createRuntime` threads into `makeShadowHandle` (the shadow
 * request branch in `packages/runtime/src/shadow/branch.ts`, T042) — so the observe→render→score→cut-
 * over loop runs for real rather than only through a hand-wired test. The Agent is reached only through
 * the injected `AgentProvider` (NFR-008) and the render path only through the injected `RenderEngine`
 * (NFR-003); on a cleared cut-over the controller commits confirmed FACTS to `.ever/` via the injected
 * reviewable-commit `GitProvider` (T045/FR-017), never the corpus/render/code (NFR-002).
 */

import { definePlugin, type PluginContext } from "@ever-zero/plugin";
import { ShadowRuntimeRef, createShadowRuntime } from "./runtime-bundle.js";

/** The capability token this plugin provides — selected by token in ever.yml (R1). */
export const SHADOW_TOKEN = "shadow" as const;

/** The six contract interfaces the plugin provides (the `ShadowPluginManifest.provides` list). The
 *  `PrivacyGate` is an internal gate-before-persist, not one of the six SELECTABLE capabilities. */
export const SHADOW_PROVIDES = [
  "ReverseProxyFront",
  "Observer",
  "Learner",
  "ShadowRenderer",
  "ParityScorer",
  "CutoverController",
] as const;

/** Input to {@link declaredCapabilities}: the configured origin URL + the secret names the deployment
 *  references (by name only — never a value embedded here or in ever.yml). */
export interface DeclaredCapabilitiesInput {
  /** The live origin base URL the proxy fronts; its host becomes the SOLE network grant. */
  readonly origin: string;
  /** Secret names the plugin needs (e.g. `ORIGIN_BASIC_AUTH`). Referenced by name only. */
  readonly secrets?: readonly string[];
}

/** The least-privilege capability grant the kernel reads for this plugin (R1, FR-015). */
export interface DeclaredCapabilities {
  /** The six provided contract interfaces. */
  readonly provides: readonly string[];
  /** EXACTLY the origin host(s) — no wildcard, no undeclared host (least privilege). */
  readonly networkHosts: string[];
  /** Secret names only (never values). */
  readonly secrets: string[];
  /** Corpus + parity series persistence; never the data repo (NFR-002). */
  readonly storage: "unstorage";
}

/** Extract the bare host(s) the origin URL resolves to — the only network the plugin may reach. */
function originHosts(origin: string): string[] {
  // The host is the authority WITHOUT the port (the grant is per-host, least privilege); a malformed
  // origin is a configuration error surfaced loudly here rather than as a silent over-broad grant.
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    throw new TypeError(
      `@ever-zero/shadow: declaredCapabilities needs an absolute origin URL to scope networkHosts (got "${origin}").`,
    );
  }
  if (host.length === 0) {
    throw new TypeError(`@ever-zero/shadow: origin "${origin}" has no host to scope the network grant to.`);
  }
  return [host];
}

/**
 * Compute the plugin's least-privilege capability grant from the configured origin (R1, FR-015).
 * `networkHosts` is scoped to EXACTLY the origin host(s); `secrets` are passed through by name only;
 * `storage` is `unstorage`. No wildcard host and no secret VALUE ever appears in the result.
 */
export function declaredCapabilities(input: DeclaredCapabilitiesInput): DeclaredCapabilities {
  return {
    provides: [...SHADOW_PROVIDES],
    networkHosts: originHosts(input.origin),
    secrets: [...(input.secrets ?? [])],
    storage: "unstorage",
  };
}

/**
 * The `@ever-zero/shadow` plugin. A `definePlugin` value (typed identity — no work at import time, FR-020).
 * The token-selected capabilities are declared via {@link declaredCapabilities} from the configured
 * origin at boot.
 *
 * `provides` binds the token-resolvable {@link ShadowRuntimeRef} bundle — the durable per-tenant
 * `ShadowStorage` + a `CutoverController` factory the `0 shadow` verbs resolve from the booted registry
 * (T044/T043; NFR-008 — token-resolved, no string lookup, no direct vendor wire at the call site). The
 * factory is a creds-free in-memory bundle by default (a deployment threads a durable unstorage driver);
 * `definePlugin` keeps it WORK-FREE at import (the bundle is constructed lazily by the kernel at boot,
 * only when the `shadow` token is selected, FR-020). The proxy/observer/learner/renderer/scorer hot-path
 * providers stay assembled at the runtime seam (config.shadow, T042); this ref is the CLI-surface seam.
 */
export const shadowPlugin = definePlugin({
  name: "@ever-zero/shadow",
  // Token-selected (R1): the kernel resolves this plugin by `token:"shadow"` in ever.yml, not by a
  // build wire. The ShadowRuntime bundle is bound behind ShadowRuntimeRef so the `0 shadow` verbs
  // resolve the booted plugin's durable store from `ctx.resolved` (T044). The `impl` is a factory over
  // the PluginContext — constructed once at boot (the kernel's singleton lifetime), creds-free by
  // default. (`ctx` is reserved for a future durable-driver thread; the default bundle is in-memory.)
  provides: [{ ref: ShadowRuntimeRef, impl: (_ctx: PluginContext) => createShadowRuntime() }],
});

export default shadowPlugin;

// --- The eight building blocks, re-exported so the runtime seam can assemble the loop --------------
export { createShadowStorage } from "./storage.js";
export type { ShadowStorage, ShadowStorageOptions } from "./storage.js";
export { createPrivacyGate } from "./privacy-gate.js";
export type { PrivacyGateOptions } from "./privacy-gate.js";
export { createObserver } from "./observer.js";
export type { ObserverOptions } from "./observer.js";
export { createProxyHandler } from "./proxy-handler.js";
export type { ProxyHandlerOptions } from "./proxy-handler.js";
export { createLearner } from "./learner.js";
export type { LearnerOptions } from "./learner.js";
export { createShadowRenderer } from "./shadow-renderer.js";
export type { ShadowRendererOptions } from "./shadow-renderer.js";
export { createParityScorer } from "./parity-scorer.js";
export type { ParityScorerOptions } from "./parity-scorer.js";
export { createCutoverController } from "./cutover-controller.js";
export type {
  CutoverControllerOptions,
  FactsCommitter,
  ConfirmedRouteFacts,
  ShadowCutoverControllerExt,
} from "./cutover-controller.js";

// --- The end-to-end boot seam that assembles the loop (T043) — the LIVE `config.shadow` producer ---
export { bootShadowLoop } from "./boot.js";
export type { BootShadowLoopInput, BootedShadowLoop, ShadowLoopConfig } from "./boot.js";

// --- The token-resolvable shadow runtime bundle (the `0 shadow` CLI-surface seam; T044/T043) ---------
export {
  ShadowRuntimeRef,
  createShadowRuntime,
  DEFAULT_SHADOW_TENANT,
} from "./runtime-bundle.js";
export type { ShadowRuntime, ShadowRuntimeOptions } from "./runtime-bundle.js";

// --- The runtime Zod validation sketches (mirror the @ever-zero/core/shadow contract 1:1) --------------
export {
  zRequestResponsePair,
  zUpstreamCall,
  zParityScore,
  zCutoverBar,
  zCutover,
  zVisitorClassRef,
  zRouteKind,
  zRouteState,
  zBodyKind,
} from "./schemas.js";
