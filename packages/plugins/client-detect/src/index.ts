/**
 * @ever-zero/plugin-client-detect · index.ts — the creds-free client capability probe plugin (026 FR-007).
 *
 * §12.1 / §34 Table 4 / §60 / FR-007 / FR-024. This plugin provides the `ClientRuntimeDetector`
 * backend behind the token {@link ClientRuntimeDetectorRef} (`ever.client-detect`), selected by token
 * in ever.yml — NOT build-wired (Constitution P8, P9). The detector reports the per-request
 * `ClientRuntimeCapabilities` (Worker / WebGPU / WebLLM / Prompt API / Trusted-Types / WASM) the
 * placement decision (`@ever-zero/runtime` `placement/decide.ts`) consults to mark a request client-eligible
 * — or, absent a runtime, to fall back to the server (FR-006).
 *
 * The detector SEAM is owned by `@ever-zero/core` (`policy/runtime-capabilities.ts`); this plugin
 * IMPLEMENTS it (it does not redefine it) and is swappable for any other `ClientRuntimeDetector`
 * (NFR-005). Creds-free + pure: no network, no secrets, no vendor — it reads a mockable EnvironmentView
 * (the real host globals in production, an explicit fixture in tests). `definePlugin` keeps the entry
 * WORK-FREE at import (FR-020) — the detector is constructed lazily by the kernel at boot.
 */

import { definePlugin, defineToken, type ProviderRef, type PluginContext } from "@ever-zero/plugin";
import type { ClientRuntimeDetector } from "@ever-zero/core";
import { createClientRuntimeDetector } from "./detector.js";

/**
 * The provider token the `@ever-zero/plugin-client-detect` plugin binds its {@link ClientRuntimeDetector}
 * behind. The placement runtime resolves THIS ref (token-selected, never a string, never a vendor
 * wire at the call site — NFR-005) to obtain the per-request capability signal. Distinct id from the
 * ever.yml capability token (`ever.client-detect`) — this is the in-process handle the booted plugin
 * publishes.
 */
export const ClientRuntimeDetectorRef: ProviderRef<ClientRuntimeDetector> =
  defineToken<ClientRuntimeDetector>("ever.client-detect");

/** The capability token this plugin provides — selected by token in ever.yml (P8/P9). */
export const CLIENT_DETECT_TOKEN = "ever.client-detect" as const;

/**
 * The `@ever-zero/plugin-client-detect` plugin. A `definePlugin` value (typed identity — no work at import,
 * FR-020). `provides` binds the creds-free {@link createClientRuntimeDetector} backend behind
 * {@link ClientRuntimeDetectorRef}; the kernel constructs it once at boot when the token is selected.
 * The default backend reads the REAL host globals (all-false in Node ⇒ server-side by default, FR-006);
 * a deployment/test threads an explicit EnvironmentView via {@link createClientRuntimeDetector} options.
 */
export const clientDetectPlugin = definePlugin({
  name: "@ever-zero/plugin-client-detect",
  provides: [
    {
      ref: ClientRuntimeDetectorRef,
      // Factory over the PluginContext — constructed once at boot (the kernel's singleton lifetime).
      // Creds-free; reads the live host environment (the production probe). `ctx` is reserved for a
      // future config thread (e.g. a deployment-pinned EnvironmentView); the default reads globals.
      impl: (_ctx: PluginContext): ClientRuntimeDetector => createClientRuntimeDetector(),
    },
  ],
});

export default clientDetectPlugin;

// --- The probe building blocks, re-exported so a runtime/SSR pre-flight can use them directly -------
export {
  createClientRuntimeDetector,
  deriveCapabilities,
  classifyEligibility,
  NO_CLIENT_RUNTIME,
} from "./detector.js";
export type {
  ClientRuntimeDetectorOptions,
  ClientEligibility,
  DetectedCapabilities,
} from "./detector.js";
export { readEnvironment } from "./environment.js";
export type { EnvironmentView, GlobalLike } from "./environment.js";
