/**
 * `@ever-zero/core` policy seam — the §58 policy-before-execution gate (016) + the placement axis (026).
 * @ever-zero/core · packages/core/src/policy/index.ts
 *
 * The gate (016-policy-gate) is the pre-compile, pre-execution checkpoint: NOTHING executes — any
 * tier, any placement — until it clears (Constitution P6). The placement axis
 * (026-client-execution-tier) is the post-gate decision of WHERE cleared output runs: server-edge
 * (default) → server-sandbox (Firecracker microVM) → governed client tier (Worker → QuickJS-WASM /
 * SES, NEVER an iframe). The placement decision is made ONLY over a `GatePass` (FR-002).
 *
 * Vendor-free: no `@vercel/sandbox`, no `quickjs-emscripten`, no `ses`, no Oxc — the
 * concrete sandbox/detector backends and the gate implementation are plugins (CON-001, NFR-005).
 *
 * NOTE: the FULL 016 gate surface (banned patterns, allowlists, budgets, SRI manifests, GateEvent)
 * is owned by feature 016 and lands here when 016 is implemented; `./gate.ts` currently carries the
 * MINIMAL stable subset (Host/Sri/SafetyProfile/GateResult/GatePass) the placement axis builds on.
 */

// --- The §58 gate seam (016-policy-gate, minimal stable subset) --------------
export type {
  PolicyGate,
  GateResult,
  GatePass,
  GateReject,
  RejectReason,
  GeneratedCode,
  GateContext,
  SafetyProfile,
  ProfileName,
  AbsoluteFloor,
  SriManifest,
  PinnedDep,
  Host,
  Sri,
} from "./gate.js";
export { isGatePass, isGateReject, makeSri, makeHost } from "./gate.js";

// --- The REAL default §58 gate impl (016): creds-free static analysis --------
export type { BannedRule, GatePolicy, DefaultPolicyGateOptions } from "./gate-default.js";
export {
  createDefaultPolicyGate,
  analyzeSource,
  resolveGatePolicy,
  buildSriManifest,
  computeSri,
  resolveInstalledVersion,
  packageNameOf,
  UNRESOLVED_VERSION,
  stripNonCode,
  stripComments,
  extractModuleSpecifiers,
  extractHosts,
  DEFAULT_BANNED_RULES,
  DEFAULT_GATE_POLICIES,
} from "./gate-default.js";

// --- The REAL default bounded sandbox (026 §9.4 / §58.2): node:vm + timeout ---
export type { BoundedSandboxOptions } from "./sandbox-default.js";
export {
  createDefaultServerSandbox,
  createDefaultSandboxProvider,
  runBounded,
  isBoundedSandboxAvailable,
  SandboxNotProvisionedError,
} from "./sandbox-default.js";

// --- The SafetyProfile placement delta (026 §58) -----------------------------
export type {
  ClientExecution,
  ExecutionProfileName,
  PlacementFloor,
  SafetyProfilePlacementDelta,
  PlacementSafetyProfile,
  PlacementProfileInvariants,
  ProfileCapability,
} from "./profile.js";
export {
  PLACEMENT_FLOOR,
  EXECUTION_PROFILE_NAMES,
  DEFAULT_PROFILE_GRANTS,
  DEFAULT_PROFILE_NAME,
  grantsCapability,
} from "./profile.js";

// --- The placement decision (026 §58.2) --------------------------------------
export type {
  ExecutionPlacement,
  ClientBoundary,
  PlacementProfile,
  PlacementOptIn,
  PlacementRequest,
  PlacementReason,
  PlacementDecision,
  PlacementDecider,
  ClientModelTier,
  PlacementEvent,
  TrustedTypesFallback,
  TrustedTypesFallbackResult,
} from "./placement.js";
export {
  EXECUTION_PLACEMENTS,
  CLIENT_BOUNDARIES,
  isClientPlacement,
  isWellFormedPlacement,
  TT_UNENFORCEABLE_MARKER,
  defaultTrustedTypesFallback,
  resolveTrustedTypesFallback,
} from "./placement.js";

// --- Per-request capability detection (026 §12.1) ----------------------------
export type {
  ClientRuntimeCapabilities,
  ClientEligible,
  ClientRuntimeDetector,
} from "./runtime-capabilities.js";
export { supportsClientExecution, supportsClientModel } from "./runtime-capabilities.js";

// --- The sandbox host seams (026 §58.2 / §9.4) -------------------------------
export type {
  ServerSandbox,
  ServerSandboxResult,
  ServerSandboxJob,
  ServerSandboxBackend,
  SandboxLimits,
  SandboxProvider,
  ClientSandbox,
} from "./sandbox.js";
export {
  DEFAULT_SERVER_SANDBOX_BACKEND,
  COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS,
  isCommercialOptInBackend,
} from "./sandbox.js";
