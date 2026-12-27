/**
 * Client-runtime capability detection wiring (026, §12.1, §34, §60, FR-007).
 *
 * The client tier "activates only when … a client runtime (WebGPU / WebLLM or the browser Prompt
 * API) is detected; otherwise the request falls back to the edge" (§12.1). This module CONSUMES
 * the `ClientRuntimeDetector` seam (the concrete probes ship in @ever-zero/plugin-client-detect) and
 * derives whether a request is client-eligible. Re-detected per render — a runtime can disappear
 * mid-session (edge case).
 *
 * Grounding: §12.1 (capability detection + server fallback), §34 Table 4 (in-browser backends).
 */

import type {
  ClientRuntimeCapabilities,
  ClientRuntimeDetector,
  PlacementRequest,
} from './contracts.js';

/** Eligibility for the two client paths (execution vs the client model path). */
export interface ClientEligible {
  /** the EXECUTION path needs a Worker (the boundary substrate, FR-007/008). */
  executionEligible: boolean;
  /** the client MODEL path additionally needs (webgpu+webllm) OR promptApi (§12.1, FR-014). */
  modelEligible: boolean;
  caps: ClientRuntimeCapabilities;
}

/** The all-false capabilities used when no detector is wired (absent runtime → server, FR-006). */
export const NO_CLIENT_RUNTIME: ClientRuntimeCapabilities = {
  worker: false,
  webgpu: false,
  webllm: false,
  promptApi: false,
  trustedTypesEnforced: false,
};

/**
 * Detect a request's client runtime via the seam, then classify eligibility. With no detector the
 * request is NOT client-eligible (the request falls back to the edge, FR-006).
 */
export function detectClientEligibility(
  req: PlacementRequest,
  detector?: ClientRuntimeDetector,
): ClientEligible {
  const caps = detector ? detector.detect(req) : NO_CLIENT_RUNTIME;
  return classify(caps);
}

/** Classify capabilities into the two client-path eligibilities (§12.1, FR-007/014). */
export function classify(caps: ClientRuntimeCapabilities): ClientEligible {
  const executionEligible = caps.worker; // a Worker is the execution boundary (FR-007/008)
  const modelEligible = (caps.webgpu && caps.webllm) || caps.promptApi; // §12.1, FR-014
  return { executionEligible, modelEligible, caps };
}
