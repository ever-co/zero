/**
 * @ever-zero/core — the seam contracts (Agent / Grounding / optional Decode), the structured
 * `Output` result shape, `SourceRef`, the Standard-Schema description layer, the `Untrusted<T>`
 * brand, the capability tokens, the data-repo conventions, the render-time AGENTIC PRIMITIVES
 * (Skills / Memory / Tools, §16b), and the POLICY seam (the §58 gate + the client-execution
 * placement axis, §58.2 / §9.4).
 *
 * The core primitive is the AGENT, not a bare model (the model is one swappable field). The render
 * Agent gains three OPTIONAL, GATED primitives — Skills, Memory, and Tool-calling — surfaced as
 * `GenOpts` fields (`skills?`/`memory?`/`tools?`/`stopWhen?`); `generate()`/`stream()` may run a
 * bounded tool loop, not only emit a tree. Grounding stays a SEPARATE seam (RAG out of the Agent
 * contract). Decode is an OPTIONAL lower seam local Agent adapters wrap. Execution is governed: the
 * §58 gate clears every access/output, and the placement axis decides WHERE cleared output runs
 * (server-edge → server-sandbox → governed client tier; never an iframe).
 *
 * This package imports NO model SDK / agent framework / retrieval engine / decode engine / sandbox
 * runtime — only the Standard-Schema *interface* (vendored as types) and `@ever-zero/plugin`'s token
 * factory (peer). See Ever_Framework_Design.pdf §12/§16/§16b/§30/§34/§58/§58.2/§9.4/§72.2/§75.3,
 * Appendix E.3.
 */

// --- Shared primitives -------------------------------------------------------
export type { Untrusted } from "./untrusted.js";
export { brandUntrusted, unwrap, isUntrusted, mapUntrusted } from "./untrusted.js";

export type {
  StandardSchema,
  StandardSchemaV1,
  StandardSchemaProps,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaSuccess,
  StandardSchemaFailure,
  InferInput,
  InferOutput,
} from "./schema/standard-schema.js";
export {
  isSchemaSuccess,
  isSchemaFailure,
  getSchemaVendor,
  isStandardSchema,
  validate,
  validateSync,
} from "./schema/standard-schema.js";

// --- Agent seam --------------------------------------------------------------
export type { AgentProvider, Prompt, StructuredPrompt, GenOpts, ModelStep, ModelStepPlan, PlanModelStep } from "./agent/agent-provider.js";
export { bindTokenWindow, type TokenWindow } from "./agent/context-window.js";
export type { ModelRef, StructuredModelRef } from "./agent/model-field.js";
export {
  isStructuredModelRef,
  isModelRef,
  modelRefToString,
  parseModelRef,
} from "./agent/model-field.js";

export type { Output, OutputPayload, Delta, PlanNode } from "./agent/output.js";
export {
  makeOutput,
  partial,
  toolCall,
  final,
  isFinal,
  isPartial,
  isToolCall,
  isDelta,
  isPlanNode,
  isOutputPayload,
} from "./agent/output.js";

// --- Grounding seam ----------------------------------------------------------
export type { GroundingProvider } from "./grounding/grounding-provider.js";
export { canEmbed } from "./grounding/grounding-provider.js";
export type { SourceRef, SourceRefPayload, Json, Vector } from "./grounding/source-ref.js";
export { makeSourceRef, isVector, isSourceRefPayload } from "./grounding/source-ref.js";

// --- Decode seam (optional) --------------------------------------------------
export type { DecodeBackend } from "./decode/decode-backend.js";
export type {
  Grammar,
  Token,
  GrammarCarrier,
  JsonSchema,
  JsonSchemaType,
  Json as GrammarJson,
} from "./decode/grammar.js";
export {
  grammarFromSchema,
  grammarFromJsonSchema,
  jsonSchemaToGbnf,
  gbnfOf,
  isJsonSchema,
} from "./decode/grammar.js";

// --- Deploy seam: the rich DeployTarget provider socket (010-deploy-targets, §65.3) ----------
// The core-owned, vendor-free contract `DeployTargetRef` selects (one target wins per env, §32).
// `@ever-zero/plugin` re-exports `DeployTarget` from here so `DeployTargetRef` is `ProviderRef<DeployTarget>`.
export type {
  DeployTarget,
  DeployContext,
  DeployResult,
  DeployProvisioning,
  NotProvisionedReason,
  DeployGuards,
  TierMapping,
  CacheDriverChoice,
  DeployPreset,
  HostResourceNeeds,
  PrebakedRoute,
  BuildArtifact,
  TrafficRow,
  TrafficSummary,
  TrafficIngestAdapter,
  SecretsResolver,
} from "./deploy/deploy-target.js";

// --- Domains seam: add-existing domains + DNS-challenge verification (052-domains) -----------
// The core-owned, vendor-free capability `DomainsProviderRef` (token `ever.domains`, minted in
// @ever-zero/plugin) selects — ORTHOGONAL to `DeployTarget` (ownership ≠ host-packaging, NFR-003).
// Add-existing-only by construction: no register/purchase/transfer exists (FR-017). The verify leg
// sits behind the injectable `DnsResolver` seam (`nodeDnsResolver()` default, a fake in tests) and
// NEVER fabricates `verified` (FR-006/FR-014, Principle 5). `createLocalDomainsProvider` is the
// creds-free OSS default `@ever-zero/plugin-ui` binds as `provides[DomainsProviderRef]` (FR-018).
export type {
  Domain,
  DomainAddOptions,
  DomainVerificationChallenge,
  DomainVerificationMethod,
  DomainVerificationStatus,
  DomainAttachmentMirror,
  DomainsProvider,
  DomainsProviderOptions,
  DnsResolver,
  DomainOperationReason,
  ChallengeCheckResult,
  LocalDomainsProvider,
  LocalDomainsProviderOptions,
} from "./domains/index.js";
export {
  DOMAINS_PROVIDER_TOKEN_ID,
  nodeDnsResolver,
  DomainOperationError,
  DnsResolutionFault,
  isDnsResolutionFault,
  normalizeDomainName,
  isValidDomainName,
  checkChallenge,
  createLocalDomainsProvider,
  hasDomainsSnapshot,
} from "./domains/index.js";

// --- Capability + contribution + lifecycle-context surface (D8) --------------
// The LOOSE structural shapes the typed capability tokens (`@ever-zero/plugin`'s `tokens.ts`) and the
// lifecycle hooks (`@ever-zero/plugin` / `@ever-zero/kernel` `types.ts`) point at. Relocated here from
// `@ever-zero/plugin`'s `capabilities.ts` per plan.md D8 — @ever-zero/core is their canonical owner (§31/§32);
// `@ever-zero/plugin` re-exports them, so every consumer name is unchanged. Vendor-free, no kernel edge.
export type {
  // capability interfaces (one ProviderRef each, §32 Table 15)
  GitProvider,
  Transformer,
  RenderEngine,
  CacheProvider,
  AuthProvider,
  DataSource,
  // contribution item interfaces (one ExtensionPoint each, §32 Table 15)
  ProtocolContribution,
  RenderKitContribution,
  MiddlewareContribution,
  ObservabilityContribution,
  CommandContribution,
  // ambient config + lifecycle-context types (§31 Listing 14)
  Config,
  Env,
  BootContext,
  PluginContext,
  ResolveCtx,
  RepoBinding,
  ModelBinding,
  SetupCtx,
  Server,
  BuildCtx,
  DeployCtx,
  Event,
} from "./lifecycle/index.js";

// --- Budget seam: the ONE shared budget-ceiling evaluator (§76.5 / §76.1, G-1) ----
// The vendor-free `actual <= ceiling` evaluator over a NAMED dimension set that BOTH bounded-autonomy
// callers consume — the CLI autonomous loop (apps/cli) and the CLI-trajectory harness (apps/e2e) —
// so a cap hit produces IDENTICAL `failedDimensions` output wherever it happens. Each caller keeps
// its own dimension table; this owns the comparison + roll-up + explanation.
export type {
  BudgetLine,
  BudgetBreakdown,
  BudgetDimensionSpec,
  BudgetDimensions,
} from "./budget/index.js";
export {
  evaluateBudget as evaluateBudgetDimensions,
  budgetPass as budgetDimensionsPass,
  failedDimensions as failedBudgetDimensions,
  explainBudget as explainBudgetDimensions,
  withinBudget as withinBudgetDimensions,
} from "./budget/index.js";

// --- Runtime seam: the PRIMARY runtime attachment point (035-runtime-provider) ----------------
// The vendor-free `RuntimeProvider`/`AgentRuntime` contract (lifecycle + `requestFacet()` →
// `AgentProvider` + optional honest sessions/channels/schedules facets + the materialization
// hand-off), the always-present native default (`createNativeRuntime`), and the pure
// `runtimeArtifactStatus` helper. `AgentProvider` is the runtime's REQUEST-PATH FACET (FR-002),
// NOT the attachment point. The token (`AgentRuntimeRef`/`RuntimeProviderRef`) is exported below
// alongside the existing refs (additive — FR-015).
export type {
  RuntimeProvider,
  AgentRuntime,
  RuntimeHandle,
  RuntimeCtx,
  RuntimeSelection,
  RuntimeNeeds,
  FsGrant,
  SpanSink,
  ChannelFacet,
  ChannelDescriptor,
  InboundVerb,
  ScheduleFacet,
  ScheduleDescriptor,
  RuntimeCapabilities,
  CapabilityState,
  Session,
  SessionFacet,
  ArtifactTarget,
  RequiredArtifact,
  RequiredArtifactsManifest,
  RuntimeArtifactStatus,
} from "./runtime/index.js";
export {
  createNativeRuntime,
  runtimeArtifactStatus,
  notProvided as runtimeCapabilityNotProvided,
  provided as runtimeCapabilityProvided,
} from "./runtime/index.js";

export {
  applicationDataName, applicationValue, ApplicationDataError,
  type ApplicationDataAccess, type ApplicationDataPolicy, type ApplicationDataReader,
  type ApplicationDataItem, type ApplicationValue,
} from "./runtime/application-data.js";

// --- Materialization seam: the generation layer (037-generation-layer) ------------------------
// The vendor-free KEYSTONE contract a code-shaped guest/export target materializes through:
// `MaterializationProvider` (requiredArtifacts / materialize → `Untrusted<MaterializedArtifact[]>` /
// cacheKey) + `MaterializationTarget` (the registered target's pure `declareManifest` + the step-4
// `validate?` hook), the `ArtifactDescriptor` work-list unit + fact shapes, the `MaterializeKey`
// cache key, the layered `EvalGate`/`EvalVerdict` (clears NOTHING by itself — the policy gate clears
// the brand), and the `Provenance` audit record `0 why` reads. Output is BORN `Untrusted`. Built
// over the REAL core primitives (`Untrusted`, `AgentProvider`/`GenOpts`, `StandardSchema`); imports
// NO guest-runtime / model SDK / vendor (CON-001). The token (`MaterializationProviderRef`) lives in
// @ever-zero/plugin; the engine in @ever-zero/runtime. DISTINCT from the 035 `RequiredArtifactsManifest`
// hand-off above — both coexist, a guest bridges them later (additive — FR-001/FR-002/FR-004/FR-022).
export type {
  MaterializationProvider,
  MaterializationTarget,
  ResolvedTool,
  MaterializeGenOpts,
  GenerateTypedTool,
  TargetRef,
  GeneratorHint,
  ArtifactKind,
  FactSource,
  FactRef,
  ArtifactDescriptor,
  ArtifactManifest,
  ResolvedLayoutView,
  TargetContext,
  FactEntry,
  FactBundle,
  MaterializedArtifact,
  BuiltArtifact,
  MaterializeKey,
  ComputeDataVersion,
  ValidationReport,
  MaterializeEvalConfig,
  MaterializeConfig,
  RuntimeCodegenConfig,
  GenerationEverConfig,
  EvalPass,
  EvalReject,
  EvalVerdict,
  EvalOpts,
  EvalGate,
  EvalLayer,
  Provenance,
  ValidatorResult,
  FidelityMap,
} from "./materialize/index.js";
export {
  isMaterializationProvider,
  factBundleKey,
  isArtifactDescriptor,
  MissingFactError,
  isEvalPass,
  isEvalReject,
  isProvenance,
} from "./materialize/index.js";

// --- Capability tokens (seam sockets) ----------------------------------------
export {
  AgentProviderRef,
  GroundingProviderRef,
  DecodeBackendRef,
  AgentRuntimeRef,
  RuntimeProviderRef,
  ProjectLayoutRef,
  GovernanceProviderRef,
  ChannelProviderRef,
} from "./tokens.js";
export type { ProviderRef } from "./tokens.js";

// --- Inbound-channel seam (038-channels) -------------------------------------
// The native inbound-messaging seam: ONE `ChannelProvider` wins per environment (selected by
// `ChannelProviderRef`, resolved once at boot), normalizing any delivery into a transport-neutral
// `Untrusted<InboundMessage>`, running an ordered FAIL-CLOSED auth walk, clearing the policy gate,
// and bridging into the UNCHANGED request pipeline; the reply is the SAME structured `Output`.
// Channel KINDS (http | chat-webhook | scheduled — TRANSPORT SHAPES only) accumulate via the
// `ChannelKindPoint` in `@ever-zero/plugin`. The vendored contract `docs/specs/038-channels/contracts/
// channels.ts` is authoritative; native-generic phrasing — no messaging-product / guest-runtime
// name (additive — FR-001..FR-016/CON-001; mirrors the 035/036 seam blocks above).
export type {
  MessagePart,
  ConversationRef,
  InboundMessage,
  SecretName,
  ChannelManifest,
  ChannelPrincipal,
  AuthOutcome,
  AuthStrategy,
  ChannelAuthResult,
  ChannelKindName,
  HttpMethod,
  ChannelReply,
  ChannelKind,
  ChannelBridge,
  ChannelProvider,
  UntrustedInboundMessage,
  ChannelGuards,
} from "./channels/index.js";

// --- Project layout seam (036-agent-layout-recognition) ----------------------
// The ALWAYS-ON native layout-recognition seam: it recognizes the `.ever/` (default), repo-root,
// and (plugin-gated) `agent/` filesystem conventions AS-IS — without moving/renaming/converting any
// file — and resolves PER CONCEPT into a frozen `ProjectLayout` the boot consumes once (before
// model:resolve). `ProjectLayoutRef` is exported above with the other seam tokens; here we export
// the vendored contract surface (the spec copy is authoritative), the closed member lists + the
// strict least-privilege capability, the per-convention path rules, the injected read-only
// `LayoutFsReader` + the pure recognizer/precedence/merge, and the vendored `layout:` JSON-Schema
// (additive — FR-011/FR-014/NFR-002/CON-001; mirrors the 035 runtime-seam block above).
export type {
  Convention,
  Concept,
  LocationSource,
  LayoutBinding,
  ProjectLayout,
  DetectResult,
  DetectOptions,
  LayoutResolver,
  LayoutResolution,
  LayoutValue,
  LayoutOverrides,
  Location as LayoutLocation,
  LayoutEntry,
  ChosenTier,
  LayoutDecision,
  LayoutBindingEvent,
  LayoutResolverCapability,
  LayoutFsReader,
  LayoutFsStat,
  LayoutScan,
  AgentsMdSplit,
} from "./onramp/layout/index.js";
export {
  LAYOUT_CONVENTIONS,
  LAYOUT_CONCEPTS,
  LAYOUT_LOCATION_SOURCES,
  UNION_CONCEPTS,
  isUnionConcept,
  layoutResolverCapability,
  DOTEVER_ROOT,
  conceptPath,
  conceptDefaultPath,
  inferConvention,
  createLayoutResolver,
  applyPrecedence,
  mergeUnion,
  // U3 — the pure precedence/merge/normalize + decision-record + assembler surface.
  decideConcept,
  bindingEvent,
  assembleProjectLayout,
  normalizeOverride,
  splitAgentsMd,
  assemblyOrder,
  layoutSchema,
  layoutSchemaJson,
} from "./onramp/layout/index.js";

// --- Instruction layer (041-agent-instructions) ------------------------------
// The ALWAYS-ON native instruction layer: recognizes the generic instruction-file family
// (identity/rules/duties/framing/fallback + the canonical writable sink `.ever/instructions.md`),
// routes the unified sectioned `AGENTS.md`, and folds the recognized inputs into ONE
// byte-stable `InstructionPreamble` in fixed slot order. PURE / IO-free — it CONSUMES the 036
// `ProjectLayoutRef` for *where* files live and feeds the EXISTING `Prompt`/`AgentProvider` path for
// *who* consumes it; NO new token, NO new kernel seam (CON-001). The vendored contract spec copy is
// authoritative (see ./instructions/contract.ts). Subpath mirror: `@ever-zero/core/instructions`.
export type {
  InstructionRole,
  RecognizedAlias,
  AssemblySlot,
  InstructionScope,
  InstructionFile,
  SectionRoute,
  SectionRoutedBy,
  AgentsSection,
  AgentsDocument,
  AgentsDocumentParser,
  AssemblyInputs,
  PreamblePart,
  InstructionPreamble,
  InstructionAssembler,
} from "./instructions/index.js";
export type {
  RecognizeOptions,
  PrecedenceCandidate,
  PrecedenceInputs,
  PrecedenceResult,
  InstructionPrecedenceEvent,
  SourceChosenEvent,
  DedupEvent,
  AssemblePreambleOptions,
} from "./instructions/index.js";
export {
  BUILTIN_ALIASES,
  ROLE_SLOT,
  CANONICAL_SINK_ROLE,
  AGENT_SECTION_HEADINGS,
  AGENT_FENCE_OPEN,
  AGENT_FENCE_CLOSE,
  TEACHING_TARGET,
  recognizeInstructions,
  parseAgentsDocument,
  createAgentsDocumentParser,
  applyInstructionPrecedence,
  assembleInstructionLayer,
  assembleInstructionPreamble,
  isAgentSection,
  compareBySlot,
  roleForAlias,
  stableHash,
} from "./instructions/index.js";

// --- Data-repo conventions ---------------------------------------------------
export type { DataVersion, DataRepoRef } from "./data-repo.js";
export {
  DATA_REPO_URI_SCHEME,
  DATA_REPO_URI_PREFIX,
  isDataRepoUri,
  dataRepoUri,
  parseDataRepoUri,
  normalizeRepoPath,
  dataRepoProvenance,
} from "./data-repo.js";

// --- Watch decision seam (031) -----------------------------------------------
// The vendor-free TYPE contracts the host-independent data-repo watch decision is expressed over
// (§15.4). Relocated here from @ever-zero/runtime per the decision.ts M0 (they depend only on
// `DataVersion`, which core already owns); the DECISION LOGIC stays in @ever-zero/runtime, which
// re-exports these names so its public surface is unchanged.
export type {
  PushEvent,
  DiffClass,
  StructuralReason,
  DiffClassification,
  RevalidateAction,
  RebakeAction,
  ReRenderAction,
  WatchSecrets,
  RouteDependencyGraph,
} from "./watch.js";

// --- Agentic primitives (027-agentic-primitives §16b) ------------------------
// Skills (§16b.1), Memory (§16b.2), Tool-calling (§16b.3) — the render Agent's three OPTIONAL,
// GATED capabilities. Surfaced on GenOpts as skills?/memory?/tools?/stopWhen? (E.3 Listing 12).
export type {
  SkillRef,
  SkillManifest,
  SkillBody,
  BundledResource,
  DisclosureLevel,
  SkillContribution,
  SkillManifestOk,
  SkillManifestError,
  SkillManifestResult,
  MemoryStore,
  MemoryBackend,
  MemoryOp,
  MemoryRole,
  MemoryScope,
  MemoryLayout,
  ToolDef,
  ToolSet,
  ToolSource,
  ToolContribution,
  McpProtocolPin,
  ToolLoop,
  LoopOpts,
  StopCondition,
  PrepareStep,
  StepContext,
  StepDirective,
  ResolvedToolCall,
  RenderCacheKeyMode,
  BudgetExhaustionBehavior,
  RenderTier,
  PolicyGateHook,
  PrimitiveAccess,
  GateDecision,
} from "./agentic/index.js";
export {
  SKILL_NAME_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_NAME_PATTERN,
  isValidSkillName,
  isValidSkillDescription,
  validateSkillManifest,
  MEMORY_ROLE,
  MEMORY_OPS,
  isMemoryOp,
  MEMORY_ROOT,
  DEFAULT_MEMORY_SCOPE,
  memoryKeyPath,
  DEFAULT_MEMORY_LAYOUT,
  isStopTool,
  isExecutableTool,
  isToolDef,
  DEFAULT_MCP_PROTOCOL_REVISION,
  UNRESOLVED_MCP_REVISION,
  readSdkProtocolRevision,
  resolveMcpProtocolRevision,
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  defaultStopCondition,
  DEFAULT_STEP_COUNT,
  isValidStepCount,
  isStopCondition,
  resolveStopCondition,
  toolIoDigest,
  renderCacheKey,
  defaultRenderCacheKeyMode,
  resolveExhaustionBehavior,
  defaultBudgetExhaustionBehavior,
  highestAffordableTier,
  AFFORDABLE_TIER_LADDER,
  ALLOW_ALL_GATE,
  ALLOW,
  deny,
  isAllowed,
} from "./agentic/index.js";

// --- Policy seam: §58 gate (016) + client-execution placement axis (026) -----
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
  ClientExecution,
  ExecutionProfileName,
  PlacementFloor,
  SafetyProfilePlacementDelta,
  PlacementSafetyProfile,
  PlacementProfileInvariants,
  ProfileCapability,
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
  ClientRuntimeCapabilities,
  ClientEligible,
  ClientRuntimeDetector,
  ServerSandbox,
  ServerSandboxResult,
  ServerSandboxJob,
  ServerSandboxBackend,
  SandboxLimits,
  SandboxProvider,
  ClientSandbox,
  BannedRule,
  GatePolicy,
  DefaultPolicyGateOptions,
  BoundedSandboxOptions,
} from "./policy/index.js";
export {
  isGatePass,
  isGateReject,
  makeSri,
  makeHost,
  PLACEMENT_FLOOR,
  EXECUTION_PROFILE_NAMES,
  DEFAULT_PROFILE_GRANTS,
  DEFAULT_PROFILE_NAME,
  grantsCapability,
  EXECUTION_PLACEMENTS,
  CLIENT_BOUNDARIES,
  isClientPlacement,
  isWellFormedPlacement,
  TT_UNENFORCEABLE_MARKER,
  defaultTrustedTypesFallback,
  resolveTrustedTypesFallback,
  supportsClientExecution,
  supportsClientModel,
  // The REAL default §58 PolicyGate (016) — creds-free deterministic static analysis.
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
  // The REAL default bounded sandbox (026 §9.4 / §58.2) — node:vm + hard timeout + capability guard.
  createDefaultServerSandbox,
  createDefaultSandboxProvider,
  runBounded,
  isBoundedSandboxAvailable,
  SandboxNotProvisionedError,
  DEFAULT_SERVER_SANDBOX_BACKEND,
  COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS,
  isCommercialOptInBackend,
} from "./policy/index.js";

// --- Governance seam: the native risk-tier ENGINE core types (039-risk-tiers) -----------------
// The vendored, PURE governance contract (the spec copy at
// docs/specs/039-risk-tiers/contracts/risk-tier.ts is authoritative): the four ordered tiers + their
// order/default/guard/compare, the gate disposition (no "no-gate" member — the absolute floor is
// unrepresentable, NFR-001) + the five-mode permission-mode default, the coordinated total
// `GovernancePosture`, the fixed `TIER_POSTURE` mapping + the monotonicity invariant
// (`assertTierMonotone`, EXTENDED to the permission-mode axis), the swappable `GovernanceProvider`
// seam + `GovernanceContext`, the `GovernedCapability`/`GovernanceEvent`/`AuditSink` audit record,
// and the `KillSwitch`/`KillSwitchConfig` control. Also exposed on the dedicated `@ever-zero/core/governance`
// subpath (mirrors `./onramp`/`./git`/`./shadow`). The engine is core + ALWAYS-ON (default
// `standard`); it SELECTS-and-TIGHTENS the existing controls — never forks them. PURE types + member
// lists + pure functions; NO IO, NO vendor (Constitution Principle 8; additive — CON-001).
export type {
  RiskTier,
  GateDisposition,
  PermissionModeDefault,
  GovernancePosture,
  GovernanceProvider,
  GovernanceContext,
  GovernedCapability,
  GovernanceEvent,
  AuditSink,
  KillSwitch,
  KillSwitchConfig,
} from "./governance/index.js";
export {
  RISK_TIER_ORDER,
  DEFAULT_RISK_TIER,
  isRiskTier,
  compareRiskTier,
  GATE_DISPOSITIONS,
  PERMISSION_MODE_STRICTNESS_ORDER,
  TIER_POSTURE,
  assertTierMonotone,
  assertGovernanceFloorInvariant,
} from "./governance/index.js";

// --- Logs seams: the canonical 050-logs shapes (design §15.2, §76.2, §7, §62) -----------------
// The vendored, PURE logs contract (the spec copies at docs/specs/050-logs/contracts/log-entry.ts +
// logs-provider.ts are authoritative): `LogEntry` (the 034 `RenderTrace` WIDENED with
// level/source/deploymentId — a `RenderTrace` is a structural prefix, FR-001), the closed ordered
// `LogLevel`/`LogSource` dimensions, `LogEvent` (the typed subtype that TIGHTENS the open
// `ObservabilityContribution.Event` for the logs path without narrowing it, FR-006) + `isLogEvent`,
// the pure lift adapters (`logEntryFromRenderTrace`/`logEntryFromEvent`, FR-008), the
// `LogLevelInference` seam (conservative — never fabricates a severity, Principle 5), and the
// read-first `LogsProvider` (`query`/`tail`) + `LogQuery` resolved under `LogsProviderRef =
// 'ever.logs'` (@ever-zero/plugin tokens.ts). PURE types + pure functions; NO store, NO transport, NO
// vendor. The concrete store/sink/provider live in the optional `@ever-zero/plugin-logs` (additive —
// with the plugin absent nothing here executes).
export type {
  LogEnvironment,
  LogRenderTier,
  ProvenanceKeys,
  LogLevel,
  LogSource,
  LogEntry,
  RenderTraceLike,
  LogEvent,
  LogLevelInference,
  LogQuery,
  LogsProvider,
  LogDegradation,
  LogDegradationKind,
  DegradationHeaders,
} from "./logs/index.js";
export {
  LOG_LEVELS,
  LOG_SOURCES,
  LOGS_PROVIDER_TOKEN,
  logLevelRank,
  logLevelAtLeast,
  logEntryFromRenderTrace,
  isLogEvent,
  logEntryFromEvent,
  primitiveAttributes,
  isLogEntry,
  matchesLogQuery,
  filterLogEntries,
  LOG_DEGRADATION_KINDS,
  DEGRADED_HEADER,
  normalizeLogDegradation,
  logDegradationFromHeaders,
  withNormalizedDegradation,
  MAX_DEGRADATION_DETAIL,
} from "./logs/index.js";

// --- 055-durable-execution-providers: the durable JOB/COMPUTE HOST seam (FR-001..FR-014) ---
// The capability TYPE `DurableExecutionProvider` + the generalized job/handle/channel shapes live
// here; the selection TOKEN (`DurableExecutionProviderRef`, `'ever.durable-execution'`) is minted
// in @ever-zero/plugin/src/tokens.ts (@ever-zero/core re-exports the type, never the token — FR-001). The
// creds-free in-process floor (`createInProcessDurableProvider`) keeps the seam resolvable with
// ZERO credentials (FR-006, OSS-only-defaults); the channel is a transport-agnostic byte/event
// pipe — never a relay URL (NFR-001). ADDITIVE: sibling of the server-sandbox seam (026),
// orthogonal to the 035 runtime seam (FR-009); nothing existing is redefined.
export type {
  DurableChannel,
  DurableDataRepoRef,
  DurableEndedReason,
  DurableExecutionProvider,
  DurableJobHandle,
  DurableJobKind,
  DurableJobSpec,
  DurableJobState,
  DurableMessage,
  DurableRunnerSelection,
  DurableRunnerStatus,
  DurableRunnerToken,
  InProcessDurablePipe,
  InProcessDurableProvider,
  InProcessDurableProviderOptions,
} from "./durable/index.js";
export {
  assertSupportedDurableKind,
  createInProcessDurablePipe,
  createInProcessDurableProvider,
  DEFAULT_DURABLE_RUNNER,
  DURABLE_EXECUTION_TOKEN_ID,
  DURABLE_STATUS_EMPTY_TEXT,
  DurableNotProvisionedError,
  durableRunnerStatusOf,
  IN_PROCESS_DURABLE_KINDS,
  IN_PROCESS_ENDPOINT_LABEL,
  isOptInDurableRunner,
  UnsupportedDurableJobKindError,
} from "./durable/index.js";

/** Package version marker (pre-alpha). */
export const VERSION = "0.0.0";

export type {
  ConversationBehavior, ConversationControls, ConversationProgress, ConversationReply, ConversationSnapshot, ConversationSendOptions,
  ConversationFile, ConversationFileInfo, InteractionAnswer,
} from "./runtime/conversation.js";
export { conversationView, type ConversationView } from "./runtime/view.js";
export { compareReceipts, type ReceiptCheck } from "./runtime/receipt-check.js";
export type { ConversationObservation } from "./runtime/conversation.js";
export { progressCursor, SessionRecoveryRequiredError } from "./runtime/conversation.js";
export { pageLayoutSchema, type PageLayoutPlanner, type PageLayoutRequest } from "./runtime/page-layout.js";
export { describeInteraction, type InteractionPrompt } from "./runtime/prompts.js";
export { conversationTextTypes, isConversationFilename, prepareConversationFiles } from "./runtime/files.js";
