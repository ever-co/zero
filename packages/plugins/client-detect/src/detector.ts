/**
 * The client capability probe — derives ClientRuntimeCapabilities from an EnvironmentView (026 FR-007).
 * @ever-zero/plugin-client-detect · src/detector.ts
 *
 * Design anchors: §12.1 (capability detection + server fallback), §34 Table 4 (the
 * in-browser inference backend family — WebLLM / WebGPU / Prompt API), §60 ("the client can be a
 * tier"). FR-007: "Capability detection MUST mark a request client-eligible based on observed runtime
 * capabilities — Web Worker support for execution, and (for the client model path) WebGPU / WebLLM
 * availability or the browser's built-in Prompt API — and the placement decision MUST consult this
 * signal." FR-024: an explicit WASM-instantiation signal feeds the `allow-worker-quickjs` ladder.
 *
 * This IMPLEMENTS the `@ever-zero/core` `ClientRuntimeDetector` seam (NFR-005) — it does NOT redefine it.
 * It is the creds-free, deterministic backend the placement runtime consumes through that seam. Pure:
 * same EnvironmentView ⇒ same capabilities, no side effects, no network, no vendor.
 */

import type {
  ClientRuntimeCapabilities,
  ClientRuntimeDetector,
  PlacementRequest,
} from "@ever-zero/core";
import { supportsClientExecution, supportsClientModel } from "@ever-zero/core";
import type { EnvironmentView } from "./environment.js";
import { readEnvironment } from "./environment.js";

/**
 * The detected capability set: `@ever-zero/core`'s {@link ClientRuntimeCapabilities} PLUS the optional
 * WASM-instantiation signal (FR-024). Core's base shape intentionally omits `wasm` (it is the minimal
 * stable seam); the runtime mirror (`@ever-zero/runtime` `placement/contracts.ts`) and the kit
 * (`@ever-zero/plugin-kit-html` `policy/placement.ts`) BOTH carry an optional `wasm?: boolean`, and this
 * probe agrees with them (NFR-008) so a route requiring `allow-worker-quickjs` on a device that
 * reports `wasm: false` falls down the ladder rather than assuming availability (FR-015/024).
 *
 * It is a STRUCTURAL SUPERSET of the core shape (one added optional field), so a `DetectedCapabilities`
 * is assignable wherever a `ClientRuntimeCapabilities` is required — the detector still satisfies the
 * core `ClientRuntimeDetector` seam exactly, while callers that understand `wasm` can read it.
 */
export interface DetectedCapabilities extends ClientRuntimeCapabilities {
  /**
   * Whether the device can instantiate a WASM module (the QuickJS-in-WASM boundary, §9.4). TRI-STATE
   * (FR-024): `true`/`false` are both meaningful (a `false` short-circuits the QuickJS path to the
   * server); OMITTED ⇒ "could not observe" ⇒ assumed available (the client-sandbox plugin's
   * instantiation stays the authoritative run-time check).
   */
  readonly wasm?: boolean;
}

/**
 * The all-false capability set — the SAFE default returned for a server request or any environment
 * with no client runtime (FR-006: "absent … a detected runtime, the request MUST be served
 * server-side"). Frozen so a caller cannot mutate the shared default.
 *
 * NOTE: `@ever-zero/core`'s `ClientRuntimeCapabilities` requires the five base flags; `wasm` is optional
 * (FR-024). We OMIT `wasm` here so the all-false default matches the core base shape exactly; the
 * probe sets `wasm` explicitly when an EnvironmentView reports WebAssembly.
 */
export const NO_CLIENT_RUNTIME: ClientRuntimeCapabilities = Object.freeze({
  worker: false,
  webgpu: false,
  webllm: false,
  promptApi: false,
  trustedTypesEnforced: false,
});

/**
 * Derive {@link ClientRuntimeCapabilities} from a (mockable) {@link EnvironmentView} (FR-007). This is
 * the pure heart of the probe — no I/O, no globals, deterministic. The mapping is presence-only and
 * conservative (an absent capability reads as `false`):
 *  - `worker`               ← `hasWorker` (the execution boundary, FR-007/008);
 *  - `webgpu`               ← `hasWebGpu` (client model path, §12.1/§34);
 *  - `webllm`               ← `hasWebLlm` (client model path, §12.1/§34);
 *  - `promptApi`            ← `hasPromptApi` (browser built-in model, §12.1);
 *  - `trustedTypesEnforced` ← `trustedTypesEnforced` (hardening defense-in-depth, FR-013);
 *  - `wasm`                 ← `hasWebAssembly` (the QuickJS-WASM guest signal, FR-024) — only attached
 *      when the view carries an explicit boolean, so an environment that cannot report WASM omits it
 *      (omitted ⇒ "assumed available; the plugin's instantiation is the authoritative check", per the
 *      core/runtime contract) rather than asserting a false negative.
 */
export function deriveCapabilities(env: EnvironmentView): DetectedCapabilities {
  const base: ClientRuntimeCapabilities = {
    worker: env.hasWorker === true,
    webgpu: env.hasWebGpu === true,
    webllm: env.hasWebLlm === true,
    promptApi: env.hasPromptApi === true,
    trustedTypesEnforced: env.trustedTypesEnforced === true,
  };
  // Attach the optional WASM signal ONLY when the view expresses it (tri-state, FR-024): `true`/`false`
  // are both meaningful (a `false` short-circuits the QuickJS path to the server); `undefined` means
  // "could not observe" and is left off so the ladder treats WASM as assumed-available.
  if (env.hasWebAssembly !== undefined) {
    return { ...base, wasm: env.hasWebAssembly };
  }
  return base;
}

/** Eligibility split the same way `@ever-zero/runtime`'s `classify` does, over the detected caps. */
export interface ClientEligibility {
  /** The EXECUTION path needs a Worker (the boundary substrate, FR-007/008). */
  readonly executionEligible: boolean;
  /** The client MODEL path needs (WebGPU + WebLLM) OR the Prompt API (§12.1, FR-014). */
  readonly modelEligible: boolean;
  readonly caps: DetectedCapabilities;
}

/**
 * Classify a capability set into the two client-path eligibilities (FR-007/014), reusing `@ever-zero/core`'s
 * own `supportsClientExecution` / `supportsClientModel` predicates so the rule is NOT re-derived here
 * (single source of truth — the core seam owns the disjunction). Accepts the detected (or core) shape.
 */
export function classifyEligibility(caps: DetectedCapabilities): ClientEligibility {
  return {
    executionEligible: supportsClientExecution(caps),
    modelEligible: supportsClientModel(caps),
    caps,
  };
}

/** Options for {@link createClientRuntimeDetector}. */
export interface ClientRuntimeDetectorOptions {
  /**
   * The environment view the detector reads. DEFAULT: read the REAL host globals via
   * {@link readEnvironment} (the production path — all-false in Node). A test or an SSR pre-flight
   * passes an explicit {@link EnvironmentView} (or a per-request function) for determinism.
   */
  readonly env?: EnvironmentView | ((req: PlacementRequest) => EnvironmentView);
}

/**
 * Create the creds-free {@link ClientRuntimeDetector} backend (FR-007). It satisfies the `@ever-zero/core`
 * seam: `detect(req)` returns the per-request {@link ClientRuntimeCapabilities} the placement decision
 * consults. Re-detected PER call (a runtime can disappear mid-session — §12.1 edge case), so a caller
 * that passes a per-request `env` function gets a fresh read each time.
 *
 * The `req` argument is part of the seam (the detector MAY vary detection by route/client); the default
 * probe is request-INVARIANT (it reads the host once per call) — it accepts `req` to satisfy the
 * interface and to let an `env` function key off it. With no `env` configured it reads the live host;
 * on a server that yields {@link NO_CLIENT_RUNTIME}, so an un-wired deployment is server-side by default.
 */
export function createClientRuntimeDetector(
  options: ClientRuntimeDetectorOptions = {},
): ClientRuntimeDetector {
  const { env } = options;
  return {
    detect(req: PlacementRequest): DetectedCapabilities {
      const view: EnvironmentView =
        typeof env === "function" ? env(req) : env ?? readEnvironment();
      return deriveCapabilities(view);
    },
  };
}
