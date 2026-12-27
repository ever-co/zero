/**
 * ClientRuntimeCapabilities — the per-request signal that marks a request client-eligible.
 * @ever-zero/core · packages/core/src/policy/runtime-capabilities.ts
 *
 * Feature 026-client-execution-tier (§12.1, §34, §60). The client tier "activates only when … a
 * client runtime (WebGPU / WebLLM or the browser Prompt API) is detected; otherwise the request
 * falls back to the edge." Re-detected PER render (a runtime can disappear mid-session). The
 * detector itself is a SWAPPABLE seam (NFR-005); the concrete probe plugin is
 * `@ever-zero/plugin-client-detect` (out of scope here).
 *
 * Interface-only, vendor-free.
 */

import type { PlacementRequest } from "./placement.js";

/**
 * The detected per-request signal (§12.1, §34 Table 4). For the EXECUTION path `worker` is
 * required; for the CLIENT MODEL path, one of `webgpu+webllm` or `promptApi` is additionally
 * required (FR-007, FR-014). Absent the opt-in OR the relevant capability, the request falls back
 * to `server-edge` (FR-006).
 */
export interface ClientRuntimeCapabilities {
  /** Web Worker support — the execution boundary (FR-007/008). */
  readonly worker: boolean;
  /** WebGPU present — the client model path (§12.1, §34 Table 4). */
  readonly webgpu: boolean;
  /** WebLLM loadable (§12.1, §34). */
  readonly webllm: boolean;
  /** Browser built-in Prompt API / Gemini Nano (§12.1). */
  readonly promptApi: boolean;
  /**
   * `require-trusted-types-for` enforced (Chromium) — hardening (FR-013). `false` means
   * defense-in-depth LOST, not sandbox lost; the Worker/WASM/SES boundary still governs.
   */
  readonly trustedTypesEnforced: boolean;
}

/** Eligible iff the route opted in AND a runtime is present for the requested path. */
export interface ClientEligible {
  readonly eligible: boolean;
  readonly caps: ClientRuntimeCapabilities;
}

/** Detect a request's client runtime. The detector is a swappable seam (NFR-005). */
export interface ClientRuntimeDetector {
  detect(req: PlacementRequest): ClientRuntimeCapabilities;
}

/**
 * Does this capability set support the client EXECUTION path? A capability-stripped Web Worker is
 * the execution boundary (FR-007/008), so this requires `worker`. Centralises the rule so the
 * decision logic (and conformance) does not re-derive `caps.worker` ad hoc.
 */
export function supportsClientExecution(caps: ClientRuntimeCapabilities): boolean {
  return caps.worker;
}

/**
 * Does this capability set support the in-browser client MODEL path (§12.1, §34 Table 4)? That
 * needs the Worker boundary AND either WebGPU + WebLLM, or the browser Prompt API (FR-007/014).
 * Centralises the rule so callers do not re-derive the disjunction.
 */
export function supportsClientModel(caps: ClientRuntimeCapabilities): boolean {
  return caps.worker && ((caps.webgpu && caps.webllm) || caps.promptApi);
}
