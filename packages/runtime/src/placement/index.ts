/**
 * Placement — the post-gate "WHERE does cleared output run" axis (026-client-execution-tier).
 *
 * Barrel for the placement decision the runtime makes AFTER the §58 gate clears: server-edge
 * (default) → Vercel Sandbox microVM → governed client tier (Worker → QuickJS-WASM/SES). The
 * decision logic lives here; the contract shapes mirror @ever-zero/core's placement seam (M0); the
 * sandbox/detector backends are plugins. See ./contracts.ts for the M0 note.
 */

export type {
  GatePass,
  Host,
  ExecutionPlacement,
  ClientBoundary,
  ClientExecution,
  ExecutionProfileName,
  PlacementFloor,
  PlacementProfile,
  ClientRuntimeCapabilities,
  ClientRuntimeDetector,
  PlacementRequest,
  PlacementOptIn,
  OnUnenforceableTrustedTypes,
  ServerSandboxJob,
  PlacementReason,
  PlacementDecision,
  PlacementDecider,
  ServerSandbox,
  ServerSandboxResult,
  ServerSandboxBackend,
  ClientSandbox,
  PlacementEvent,
} from './contracts.js';
export {
  PLACEMENT_FLOOR,
  asGatePass,
  DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES,
  // OSS-only-defaults: the LOCKED `node:vm` default + the commercial-opt-in set/guard (mirror of core).
  DEFAULT_SERVER_SANDBOX_BACKEND,
  COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS,
  isCommercialOptInBackend,
} from './contracts.js';

export { decide, createPlacementDecider, type PlacementDeciderDeps } from './decide.js';
export { requiredBoundary, resolveBoundary, type LadderResult } from './ladder.js';
export {
  detectClientEligibility,
  classify,
  NO_CLIENT_RUNTIME,
  type ClientEligible,
} from './detect.js';
export { fallbackToServer, isRefusal, type PlacementEventSink } from './fallback.js';
// The PRODUCTION server-sandbox execute call site: run a `server-sandbox` decision through the
// boot-resolved provider via the kernel degrade policy (054 FR-002/FR-003; Acceptance Scenario 3).
export {
  executeServerSandboxDecision,
  NotAServerSandboxPlacementError,
  type ExecuteServerSandboxInit,
} from './execute-server-sandbox.js';
