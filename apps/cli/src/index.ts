/**
 * `0` (apps/cli) — the `0` binary: conventional verbs (oclif) + the teaching commands + the Ink
 * agentic console. See Ever_Framework_Design.pdf §38–§40, §70, §71.
 *
 * This module is the LIBRARY surface (the `exports["."]` entry): it re-exports the typed command
 * surface, the base-command contracts, the kernel bridge, the journal/ever.yml helpers, and the
 * console contracts so tests and embedders can drive `0` programmatically. The executable
 * entrypoint is `bin/run.ts` (the oclif runner), not this file.
 *
 * The `0` binary carries NO model vendor: every teaching/loop/why intent reaches the model through
 * the resolved `AgentProvider` (@ever-zero/core) the kernel handed the runtime (Principle 8 / §75.3).
 */

// --- The command surface (the machine-checkable verb catalog) ---
export { COMMAND_SURFACE, findVerb } from "./command-surface.js";
export type {
  Register,
  SideEffectClass,
  TeachingDestination,
  VerbArg,
  VerbFlag,
  VerbSpec,
  VerbResult,
  JournalEntry,
  LoopBudget,
  LoopStop,
} from "./contracts.js";

// --- The one-shot + teaching command base contracts ---
export { EverCommand, TeachingEverCommand } from "./base-command.js";
export type { ProposedDiff } from "./base-command.js";

// --- Two-register dispatch + the repo-context gate ---
export { decideBareBranch } from "./dispatch.js";
export type { BareBranch } from "./dispatch.js";
export { resolveRepoContext } from "./repo-context.js";
export type { RepoContext, DirState, DetectedApp } from "./repo-context.js";

// --- Kernel/runtime bridge: boot + resolved CommandContext ---
export { makeContext } from "./kernel-bridge.js";
export type { CommandContext, BootOptions } from "./kernel-bridge.js";

// --- Provenance: the cross-platform operator-identity resolver (FR-016, FR-024) ---
export { resolveAuthor, UNKNOWN_AUTHOR } from "./author.js";

// --- Short-name → package-name mapping shared by `0 add` and `0 remove` (§70.4) ---
export { resolvePluginPackage, PLUGIN_PACKAGE_PREFIX } from "./package-name.js";

// --- Teaching projection: lower a resolved Output to the data-repo file(s) it lands in (§38.1) ---
export {
  projectTeaching,
  planToText,
  outputToText,
  projectionSlug,
} from "./projection.js";
export type { ProjectedFile } from "./projection.js";

// --- The creds-free LOCAL Git data-plane the teaching verbs commit their projected diff through ---
export { LocalGitProvider, resolveTeachingGit } from "./git-bridge.js";
export type { TeachingGitProvider } from "./git-bridge.js";

// --- The creds-free OFFLINE AgentProvider floor (deterministic, no model/network/credential) ---
export { OfflineAgent, makeOfflineAgent, synthesizeOfflineOutput, intentTextOf } from "./offline-agent.js";

// --- Data-plane helpers: the teaching journal + ever.yml editor ---
export { TeachingJournalStore } from "./journal.js";
export {
  readEverYml,
  writeEverYml,
  withPlugin,
  withoutPlugin,
  withSecretRef,
} from "./ever-yml.js";
export type { EverYml } from "./ever-yml.js";

// --- Bounded autonomy: the LoopBudget parser + the SHARED budget-dimension gate (G-1) ---
export { parseLoopBudget } from "./loop-budget.js";
export type { BudgetParse, LoopFlagInput } from "./loop-budget.js";
// The loop's half of the SHARED `@ever-zero/core` budget evaluator the trajectory harness also consumes,
// so a `0 loop` over-spend and an `ever e2e` over-spend on the shared dimensions are judged through ONE
// code path and report IDENTICAL `failedDimensions` (FR-017, G-1).
export {
  LOOP_BUDGET_DIMENSIONS,
  evaluateLoopBudget,
  failedLoopDimensions,
  explainLoopBudget,
} from "./loop-budget.js";
export type { LoopActuals, LoopBudgetDimension } from "./loop-budget.js";

// --- The agentic console (feature 006): contracts + launcher + the pieces ---
export type {
  PermissionMode,
  EditTarget,
  RepoEdit,
  AllowRule,
  UserInput,
  Turn,
  TranscriptEntry,
  AgenticConsoleSession,
  SlashCommand,
  SlashRegister,
  SlashSource,
  SlashPermission,
  InspectionResult,
  ConsoleContext,
  SlashDispatch,
  ConsoleTool,
  ConsoleToolKind,
  ConsoleToolSource,
  ToolContext,
} from "./console/contracts.js";
export { BUILTIN_SLASH_COMMANDS } from "./console/contracts.js";
export {
  PermissionGate,
  isCodeShaped,
  isAllowedTarget,
  matchesRule,
  DEFAULT_CODE_EXTENSIONS,
  CODE_EXTENSIONS,
} from "./console/permission.js";
export type { GateDecision, PermissionGateOptions } from "./console/permission.js";
export {
  SlashRegistry,
  createSlashRegistry,
  builtinSlashCommands,
  helpSlashCommand,
  runSlash,
  BuiltinOverrideError,
} from "./console/slash-registry.js";
export type { SlashRunResult } from "./console/slash-registry.js";
export { ToolHost } from "./console/tool-host.js";
export type { ToolHostOptions, GuardedResult, GuardStopReason } from "./console/tool-host.js";
export {
  SessionStore,
  newSession,
  appendTranscript,
  setMode,
  setGoal,
  addAllowRule,
  DEFAULT_COMPACT_KEEP,
  COMPACTION_SUMMARY_MARKER,
  compactTranscript,
  summarizeForCompaction,
  isCompactionSummary,
  isProvenanceEntry,
} from "./console/session.js";
export {
  runTurn,
  gatedToolSet,
  scheduleToolCalls,
  scheduleGatedToolCalls,
  NO_AGENT_NOTICE,
  DEFAULT_KIT_OUTPUT_SCHEMA,
} from "./console/turn-loop.js";
export type { TurnResult, TurnOptions, ConfirmGate, ConfirmRequest, ScheduledCall } from "./console/turn-loop.js";
export {
  initialFooter,
  withPreviewUrl,
  withDeployedUrl,
  withModel,
  withMode,
  withUsage,
  formatFooter,
  RESOLVING_MODEL,
} from "./console/footer-state.js";
export type { FooterState } from "./console/footer-state.js";
export { launchConsole } from "./console/launch.js";
export type { LaunchOptions, ConsoleHandle, SubmitOptions } from "./console/launch.js";
export {
  resolveConsoleSurface,
  builtinConsoleTools,
  readContentTool,
  editGuidanceTool,
  GUIDANCE_PATH,
} from "./console/console-surface.js";
export type { ConsoleSurface, ConsoleSurfaceContext } from "./console/console-surface.js";
export { createPageTool } from "./console/create-page.js";

// --- v2 ops verbs: the immutable-render layer + DeployTarget delegation (034-cli-ops-verbs) ---
export type {
  Environment,
  ImmutableRender,
  RenderTrace,
  InspectReport,
  DeployFlags,
  DeployTargetOps,
  EnvOps,
  ProjectBindingOps,
  OpsVerbResult,
} from "./ops/contracts.js";
export {
  resolveRender,
  renderExists,
  listRenders,
  latestRender,
  RenderNotFoundError,
  EVER_OUTPUT,
} from "./ops/artifact.js";
export {
  ENVIRONMENTS,
  asEnvironment,
  resolveEnvVars,
  resolveModelFor,
  EverYmlEnvOps,
} from "./ops/environments.js";
export {
  LocalDevSecretsProvider,
  loadLocalDevSecrets,
  resolveRefValues,
  secretNameOf,
  SECRET_REF_PREFIX,
} from "./ops/secrets-provider.js";
export {
  DeployOps,
  DeployTargetOpsRef,
  DeployTargetNotProvisionedError,
  renderForDeploy,
  resolveDeployRender,
  mergeHostedSettings,
} from "./ops/deploy-ops.js";
export type {
  DeployOpsDeps,
  DeployRenderSource,
  HostedProjectSettings,
  HostedSettingsSource,
  ProjectBinding,
} from "./ops/deploy-ops.js";
export { planRoutes, scanCollections, planTarget, buildOpPlan, planRenders } from "./ops/plan.js";
export type { OpPlan, PlannedRoute } from "./ops/plan.js";
export { resolveDeployOps } from "./kernel-bridge.js";

// --- `0 pull` LIVE leg: the fetch-backed HostedSettingsSource (loopback fake F6 points it local) ---
export { httpHostedSettings, normalizeHostedSettings, HostedSettingsFetchError } from "./ops/hosted-settings-http.js";
export type { HostedSettingsHttpOptions } from "./ops/hosted-settings-http.js";

// --- `0 shadow` LIVE leg: the creds-free learner that learns an Ever Zero copy from real origin traffic ---
export { learnFromTraffic } from "./ops/shadow-learner.js";
export type { LearnedRoute, ShadowLearnResult, ShadowLearnOptions } from "./ops/shadow-learner.js";

// --- `0 login` LIVE leg: the device/OAuth token exchange against the auth host (loopback fake F6) ---
export { exchangeDeviceCode, runDeviceLogin, DeviceAuthError } from "./ops/device-login.js";
export type { DeviceLoginOptions, DeviceLoginResult, DeviceCodeGrant } from "./ops/device-login.js";

// --- The `0 build` live BAKE seam: deterministic plan + real on-disk Nitro bundle (gap #3, FR-006) ---
export { runBuild } from "./ops/build-op.js";
export type { BuildOpOptions, BuildOpResult } from "./ops/build-op.js";
export {
  bakeArtifact,
  bakeViaDeployNode,
  bakeLocalBundle,
  artifactFromPlan,
  DEPLOY_NODE_MODULE,
} from "./ops/bake-seam.js";
export type {
  BakeFn,
  BakeOutcome,
  BakeArtifact,
  BakedArtifact,
  BakeSeamOptions,
  BakePreset,
  BakeTier0Route,
} from "./ops/bake-seam.js";

// --- v2 console primitives (034-cli-ops-verbs): the authoritative contracts + the modules ---
export type {
  PermissionMode as PermissionModeV2,
  PlanProposal,
  SubAgentDef,
  HookEvent,
  HookDecision,
  HookContext,
  ConsoleHook,
  Profile,
  McpPromptCommand,
  Checkpoint,
  RewindOp,
  MemoryOps,
  SlashCommandSet,
} from "./console/contracts-v2.js";
export {
  FiveModeGate,
  PERMISSION_MODES,
  isPermissionMode,
  PERMISSION_MODE_DESCRIPTIONS,
  describePermissionMode,
  modeCanWrite,
} from "./console/permission/modes.js";
export { buildPlanProposal, proposePlan } from "./console/permission/plan-mode.js";
export type { PlanInput, ProposePlanDeps } from "./console/permission/plan-mode.js";
export { SubAgentRegistry, AgentDefError, agentMayUse } from "./console/agents/registry.js";
export {
  dispatchAgent,
  assertScopedTool,
  assertScopedTools,
  resolveBackground,
} from "./console/agents/dispatch.js";
export type { AgentDispatch, DispatchOptions } from "./console/agents/dispatch.js";
export { HOOK_EVENTS, isHookEvent, hookKey, parseHookKey, HOOK_KEY_PREFIX } from "./console/hooks/events.js";
export { ConsoleHookBridge } from "./console/hooks/bus-bridge.js";
export type { HookableBus } from "./console/hooks/bus-bridge.js";
export {
  resolvePreToolUse,
  moreRestrictive,
  aggregateDecisions,
  DECISION_RANK,
} from "./console/hooks/decision.js";
export type { PreToolOutcome } from "./console/hooks/decision.js";
export {
  loadProfile,
  applyProfile,
  resolveWithProfile,
  looksLikeSecretValue,
  assertSecretsByName,
} from "./console/profiles/resolve.js";
export {
  discoverMcpPrompts,
  mcpSlash,
  parseMcpSlash,
  mcpPromptToSlashCommand,
  registerMcpPrompts,
} from "./console/commands/mcp-prompts.js";
export type { ConnectedMcpServer } from "./console/commands/mcp-prompts.js";
export { CheckpointStore } from "./console/session/rewind.js";
export type { RewindDataPlane, RewindConversationPlane } from "./console/session/rewind.js";
export { v2SlashCommandSet } from "./console/slash-registry.js";

// --- v2 named memory primitive (0 init / 0 memory / 0 validate) ---
export { RepoMemoryOps, detectContradictions } from "./memory-ops.js";

// --- `0 migrate`: the real Detect→Extract→Import→Map→Verify orchestrator (creds-free, 015) ---
export {
  driveMigration,
  extractFields,
  extractRouteContent,
  routeForFile,
  resolveMigrationOut,
  migrateSlug,
  renderToolsDoc,
  renderSchemasDoc,
} from "./migration-orchestrator.js";
export type {
  MigrationSummary,
  MigrationRun,
  MigrateOptions,
  ExtractedSchema,
  ExtractedSkill,
  ExtractedTool,
  ExtractedRoutePage,
  ImportedContentFile,
  CmsSource,
  CmsDecision,
} from "./migration-orchestrator.js";

// --- The migration BENCHMARK: the §24.2 content-parity + latency scorer (R15, 015 FR-017/020) ---
// The REAL `ParityScorer` the migration eval lacked: content parity (content diff + coverage) of the
// migrated Ever Zero output vs the captured original, plus the cold/warm latency comparison (NFR-007).
export {
  scoreContentParity,
  scoreParityCorpus,
  parityCorpusPasses,
  measureLatency,
  factCoverage,
  diffAgreement,
  factTokens,
  PARITY_COVERAGE_WEIGHT,
  MIGRATION_PARITY_BAR_DEFAULT,
} from "./parity-scorer.js";
export type {
  ParityCorpusRoute,
  LatencyProbe,
  OriginLatencyBaseline,
} from "./parity-scorer.js";
export type {
  ContentParityScore,
  LatencyComparison,
  MigrationEvalResult,
} from "./migration-eval-types.js";

// --- The golden eval runner + the migration parity corpus (`0 eval [--migration]`, FR-017/022) ---
export {
  runEvals,
  runMigrationParity,
  loadParityCorpus,
  loadScenarios,
  scoreScenario,
  MIGRATION_EVALS_DIR,
  MIGRATION_PARITY_DIR,
} from "./eval-runner.js";
export type {
  EvalReport,
  EvalScenario,
  EvalScore,
  EvalAssertion,
  EvalCorpus,
  MigrationParityReport,
  ParityManifest,
} from "./eval-runner.js";

// --- `0 content`: the real bulk DATA import + read-only schema validate (creds-free, FR-009) ---
export {
  importContent,
  validateContent,
  parseCsv,
  contentSlug,
  CONTENT_DIR,
} from "./content-ops.js";
export type {
  ContentImportResult,
  ContentImportOptions,
  ContentValidateResult,
  ContentSchemaError,
  ContentFetcher,
  ImportedRecord,
} from "./content-ops.js";

// --- `0 review`: the real Reviewer over local signals → delivery-only proposals (creds-free, FR-022) ---
export {
  driveReview,
  observeSignals,
  DEFAULT_FAITHFULNESS_FLOOR,
  DEFAULT_HOT_SHARE,
} from "./review-driver.js";
export type {
  ReviewRun,
  ImprovementProposal,
  ImprovementAction,
  DeliveryWriteTarget,
  LoopSignals,
} from "./review-driver.js";

// --- `0 status`: the real local status (resolved providers, repo gate, command surface; live env-gated) ---
export { assembleStatus, summarizeSurface } from "./status-ops.js";
export type {
  StatusReport,
  StatusInputs,
  ProvidersStatus,
  SurfaceStatus,
  LiveStatus,
  LiveDeploymentSource,
} from "./status-ops.js";

// --- The 0 CLI plugin: contributes the command surface through the kernel lifecycle ---
export { default as everCliPlugin } from "./plugin.js";

/** Package version marker (pre-alpha). */
export const VERSION = "0.0.0";
