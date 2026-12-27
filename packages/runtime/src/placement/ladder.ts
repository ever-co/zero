/**
 * The placement ladder — most-trusted-boundary-first selection that NEVER downgrades isolation.
 *
 * 026-client-execution-tier, §58.2 / §9.4 / FR-015. When placement is 'client', the ladder maps
 * the profile's `clientExecution` to the REQUIRED client boundary, then checks the detected
 * capabilities can actually instantiate it. The ladder only ever:
 *   - escalates the client boundary UP in trust (worker → worker-quickjs/worker-ses), or
 *   - falls OUT to 'server-edge'.
 * It NEVER runs untrusted code on a weaker boundary (FR-015): if `worker-quickjs` is required but
 * only a plain Worker is available, the decision falls to the server — never `boundary: 'worker'`.
 *
 * Grounding: §9.4 (the client boundary ladder), §58.2 (the three places), FR-015 (no downgrade).
 */

import type {
  ClientBoundary,
  ClientExecution,
  ClientRuntimeCapabilities,
} from './contracts.js';

/** The boundary a given clientExecution level REQUIRES (the trust floor for that level). */
export function requiredBoundary(clientExecution: ClientExecution): ClientBoundary | undefined {
  switch (clientExecution) {
    case 'allow-worker':
      return 'worker';
    case 'allow-worker-quickjs':
      // untrusted code → the QuickJS-in-WASM boundary (zero host capabilities, FR-009).
      return 'worker-quickjs';
    case 'deny':
    default:
      return undefined; // client execution not permitted at all (FR-010)
  }
}

/** The outcome of asking the ladder for a client boundary. */
export type LadderResult =
  | { kind: 'boundary'; boundary: ClientBoundary }
  | { kind: 'fall-to-server' };

/**
 * Resolve the client boundary for a permitted level, given the detected capabilities. Returns the
 * required boundary when the device can instantiate it, else falls to the server — NEVER a weaker
 * client boundary (FR-015). The ladder never downgrades isolation.
 */
export function resolveBoundary(
  clientExecution: ClientExecution,
  caps: ClientRuntimeCapabilities,
): LadderResult {
  const required = requiredBoundary(clientExecution);
  if (!required) return { kind: 'fall-to-server' };

  // A Worker is the substrate for EVERY client boundary (§9.4: "the client boundary is a Worker").
  if (!caps.worker) return { kind: 'fall-to-server' };

  if (required === 'worker') {
    return { kind: 'boundary', boundary: 'worker' };
  }

  // `worker-quickjs` requires the QuickJS-WASM boundary to instantiate. Absent WASM support the
  // ladder MUST fall to the server — never silently downgrade to a plain Worker (FR-015).
  if (required === 'worker-quickjs') {
    if (!canInstantiateQuickJs(caps)) return { kind: 'fall-to-server' };
    return { kind: 'boundary', boundary: 'worker-quickjs' };
  }

  // worker-ses is the in-realm OCap escalation; treated as available wherever a Worker is.
  // defense-in-depth: `requiredBoundary` only ever returns 'worker', 'worker-quickjs', or undefined
  // for the current `ClientExecution` enum, so `required` is never 'worker-ses' here. This arm guards
  // a FUTURE enum level (e.g. an `allow-worker-ses`) so adding it can never silently fall to the
  // server; it is unreachable by any present input.
  /* v8 ignore next 3 */
  if (required === 'worker-ses') {
    return { kind: 'boundary', boundary: 'worker-ses' };
  }

  // unreachable exhaustive fallback: every value `requiredBoundary` can return is handled above
  // (undefined → fall-to-server, worker → boundary, worker-quickjs → boundary/fall), so control never
  // reaches this final return for any current input. Kept as the safe default if a new boundary is added.
  /* v8 ignore next */
  return { kind: 'fall-to-server' };
}

/**
 * Whether the device can instantiate the QuickJS-in-WASM guest. The host boundary is a Worker (the
 * caller already verified `caps.worker`); the guest additionally needs WASM. We now honor the
 * OPTIONAL `caps.wasm` cap — aligned with the kit (kit-html/src/policy/placement.ts, FR-024) and the
 * spec — so an explicit `wasm: false` (memory pressure / blocked WASM) falls the request to the
 * server rather than running it on a plain Worker (FR-015). The cap is tri-state:
 *   - `wasm === false` ⇒ cannot instantiate → fall to the server (NEVER a plain Worker downgrade);
 *   - `wasm === true`  ⇒ can instantiate;
 *   - `wasm` OMITTED   ⇒ assumed available — preserves the prior behavior exactly (the client-sandbox
 *      plugin's instantiation stays the authoritative run-time check; an absent cap is not a block).
 * We DO NOT require webgpu/webllm here (those gate the client MODEL path, not the sandbox).
 */
function canInstantiateQuickJs(caps: ClientRuntimeCapabilities): boolean {
  // The Worker boundary is the host (already checked by the caller). WASM availability gates the
  // guest: an EXPLICIT `false` short-circuits to the server; omitted is assumed available (prior
  // behavior, byte-for-byte). The plugin refuses at run time if WASM is truly missing → surfaces as
  // `capability-unavailable` at decide-time, the same fall-to-server outcome.
  return caps.worker && caps.wasm !== false;
}
