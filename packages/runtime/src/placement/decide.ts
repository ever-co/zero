/**
 * The placement decision (026, §58.2 / §9.4 / §12.1) — WHERE cleared output runs.
 *
 * `decide(cleared, profile, caps, req)`:
 *   - accepts ONLY a `GatePass` (FR-002, NFR-002) — there is no overload over un-cleared output;
 *   - defaults to 'server-edge' (FR-004);
 *   - routes a heavy server job (build/transform/eval) to 'server-sandbox' (FR-005);
 *   - selects 'client' ONLY when clientExecution !== 'deny' ∧ the required exec-profile is in
 *     allowedExecutionProfiles ∧ a client runtime is detected (FR-006/010/011);
 *   - when the client is eligible but Trusted Types CANNOT be enforced, defaults to a SERVER
 *     fallback (FR-021) — never running governed client code without the enforcement guarantee —
 *     unless the route opts into 'proceed' via ever.yml (placement.onUnenforceableTrustedTypes);
 *   - delegates the boundary choice to the ladder (escalate up / fall to server, never downgrade —
 *     FR-015) and the downgrade path to fallback (server-edge + PlacementEvent — FR-012/016).
 *
 * Placement changes WHERE projection runs, never WHAT it produces — determinism is preserved
 * across placement (FR-019, P3): the same (intent, data-version, seed) projects identically on
 * 'server-edge' and 'client'.
 *
 * Grounding: §58.2, §9.4, §12.1; FR-001..019; Constitution P3/P6/P8.
 */

import { detectClientEligibility } from './detect.js';
import { fallbackToServer, type PlacementEventSink } from './fallback.js';
import { resolveBoundary } from './ladder.js';
import { DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES } from './contracts.js';
import type {
  ClientRuntimeCapabilities,
  ClientRuntimeDetector,
  GatePass,
  PlacementDecider,
  PlacementDecision,
  PlacementProfile,
  PlacementRequest,
} from './contracts.js';

/** Wiring for the decider — the detector seam + the placement-event sink (both optional). */
export interface PlacementDeciderDeps {
  detector?: ClientRuntimeDetector;
  emit?: PlacementEventSink;
}

/**
 * Decide the placement for one gate-cleared output. The signature accepts a `GatePass` ONLY — a
 * `GateReject` or raw output is not assignable (FR-002, NFR-002). `caps` may be passed directly
 * (e.g. from the request) or detected via the seam if a detector is wired.
 */
export function decide(
  cleared: GatePass,
  profile: PlacementProfile,
  caps: ClientRuntimeCapabilities,
  req: PlacementRequest,
  deps: PlacementDeciderDeps = {},
): PlacementDecision {
  // (1) Heavy server-side work runs in the ephemeral Firecracker microVM, not the client (FR-005).
  if (req.job) {
    return { placement: 'server-sandbox', reason: 'heavy-server-run', cleared };
  }

  // (2) The route must opt in to the client tier; absent the opt-in, the default is the server.
  const optedIn = req.optIn.placement === 'client' || req.optIn.placement === 'auto';
  if (!optedIn) {
    return { placement: 'server-edge', reason: 'default-server', cleared };
  }

  // (3) Default profiles deny client execution (FR-010) — a refusal, resolved to the server.
  if (profile.clientExecution === 'deny') {
    return fallbackToServer(cleared, 'denied-by-profile', req, deps.emit);
  }

  // (4) The cleared output's required execution profile MUST be allowlisted (FR-011).
  if (!profile.allowedExecutionProfiles.includes(cleared.requiredProfile)) {
    return fallbackToServer(cleared, 'profile-not-allowlisted', req, deps.emit);
  }

  // (5) A client runtime must be detected for the EXECUTION path (a Worker, FR-006/007).
  const detected = deps.detector ? detectClientEligibility(req, deps.detector) : { caps, ...classifyInline(caps) };
  if (!detected.executionEligible) {
    return fallbackToServer(cleared, 'no-runtime-detected', req, deps.emit);
  }

  // (6) Resolve the boundary up the ladder; on a missing boundary fall to the server, NEVER a
  //     weaker client boundary (FR-015).
  const ladder = resolveBoundary(profile.clientExecution, detected.caps);
  if (ladder.kind === 'fall-to-server') {
    return fallbackToServer(cleared, 'capability-unavailable', req, deps.emit);
  }

  // (7) Trusted Types is defense-in-depth, not the sandbox (FR-013): the Worker/WASM/SES boundary
  //     and the gate-before-execution floor still govern regardless. But the governance
  //     (FR-021) is that when Trusted Types CANNOT be enforced we do NOT run governed client code
  //     without the enforcement guarantee — the DEFAULT is to fall back to the server. A route MAY
  //     opt into 'proceed' via ever.yml (placement.onUnenforceableTrustedTypes), which keeps
  //     execution on the boundary alone. The opt-in is read per-request; absent it the default
  //     ('server-fallback') resolves to the server and emits 'trusted-types-unenforceable' (a
  //     downgrade, not a refusal — the profile permitted the client tier).
  if (!detected.caps.trustedTypesEnforced) {
    const onUnenforceable = req.optIn.onUnenforceableTrustedTypes ?? DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES;
    if (onUnenforceable === 'server-fallback') {
      return fallbackToServer(cleared, 'trusted-types-unenforceable', req, deps.emit);
    }
    // 'proceed' — the route explicitly accepts the Worker/WASM/SES boundary without TT hardening.
  }

  return { placement: 'client', boundary: ladder.boundary, reason: 'client-eligible', cleared };
}

/** Inline classifier for the directly-passed caps path (mirrors detect.classify). */
function classifyInline(caps: ClientRuntimeCapabilities): { executionEligible: boolean; modelEligible: boolean } {
  return {
    executionEligible: caps.worker,
    modelEligible: (caps.webgpu && caps.webllm) || caps.promptApi,
  };
}

/** Construct a `PlacementDecider` bound to its detector/sink (the seam impl, FR-001). */
export function createPlacementDecider(deps: PlacementDeciderDeps = {}): PlacementDecider {
  return {
    decide(cleared: GatePass, profile: PlacementProfile, caps: ClientRuntimeCapabilities, req: PlacementRequest) {
      return decide(cleared, profile, caps, req, deps);
    },
  };
}
