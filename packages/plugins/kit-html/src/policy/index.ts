/**
 * Policy-gate barrel (feature 016). The pre-compile guard the kit ships: profiles + static
 * checks + SRI pinning + the total `gate()`.
 */

export type {
  AbsoluteFloor,
  BannedPatternSet,
  BannedRule,
  Budget,
  GateContext,
  GateEvent,
  GatePass,
  GateReject,
  GateResult,
  GeneratedCode,
  Host,
  ModuleAllowlist,
  NetworkAllowlist,
  PinnedDep,
  PolicyGate,
  ProfileName,
  RejectReason,
  SafetyProfile,
  SpendCap,
  SpendSignal,
  Sri,
  SriManifest,
  Untrusted,
} from "./types.js";
export { asHost, asSri } from "./types.js";

export {
  ABSOLUTE_FLOOR,
  BALANCED,
  PROFILES,
  STRICT,
  TRUSTED,
  assertMonotone,
  resolveProfile,
  // Placement-extended profiles (026): default-deny client execution (FR-010).
  BALANCED_PLACEMENT,
  PLACEMENT_PROFILES,
  STRICT_PLACEMENT,
  TRUSTED_PLACEMENT,
  assertPlacementInvariants,
  resolvePlacementProfile,
} from "./profiles.js";

// Governed client-side execution tier — the placement axis (016 + 026).
export {
  PLACEMENT_FLOOR,
  DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES,
  createPlacementDecider,
  // SandboxProvider seam (NFR-005 RESOLVED): the LOCKED OSS default server-sandbox backend (node:vm).
  DEFAULT_SERVER_SANDBOX_BACKEND,
  // Declarative `policy.placement` config (FR-020): site-level default + per-route override.
  PlacementConfigError,
  loadPlacementConfig,
  // Per-route declarative `execution:` opt-in (FR-018/FR-019/FR-020).
  loadRoutePlacement,
  resolvePlacementOnUnenforceableTrustedTypes,
} from "./placement.js";
export type {
  ClientBoundary,
  ClientExecution,
  ClientRuntimeCapabilities,
  ClientRuntimeDetector,
  ClientSandbox,
  ExecutionPlacement,
  ExecutionProfileName,
  LoadedPlacementConfig,
  LoadedRoutePlacement,
  OnUnenforceableTrustedTypes,
  PlacementDecider,
  PlacementDecision,
  PlacementEvent,
  PlacementEventSink,
  PlacementFloor,
  PlacementOptIn,
  PlacementOptions,
  PlacementProfile,
  PlacementReason,
  PlacementRequest,
  // SandboxProvider seam (NFR-005 RESOLVED) + the expanded ServerSandbox contract.
  SandboxLimits,
  SandboxProvider,
  ServerSandbox,
  ServerSandboxBackend,
  ServerSandboxJob,
  ServerSandboxResult,
} from "./placement.js";

export {
  analyze,
  estimateNodeCount,
  extractHosts,
  extractImports,
  importRoot,
  redactStringsAndComments,
  type AnalyzeOptions,
  type BannedMatcherSpec,
  type Finding,
} from "./analyze.js";

// AST-based §58 banned-pattern analyzer (the M2 precision default; regex stays the fallback).
export {
  analyzeBannedAst,
  resolveAstEngine,
  resetAstEngineForTest,
  setAstEngineForTest,
  setOxcModuleForTest,
  type AstAnalysisOutcome,
  type AstBannedFinding,
  type AstEngine,
} from "./ast-analyze.js";

export {
  DEFAULT_SRI_ALGORITHM,
  buildManifest,
  computeSri,
  emptyManifest,
  isSri,
  pinDep,
  sriAlgorithm,
  verifyDep,
  type ResolvedDep,
  type SriAlgorithm,
} from "./sri.js";

export { createPolicyGate, type GateEventSink, type GateOptions } from "./gate.js";
