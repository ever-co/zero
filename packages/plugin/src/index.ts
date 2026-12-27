/**
 * @ever-zero/plugin — the base interfaces and helpers every Ever Zero plugin builds on.
 *
 * The kernel (@ever-zero/kernel) LOADS plugins; each plugin authors against THIS package for the
 * `EverPlugin` contract, the typed capability tokens/points, the `Registrar`, and the single
 * `definePlugin` entry point. The token/point definitions are import-only, so referencing a
 * non-existent token is a compile error, never a silent runtime miss (FR-002, FR-020).
 *
 * See Ever_Framework_Design.pdf §31–§32, §73.1–§73.2 and docs/specs/001-plugin-kernel/.
 *
 * NO vendor dependency lives here (CON-001, NFR-001, Constitution Principle 8): only structural
 * types, two phantom-typed token factories, and the work-free `definePlugin` identity helper.
 */

// --- the single typed entry point (value) ---
export { definePlugin } from './define-plugin.js';

// --- token / point factories (values) + their phantom-typed shapes (types) ---
export { defineToken } from './tokens.js';
export { definePoint } from './points.js';
export type { ProviderRef } from './tokens.js';
export type { ExtensionPoint } from './points.js';
// --- token-id convention helpers (advisory; do NOT change which ids are accepted) ---
export { TOKEN_ID_PATTERN, isConventionalTokenId } from './tokens.js';

// --- known provider refs (values; one wins per ref, §32) ---
export {
  AgentProviderRef,
  AgentRuntimeRef,
  AuthProviderRef,
  CacheProviderRef,
  // the COSMETIC `ever.channel` mirror of the 038 single-winner inbound-channel seam (FR-002)
  ChannelProviderRef,
  DataSourceRef,
  // the READ-FIRST deployments history seam (049): list/get + optional current/promote/rollback
  DeploymentsProviderRef,
  DeployTargetRef,
  // the 052 Domains capability (add-existing/verify/attach; token `ever.domains`)
  DomainsProviderRef,
  // the 055 durable-execution seam (one DurableExecutionProvider wins; token `ever.durable-execution`)
  DurableExecutionProviderRef,
  GitProviderRef,
  GovernanceProviderRef,
  // the 050 read-first logs seam: one LogsProvider wins, resolved once at boot (FR-011/FR-020)
  LogsProviderRef,
  MaterializationProviderRef,
  ProjectLayoutRef,
  // the 051 secrets backend seam (one SecretsProvider wins; token `ever.secrets`, FR-002/FR-005)
  SecretsProviderRef,
  // the 054 ACTIVE server-sandbox provider seam (one SandboxProvider wins; token `ever.sandbox`)
  SandboxProviderRef,
  RenderEngineRef,
  // the 019 dashboard render-engine seam: one DashboardNode projector wins (token `ever.dashboard-render`)
  DashboardRenderEngineRef,
  TransformerRef,
} from './tokens.js';

// --- known extension points (values; all contributions accumulate, §32) ---
export {
  CommandPoint,
  MiddlewarePoint,
  ObservabilityPoint,
  ProtocolPoint,
  RenderKitPoint,
  // agentic-primitive contribution points (027): Skills + Tools join the render loop (§16b)
  SkillPoint,
  ToolPoint,
  // inbound-channel KIND contribution point (038): transport shapes accumulate, all run (FR-003)
  ChannelKindPoint,
  // dashboard UI-surface contribution point (048): pages accumulate after built-ins (FR-003)
  UiSurfacePoint,
} from './points.js';

// --- the plugin shape + lifecycle types ---
export type {
  EverPlugin,
  Lifetime,
  LifecycleHooks,
  Mode,
  ProviderRegistration,
} from './types.js';

// --- the registrar handed to register(reg) ---
export type { ContributionAccumulator, Registrar } from './registrar.js';

// --- the read-only manifest (package.json "ever"), parseable without execution ---
export type { EverManifest, ResourceNeeds } from './manifest.js';

// --- capability + ambient context interfaces (re-exported for authoring) ---
// `AgentProvider` + the rich `DeployTarget` socket already live in @ever-zero/core (./capabilities imports
// + re-exports them). The REMAINING capability/context shapes are still local placeholders pending the
// "kernel ↔ core import direction" decision (plan.md D8) — see the DEFERRED marker in ./capabilities.
// (The agentic 027 + placement 026 shapes DID land in core and now re-export from there — ./agentic,
// ./placement.)
export type {
  AgentProvider,
  AuthProvider,
  BootContext,
  BuildCtx,
  CacheProvider,
  // the 038 inbound-channel seam contract + its kind item type (re-exported from @ever-zero/core)
  ChannelProvider,
  ChannelKind,
  CommandContribution,
  Config,
  // the 049 deployments read seam item types (self-contained; no CLI import)
  CurrentDeploymentPointer,
  DataSource,
  DeployCtx,
  DeploymentEnvironment,
  DeploymentListFilter,
  DeploymentRecord,
  DeploymentsProvider,
  DeploymentStatus,
  DeployTarget,
  // the 052 Domains capability + entity/seam types (re-exported from @ever-zero/core)
  DnsResolver,
  Domain,
  DomainAddOptions,
  DomainAttachmentMirror,
  DomainVerificationChallenge,
  DomainVerificationMethod,
  DomainVerificationStatus,
  DomainsProvider,
  DomainsProviderOptions,
  // the 055 durable-execution seam contract + its job/handle/channel shapes (re-exported from @ever-zero/core)
  DurableChannel,
  DurableEndedReason,
  DurableExecutionProvider,
  DurableJobHandle,
  DurableJobKind,
  DurableJobSpec,
  DurableJobState,
  DurableMessage,
  DurableRunnerToken,
  Env,
  Event,
  GitProvider,
  // the 050 logs seam contract + its entry/query shapes (re-exported from @ever-zero/core)
  LogsProvider,
  LogEntry,
  LogQuery,
  LogEvent,
  MaterializationProvider,
  MiddlewareContribution,
  ModelBinding,
  ObservabilityContribution,
  PluginContext,
  ProtocolContribution,
  RenderEngine,
  RenderKitContribution,
  RepoBinding,
  ResolveCtx,
  RuntimeProvider,
  // the 051 secrets backend capability + scope/meta/descriptor shapes (self-contained; no kernel import)
  SecretsDescriptor,
  SecretsEnvironment,
  SecretsMeta,
  SecretsProvider,
  SecretsScope,
  Server,
  SetupCtx,
  Transformer,
  // the 048 dashboard UI-surface contribution item types (self-contained; no plugin-ui import)
  UiSurfaceContribution,
  UiSurfacePage,
  UiSurfacePageContext,
} from './capabilities.js';

// --- agentic primitives a plugin contributes (027-agentic-primitives, §16b) ---------
// Skills / Memory / Tools + the four-field GenOpts extension; the runner that EXECUTES the loop lives
// in 007. M0 resolved in ./agentic: the shape-compatible item types now re-export from
// @ever-zero/core (SkillRef/ToolDef/MemoryStore/StopCondition/StepDirective/SkillContribution/Prompt/…);
// the variance-diverging `ToolSet`/`ToolContribution`/`LoopOpts`/`ToolLoop`, the open-index
// `Output`/`Delta`, and the plugin-only `AgenticGenOpts` stay local (each annotated with the reason).
export type {
  // Skills (§16b.1)
  SkillManifest,
  SkillBody,
  BundledResource,
  DisclosureLevel,
  SkillRef,
  // Memory (§16b.2)
  MemoryStore,
  MemoryBackend,
  // Tools (§16b.3)
  ToolSource,
  ToolDef,
  ToolSet,
  // Tool loop / budget (§9.1, §16b.3)
  StopCondition,
  StepContext,
  StepDirective,
  PrepareStep,
  LoopOpts,
  ToolLoop,
  // GenOpts extension (E.3 Listing 12) + contribution item types (FR-017)
  AgenticGenOpts,
  SkillContribution,
  ToolContribution,
  // ambient render types (mirrored from @ever-zero/core; vendor-free)
  Prompt,
  Output,
  Delta,
  ModelRef,
} from './agentic.js';
// definePlugin-friendly authoring helpers + StopCondition builders (vendor-free, do no work).
export {
  defineSkill,
  defineTool,
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  // additive helpers/constants mirroring @ever-zero/core (one spec, not forked — Principle 12)
  isStopTool,
  isValidSkillName,
  isValidSkillDescription,
  SKILL_NAME_PATTERN,
  SKILL_NAME_MAX,
  SKILL_DESCRIPTION_MAX,
  TOOL_SOURCES,
  DEFAULT_STEP_COUNT,
  defaultStopCondition,
} from './agentic.js';
// The Standard-Schema interface a ToolDef.inputSchema is typed against (re-exported from @ever-zero/core).
export type { StandardSchema } from './schema.js';

// --- execution-placement policy a plugin / route can SET (026-client-execution-tier, §58) ---
// The declarative placement axis over the gate: where cleared output runs (server-edge default /
// server-sandbox / governed client tier — never an iframe). Decision + sandbox hosts live in
// @ever-zero/core + @ever-zero/runtime. M0 resolved in ./placement: the shape-compatible unions/floor
// now re-export from @ever-zero/core (ExecutionPlacement/ClientBoundary/ClientExecution/ExecutionProfileName/
// ServerSandboxJob/PlacementFloor/ClientRuntimeCapabilities); `PlacementOptIn`/`PlacementPolicy`/
// `PlacementReason` stay local (core's shapes diverge — each annotated with the reason).
export type {
  ExecutionPlacement,
  ClientBoundary,
  ClientExecution,
  ExecutionProfileName,
  PlacementFloor,
  PlacementPolicy,
  PlacementOptIn,
  ServerSandboxJob,
  PlacementReason,
  ClientRuntimeCapabilities,
} from './placement.js';
export {
  definePlacementOptIn,
  definePlacementPolicy,
  PLACEMENT_FLOOR,
  DEFAULT_EXECUTION_PLACEMENT,
  // additive runtime mirrors of the placement unions (for validation + tooling)
  EXECUTION_PLACEMENTS,
  PLACEMENT_OPT_IN_TARGETS,
  CLIENT_BOUNDARIES,
  CLIENT_EXECUTIONS,
  EXECUTION_PROFILE_NAMES,
} from './placement.js';

/** Package version marker (kept for parity with sibling @ever-zero/* packages). */
export const VERSION = '0.0.0';
