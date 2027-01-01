/**
 * @ever-zero/runtime — the request lifecycle: route → ground → constrain → project, at the cheapest
 * tier, with the promotion loop and the two-layer (exact + semantic) cache.
 *
 * The fixed orchestration band (§7, §15, §75.3). It owns ONLY ordering + tier/cache logic and
 * reaches every capability through the providers the kernel resolved ONCE at boot (§75.3) — never a
 * vendor it imports. Provider contracts come from @ever-zero/core; the registry from @ever-zero/kernel.
 *
 * See Ever_Framework_Design.pdf §7, §8, §10, §11, §15, §55, §75.3.
 *
 * 014-shadow-mode T042 (DONE): the shadow-aware branch is wired into the request lifecycle via
 * `createRuntime`'s opt-in `config.shadow` ({@link import('./shadow/branch.js').makeShadowHandle}) — a
 * promoted (`cutover`) route is served by Ever Zero, a non-cut-over route falls through to the origin proxy
 * (`ReverseProxyFront.handle`, the byte-faithful pass-through), and a cut-over route whose origin is
 * down hits `CutoverController.onOriginUnavailable` (FR-002/FR-011/FR-012/R4/R7). The
 * `ReverseProxyFront`/`CutoverController` are threaded from the `@ever-zero/shadow` plugin token (NFR-008 —
 * token-resolved, NO direct vendor import: the branch consumes the structural shapes, not the vendor).
 * STRICTLY ADDITIVE + OPT-IN: with no `config.shadow` the runtime returns the bare conductor `handle`
 * unchanged, so the request path is byte-identical to a non-shadow deployment.
 */

/** Kept for backward compatibility with the pre-alpha stub. */
export const VERSION = "0.0.0";

// --- Public surface (runtime-api.ts contract) ---
export { createRuntime } from "./runtime.js";
export { createMemoryPageStore, openPublicPage, pageTag } from "./web/page.js";
export type { PageAddress, PageContent, PageEdge, PageRecord, PageStore, PublicPageSource } from "./web/page.js";
export { createSqlitePageStore } from "./web/sqlite-page.js";
export { planDiscovery } from "./web/discovery.js";
export type { DocumentDiscovery } from "./web/discovery.js";
export { compileAssets, imageProvider } from "./web/assets.js";
export type { AssetAddress, AssetCatalog, PublicAsset, PublicMediaType, ImageProvider, ImageSettings } from "./web/assets.js";
export { decideWebRequest } from "./web/policy.js";
export { createDocumentApplication, planStaticDocuments } from "./web/application.js";
export type { DocumentApplicationOptions, DocumentArtifact } from "./web/application.js";
export type { DocumentSite, PageMetadata, PageSection, SectionReader, SiteNavigation } from "./web/site.js";
export { planGroundedPage } from "./web/grounded.js";
export type { PageBrief, PageFormat, PageLayout, GroundedNode, GroundedPage } from "./web/grounded.js";
export { compileDocumentRoutes } from "./web/routes.js";
export type {
  DocumentHost, DocumentMatch, DocumentParameters, DocumentResolution, DocumentRoute, DocumentTable,
} from "./web/routes.js";
export type { WebRequest, WebDecision, WebRoutes } from "./web/policy.js";
export { createTurnConsumer, TurnProtocolError } from "./turn.js";
export { authorizeAction } from "./actions/authorize.js";
export type { ActionAuthorization, ActionIdentity } from "./actions/authorize.js";
export { createServerAction } from "./actions/handler.js";
export { transferConversation, type ConversationTransfer, type TransferHost, type TransferStatus } from "./actions/transfer.js";
export { parseActionForm } from "./actions/form.js";
export { createConversationEndpoint, type ConversationEndpoint } from "./actions/endpoint.js";
export { createConversationAction, type ConversationAction, type ConversationUploads } from "./actions/conversation.js";
export { parseConversationForm, type ConversationForm, type UploadLimits } from "./actions/uploads.js";
export type { ActionAudit, ActionContext, ActionOutcome, ServerAction } from "./actions/handler.js";
export { createMemoryActionLedger } from "./actions/ledger.js";
export { createSqliteActionLedger } from "./actions/sqlite-ledger.js";
export type { SqliteActionLedger, SqliteActionLedgerOptions, ActionReservation } from "./actions/sqlite-ledger.js";
export type { ActionLedger, ActionOperation, ActionRecord } from "./actions/ledger.js";
export type {
  TurnConsumer, TurnFrame, TurnProgress, TurnProtocolCode, TurnReceipt, TurnSettlement,
} from "./turn.js";
export type { Runtime, RuntimeConfig, RenderResult, WarmResult, WarmOptions } from "./runtime.js";
// --- The 030 progressive-instant-home build-state port (FR-003): config.buildState resolves a route's
//     build state so a still-building route serves a skeleton on a cache miss (opt-in). ---
export type { BuildStateResolver, RouteBuildStatus } from "./handle.js";
// --- 050 FR-028: how a served answer was degraded (the `x-ever-degraded` list's source of truth) ---
export { degradationKinds } from "./handle.js";
export {
  routeKeyFamily,
  DEFAULT_MODEL_VERSION,
  PREBAKE_ORIGIN,
  PREBAKE_USER_AGENT,
} from "./runtime.js";

// --- Provider tokens the kernel resolves and hands the runtime (§75.3) ---
export type {
  ResolvedProviders,
  AgentProvider,
  GroundingProvider,
  CacheProvider,
  RenderEngine,
  Transformer,
  Projection,
  OutputModeSelection,
  CompileResult,
  SemanticMatch,
  // 035-runtime-provider: the active-runtime provider whose `requestFacet(handle)` the request path
  // reaches for its `AgentProvider` facet. (The booted `RuntimeHandle` is re-exported by
  // `@ever-zero/core`; we deliberately do NOT re-mirror that name here — `@ever-zero/runtime` already exports a
  // DIFFERENT, pre-existing `RuntimeHandle` from `./shadow/branch.js` (the shadow request handler
  // `(req) => Promise<Response>`). Consumers import the boot handle from `@ever-zero/core`. FR-015: no
  // existing export is changed.)
  RuntimeProvider,
} from "./providers.js";
export { collectAgentStream, hasSemanticLayer, supportsEmbedding } from "./providers.js";
// 035-runtime-provider: resolve the request-path facet FROM the active runtime (FR-003). Absent
// `providers.runtime` ⇒ the bare `providers.agent` (byte-identical, NFR-001).
export { agentFacetFor } from "./providers.js";

// --- Per-route demand hooks (the TPR signal) ---
export {
  createRuntimeHooks,
} from "./hooks.js";
export type {
  RuntimeHooks,
  RuntimeHookable,
  RuntimeHookName,
  DemandSignal,
  InvalidationCause,
  CacheInvalidatedInfo,
} from "./hooks.js";

// --- Core data-model types the framework imports (data-model.md) ---
export type {
  Audience,
  VisitorClass,
  Intent,
  Requester,
  RenderRequest,
  GroundingRef,
  GroundingSnapshot,
  CacheKey,
  CacheNamespace,
  CachePolicy,
  CacheHit,
  TierDecision,
  EmittedLink,
  RenderPlan,
  ValidationResult,
  RouteEntry,
  RouteManifest,
  Promotion,
  DistilledTemplate,
  TemplateBody,
  TemplateSlot,
  DecodeGrammar,
  RouteDemand,
  TrafficArtifact,
  GenerationTrace,
  Budget,
} from "./types.js";
export { RenderTier, AUDIENCES } from "./types.js";

// --- The fixed pipeline (the ordered Stage contract) ---
export type { Stage, StageName, PipelineContext, CacheHitInfo } from "./pipeline/context.js";
export { STAGE_ORDER, initialContext, isResolved, isCacheHit } from "./pipeline/context.js";

// --- Cache: key, two-layer probe, policy, invalidation, namespace ---
export {
  cacheKey,
  canonicalizeKey,
  dataTag,
  routeTag,
  DEFAULT_CACHE_HASH_ALGORITHM,
  DATA_TAG_PREFIX,
  ROUTE_TAG_PREFIX,
  type CacheHashAlgorithm,
} from "./cache/key.js";
export {
  TwoLayerCache,
  intentToQuery,
  storageKeyFor,
  type CacheProbeResult,
} from "./cache/two-layer.js";
export {
  CachePolicySchema,
  PolicyResolver,
  parsePolicy,
  DEFAULT_POLICY,
  DEFAULT_SEMANTIC_THRESHOLD,
  type CachePolicyInput,
  type PolicyResolverOptions,
} from "./cache/policy.js";
export { invalidate, type InvalidationEvent, type InvalidationOutcome } from "./cache/invalidate.js";
export {
  UnstorageCacheProvider,
  createDefaultCache,
  cosineSimilarity,
} from "./cache/unstorage-cache.js";
export {
  namespaceFor,
  assertSharedSafe,
  hasPii,
  namespacePrefix,
  DEFAULT_PII_PATTERNS,
  PII_PATTERNS,
} from "./cache/namespace.js";

// --- Tiers: selection, the promotion loop, distillation, the four tier handlers ---
export {
  selectTier,
  intentShape,
  TemplateRegistry,
} from "./tiers/select.js";
export {
  PromotionEngine,
  PROMOTIONS,
  isLegalPromotion,
  DEFAULT_PREBAKE_THRESHOLD,
} from "./tiers/promote.js";
export {
  distill,
  distillWithGrammar,
  DistillTracker,
  DEFAULT_DISTILL_THRESHOLD,
  type DistillOptions,
} from "./tiers/distill.js";
export {
  extractTemplateBody,
  deriveGrammar,
  isIrNode,
} from "./tiers/template-body.js";
export { synthesize, type SynthesisResult } from "./tiers/tier3-synthesis.js";
export {
  templateFill,
  type TemplateFillResult,
  type TemplateFillOptions,
} from "./tiers/tier2-template-fill.js";
export { serveCached, type CachedServe } from "./tiers/tier1-cached.js";
export {
  selectPrebakeTargets,
  assertCommittedOnly,
  DEFAULT_PREBAKE_HEAD,
  type PrebakeTarget,
} from "./tiers/tier0-prebake.js";

// --- Concurrency: single-flight, backpressure/stream-and-fill, offload ---
export { SingleFlight } from "./concurrency/single-flight.js";
export {
  teeForStreamAndFill,
  drainStream,
  bufferToStream,
  type TeeResult,
} from "./concurrency/backpressure.js";
export {
  offload,
  microtaskYield,
  type YieldStrategy,
  type OffloadOptions,
} from "./concurrency/offload.js";

// --- Links: route manifest + integrity ---
export { ManifestResolver } from "./links/manifest.js";
export {
  enforceLinkIntegrity,
  type LinkIntegrityReport,
  type LinkRepair,
} from "./links/integrity.js";
// --- Links: speculative pre-generation (§11, FR-030) — wired into createRuntime via config.speculation ---
export {
  SpeculativePreGenerator,
  PREGEN_ORIGIN,
  PREGEN_USER_AGENT,
  DEFAULT_DEMAND_THRESHOLD,
  DEFAULT_MAX_PER_SERVE,
  type SpeculationConfig,
  type SpeculationEvents,
  type SpeculativePreGeneratorDeps,
  type PreGenerateRoute,
} from "./links/pre-generate.js";

// --- Audience: classification + visitor class ---
export {
  classifyRequester,
  deriveAudience,
  CRAWLER_UA,
  AGENT_UA,
  MACHINE_ACCEPT,
  type ClassifyOptions,
} from "./audience/classify.js";
export {
  deriveVisitorClass,
  localeFromAcceptLanguage,
  referrerCohort,
  DEFAULT_LOCALE,
  DEFAULT_ROLE as DEFAULT_VISITOR_ROLE,
  type ReferrerCohort,
} from "./audience/visitor-class.js";

// --- Resolve: intent normalization + the deterministic replay seed + the cohort wiring (FR-037) ---
export {
  intentFromUrl,
  deriveSeed,
  makeResolve,
  resolve,
  ANON_AUTH_SOURCE,
  ROLE_HEADER,
  DEFAULT_ROLE,
  type AuthSource,
  type ResolveDeps,
} from "./pipeline/resolve.js";

// --- Ground: the content-hash data version (§13.1) ---
export { computeDataVersion, DEFAULT_DATA_VERSION_LENGTH } from "./pipeline/ground.js";

// --- Shared hashing primitives (deterministic, non-cryptographic) ---
export { fnv1a32, fnv1a32Base36 } from "./util/hash.js";

// --- Personalization cohorts (032): claims → coarse class, the cache-key contribution ---
export {
  ANON_ROLE,
  UNKNOWN_ROLE,
  DEFAULT_COHORT_POLICY,
  isKnownRole,
  isKnownRegion,
  isKnownStage,
  IDENTITY_FIELDS,
  toCohortSignals,
  assertNoIdentity,
  enrichSignals,
  DEFAULT_ENRICH_TIMEOUT_MS,
  bucketRole,
  bucketRegion,
  bucketStage,
  bucketReferrer,
  bucketOneTap,
  anonClass,
  deriveVisitorClass as deriveCohortClass,
  visitorClassId,
  isCanonical,
  namespaceFor as cohortNamespaceFor,
  canonicalClass,
  collapseToFloor,
} from "./personalization/index.js";
export type {
  ProfileClaims,
  OneTapRoleAnswer,
  CohortSignals,
  CohortPolicy,
  AuthSession,
  RenderRouting,
  DeriveOptions,
  ClassPopulationEstimator,
  ClaimsEnricher,
} from "./personalization/index.js";

// --- Shadow mode (014): the opt-in shadow-aware request branch (T042). `createRuntime`'s
//     `config.shadow` threads the token-resolved `ReverseProxyFront`/`CutoverController` here so a
//     cut-over route is served by Ever Zero, a non-cut-over route proxies byte-faithfully to the origin, and
//     a cut-over route whose origin is down serves the R4 last-good render. Token-resolved, no vendor
//     import (NFR-008). The structural shapes + the wrapper are exported so the kernel boot / e2e wire it. ---
export {
  makeShadowHandle,
  SHADOW_SERVED_BY_HEADER,
  SHADOW_ARM,
} from "./shadow/branch.js";
export type {
  ShadowRuntimeConfig,
  ShadowProxyFront,
  ShadowCutoverController,
  RuntimeHandle,
} from "./shadow/branch.js";

// --- Placement (026): the post-gate WHERE-does-cleared-output-run decision ---
export {
  decide as decidePlacement,
  createPlacementDecider,
  requiredBoundary,
  resolveBoundary,
  detectClientEligibility,
  classify as classifyClientCaps,
  NO_CLIENT_RUNTIME,
  fallbackToServer,
  isRefusal as isPlacementRefusal,
  PLACEMENT_FLOOR,
  asGatePass,
  DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES,
  // OSS-only-defaults: the LOCKED `node:vm` server-sandbox default + the
  // commercial-opt-in set/guard, mirroring @ever-zero/core's DEFAULT_SERVER_SANDBOX_BACKEND.
  DEFAULT_SERVER_SANDBOX_BACKEND,
  COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS,
  isCommercialOptInBackend,
  // The PRODUCTION server-sandbox execute call site (054 FR-002/FR-003; Acceptance Scenario 3).
  executeServerSandboxDecision,
  NotAServerSandboxPlacementError,
} from "./placement/index.js";
export type {
  ExecuteServerSandboxInit,
  GatePass,
  ExecutionPlacement,
  ClientBoundary,
  ClientExecution,
  ExecutionProfileName,
  PlacementProfile,
  PlacementFloor,
  ClientRuntimeCapabilities,
  ClientRuntimeDetector,
  PlacementRequest,
  PlacementOptIn,
  OnUnenforceableTrustedTypes,
  ServerSandboxJob,
  PlacementReason,
  PlacementDecision,
  PlacementDecider,
  PlacementDeciderDeps,
  ServerSandbox,
  ServerSandboxResult,
  ServerSandboxBackend,
  ClientSandbox,
  PlacementEvent,
  PlacementEventSink,
  ClientEligible,
} from "./placement/index.js";
// The placement WIRING into the project stage: the default server-edge policy + the policy seam.
export { defaultPlacementPolicy, makeConfigPlacementPolicy } from "./pipeline/project.js";
export type {
  ConfigPlacementPolicyOptions,
  PlacementPolicy,
  ProjectDeps,
  RoutePlacementOptIn,
} from "./pipeline/project.js";

// --- Security (016 FR-013): the human-render-path CSP + Trusted-Types response-header builder ---
export { buildCsp, DEFAULT_TRUSTED_TYPES_POLICY } from "./security/csp.js";
export type { BuildCspOptions } from "./security/csp.js";
export type { CspHardeningConfig } from "./runtime.js";

// --- Output mode (018): the author `output:` setting → the effective lowering target per route.
//     Wired into the project stage via createRuntime's `config.output`; RenderEngine.lower selects
//     the renderer through the kit's registry (FR-010). ---
export { OutputModeResolver } from "./pipeline/output-mode.js";
export type { OutputModeConfig, RouteOutputModeOverride } from "./pipeline/output-mode.js";

// --- Agentic primitives at render (027): Skills, Memory, Tools + the budgeted tool loop ---
export {
  ALLOW_ALL_GATE,
  clearGate,
  denyAllGate,
  isAllowed,
  isValidSkillManifest,
  validateSkillManifest,
  disclosureMetadata,
  activateSkill,
  openBundled,
  SKILL_NAME_PATTERN,
  SKILL_DESCRIPTION_MAX,
  createMemoryStore,
  createDataRepoMemoryStore,
  createMemoryStoreForPersistence,
  memoryCommitMessage,
  normalizeMemoryPath,
  memoryRootFromLayout,
  memoryRootsFromLayout,
  memoryBackendFromLayout,
  dataRepoMemoryOptionsForLayout,
  resolveSkillsRoots,
  resolveInstructionsPaths,
  MEMORY_ROLE,
  memoryIsGrounding,
  DEFAULT_MEMORY_BACKEND,
  DEFAULT_MEMORY_PERSISTENCE,
  DEFAULT_MEMORY_AUTHOR,
  DEFAULT_MEMORY_DATA_ROOT,
  DEFAULT_STEP_BUDGET,
  DEFAULT_STOP,
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  isValidStepCount,
  isStopCondition,
  resolveStopCondition,
  ToolLoop,
  assembleAgenticGenOpts,
  needsToolLoop,
  runAgenticRender,
  toolsBySource,
  allToolsHaveKnownSource,
} from "./agentic/index.js";
export type {
  SkillManifest,
  SkillManifestIssue,
  DisclosureLevel,
  BundledResource,
  SkillBody,
  SkillRef,
  MemoryStore,
  MemoryBackend,
  ToolSource,
  ToolDef,
  ToolSet,
  StopCondition,
  StepContext,
  StepDirective,
  PrepareStep,
  LoopOpts,
  ModelRef as AgenticModelRef,
  PrimitiveAccess,
  GateDecision,
  PolicyGate,
  AgenticGenOpts,
  ModelStep,
  ModelStepper,
  LoopTermination,
  ToolLoopResult,
  ToolResult,
  ToolLoopOptions,
  AccessAuditor,
  AgenticContributions,
  AgenticRenderConfig,
  AgenticGovernance,
  UnstorageLike,
  MemoryPersistence,
  DataRepoMemoryOptions,
  MemoryCommitChange,
  MemoryBlobReader,
  MemoryBlobLister,
} from "./agentic/index.js";

// --- Demand harvest (028): serve-time unmet-demand + route-synthesis interfaces ---
export {
  UNMET_SIGNALS,
  INTENT_SCRUB_PATTERNS,
  DEMAND_EVENT_KINDS,
  DEMAND_LEDGER_VERSION,
  normalizeIntent,
  routeMiss,
  searchNoResult,
  agentAbsentResource,
  lowFaithfulness,
  DemandSpool,
  DemandHarvester,
  harvest,
  defaultDemandSpool,
  defaultDemandHarvester,
  setDefaultDemandHarvester,
  isRouteProposal,
  isContentGap,
  isUnmetSignal,
  isDemandEvent,
  // Decision 2 — the demand→sitemap hit-count promotion gate (Governance, §14/§11).
  DEFAULT_SITEMAP_PROMOTION_HITS,
  resolveSitemapPromotionHits,
  isSitemapPromotable,
  indexingFor,
  // The committed `.ever/` store: the in-memory default + the DURABLE filesystem-backed store.
  InMemoryEverStore,
  FsEverStore,
  nodeFsEverStore,
} from "./demand/index.js";
export type {
  UnmetSignal,
  ResolvedHit,
  DemandEventKind,
  DemandEvent,
  DemandLedgerEntry,
  DemandLedger,
  LayoutRef,
  RouteManifestEntry,
  // Decision 2 — the demand→sitemap hit-count promotion types (Governance, §14/§11).
  SitemapPromotionConfig,
  RoutePromotionState,
  SelfBuildingRouteManifest,
  DemandCluster,
  GroundingCheck,
  RouteProposal,
  ContentGap,
  SynthesisPipeline,
  DemandSpoolSink,
  DemandSpoolOptions,
  EverStore,
  FsEverStoreFs,
  FsEverStoreOptions,
} from "./demand/index.js";

// --- Data-repo watch (031): the ONE shared decision + the watcher + the reconciler ---
export {
  classify as classifyWatch,
  decideAction as decideWatchAction,
  decide as decideWatch,
  isRevalidate,
  isRebake,
  DEFAULT_STRUCTURAL_PATHS,
  RuntimeWatcher,
  createRuntimeWatcher,
  Reconciler,
  createReconciler,
  InMemoryLastRenderedSha,
  WatchProvisioner,
  createWatchProvisioner,
} from "./watch/index.js";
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
  ClassifyOptions as WatchClassifyOptions,
  DecideActionOptions as WatchDecideActionOptions,
  StructuralPathRule as WatchStructuralPathRule,
  WatchTarget,
  WatchTransport,
  WatchEdge,
  WebhookVerifier,
  WebhookDelivery,
  WatchOutcome,
  RuntimeWatcherDeps,
  LastRenderedSha,
  CacheDriverChoice as WatchCacheDriverChoice,
  HeadPoller,
  DiffResolver,
  ReconcilerDeps,
  ReconcileResult,
  WebhookManager,
  WebhookRegistration,
  WebhookHandle,
  WatchProvisionRequest,
  WatchProvisionResult,
} from "./watch/index.js";

// --- Self-healing Tier-3 codegen (029): the bounded heal loop around synthesis ---
export {
  createHealController,
  synthesizeWithHeal,
  runAttempt,
  transpileError,
  validateError,
  sandboxLoadError,
  isRepromptable,
  classifyCompileError,
  DEFAULT_ESCALATION,
  paramsFor,
  modelBumped,
  // The governance config seam for the opt-in last-attempt model bump (029, Clarification #1/#5).
  escalationPolicyFromConfig,
  checkBudget,
  selectFallback,
  passOutcome,
  fallbackOutcome,
  attemptEvent,
  outcomeEvent,
  NOOP_HEAL_EVENTS,
} from "./tiers/synthesis/index.js";
// The Tier-3 CODEGEN heal bridge (the WIRING onto the live miss path) + its creds-free DEFAULT seams.
export {
  runCodegenHeal,
  codegenSourceFor,
  planIsMarkedBad,
  intentForRequest,
  looseRequestBudget,
  resolveEscalationPolicy,
  DEFAULT_HEAL_ATTEMPTS,
  type CodegenHealOptions,
} from "./tiers/synthesis/codegen.js";
// The REAL Tier-3 IR→TSX codegen lowering (the genuine component SOURCE the heal loop operates on).
export {
  lowerPlanToTsx,
  CodegenLoweringError,
  type LowerOptions,
} from "./tiers/synthesis/lower-tsx.js";
export {
  createDefaultHealDeps,
  bridgeRegenerate,
  // The REAL default seams (transpile + §58 gate + bounded sandbox) the heal loop now runs on.
  defaultTranspile,
  defaultPolicyGate,
  defaultSandbox,
  defaultModuleShims,
  compileToCjs,
  esmToCjs,
  stripTypes,
  transpileBackend,
  quickjsAvailable,
  // Back-compat aliases — these names now resolve to the REAL seams above (no longer stubs).
  passthroughTranspile,
  markerPolicyGate,
  passthroughSandbox,
  noopHealCache,
  // The REAL exhaustion fallback: re-renders at Tier-2 with the offline provider + attaches the plan.
  defaultHealFallback,
  DEFAULT_FALLBACK_TEMPLATE_ID,
  type HealFallbackDeps,
  BAD_PLAN_MARKER,
  MARKER_RULE_ID,
  DEFAULT_HEAL_PROFILE,
  DEFAULT_SANDBOX_TIMEOUT_MS,
  // The LOCKED-but-CONFIGURABLE §10 sentinel the bounded sandbox stamps when no real versions are
  // threaded — the live miss path threads the per-request data/model/kit versions over it.
  DEFAULT_HEAL_CACHE_KEY,
  type DefaultHealDepsOptions,
  type TranspileBackend,
} from "./tiers/synthesis/default-seams.js";
export type {
  FailureStage,
  CompileError,
  Tier3Intent,
  HealModelRef,
  SafetyProfileRef,
  HealCacheKey,
  TranspileSeam,
  TranspileResult,
  PolicyGateSeam,
  GateOutcome,
  SandboxSeam,
  LoadOutcome,
  RegenerateSeam,
  RequestBudgetHandle,
  CacheSeam,
  FallbackSeam,
  GenerationParams,
  EscalationPolicy,
  RetryBudget,
  ExhaustReason,
  HealContext,
  HealOutcome,
  HealController,
  HealControllerDeps,
  HealedArtifact,
  SafeFallback,
  RenderPlanRef,
  HealEvent,
  HealEventSink,
  CodegenAttempt,
  AttemptResult,
  BudgetGate,
  // The operator-facing escalation config types (the `synthesis.escalation.*` block).
  SynthesisConfig,
  SynthesisEscalationConfig,
} from "./tiers/synthesis/index.js";

// --- Instant home + background tail (030): the killer-demo critical-path orchestration ---
export {
  selectHome,
  buildSiteMap,
  isSingleRoute,
  renderSkeleton,
  runInstantHomeTurn,
} from "./instant-home/index.js";
export type {
  DeclaredRoute,
  DeclaredSiteMap,
  RenderedResponse,
  InstantHomeResult,
} from "./instant-home/index.js";
export {
  buildKeyString,
  BuildSingleFlight,
  makeBuildStep,
  buildKeyFor,
  stepKeyString,
  declaredSiteMapRef,
  bootstrapSignal,
  tailRoutes,
  selectPrebakeSignal,
  isBootstrap,
  warmNavCache,
  recordFirstRenderTelemetry,
  navTargets,
  isLive,
  didFallBack,
  stateLabel,
  enqueueTail,
  orderTailRoutes,
  WaitUntilDriver,
  BackgroundBuildAdapter,
  createDefaultBackgroundBuild,
  immediateAfterResponseHook,
  stepIdempotencyKey,
  DEFAULT_RETRY_POLICY,
  LocalDurableDriver,
  InMemoryStepStore,
  createLocalDurableBackgroundBuild,
  persistedStepId,
  makeStepRehydrator,
  createRuntimePipeline,
  outcomeFromSignals,
  readResponseSignals,
  TAIL_ORIGIN,
  TAIL_USER_AGENT,
} from "./background-tail/index.js";
export type {
  BuildKey,
  BuildOutcome,
  BuildStep,
  BackgroundBuildCapabilities,
  BackgroundBuild,
  TrafficRollupRef,
  DeclaredSiteMapRef,
  PrebakeSignal,
  RenderPipeline,
  SingleFlightRegistry,
  SignalContext,
  RouteBuildState,
  BackgroundTail,
  TailVersions,
  DurableJobDriver,
  AfterResponseHook,
  RetryPolicy,
  StepObserver,
  WaitUntilDriverDeps,
  BackgroundBuildAdapterDeps,
  StepStore,
  PersistedStep,
  PersistedStepStatus,
  StepRehydrator,
  LocalDurableDriverDeps,
  RuntimePipelineVersions,
  RuntimePipelineOptions,
  RenderResponseSignals,
  RollupResolver,
} from "./background-tail/index.js";

// --- Tier routing: per-tier model selection ---
export { ModelRouter, type AgentCallOptions } from "./tier-routing/model-routing.js";

// --- Traffic: recording + rollup ---
export { TrafficRecorder } from "./traffic/record.js";
// --- Traffic: the NFR-001 served-tier RATIO measurement (the ≥90%-at-Tier-0/1 target, §8/NFR-001).
//     A read-only aggregate over the SAME `request:served` demand signal — surfaces the served-tier
//     histogram + the Tier-0/1 fraction so the spec's headline performance target is MEASURED.
export {
  TierRatioMeter,
  tierRatioOf,
  TIER01_RATIO_TARGET,
  type TierRatioReport,
} from "./traffic/tier-ratio.js";
export {
  rollup,
  validateArtifact,
  safeValidateArtifact,
  TrafficArtifactSchema,
  StrictTrafficArtifactSchema,
  RouteDemandSchema,
  TRAFFIC_ARTIFACT_VERSION,
  type RollupOptions,
} from "./traffic/rollup.js";
// --- Traffic: the `.ever/traffic/` write-back lowering + committed-read helper (012 FR-003/004/011).
//     `artifactToCommit` lowers a TrafficArtifact → a facts-only CommitInput the host's git data-plane
//     writes; `readCommittedArtifact` strict-validates a committed file (corruption-safe → empty head,
//     D4). The runtime never imports a git vendor — `CommitPort` is structurally compatible with any
//     `git-*` adapter's `commit()` (Constitution P8). Consumed by `Runtime.persistTraffic`. ---
export {
  artifactToCommit,
  serializeArtifact,
  trafficCommitMessage,
  readCommittedArtifact,
  emptyArtifact,
  resolveWarmSource,
  fileUrlToPath,
  DEFAULT_TRAFFIC_DIR,
  DEFAULT_TRAFFIC_FILE,
  DEFAULT_TRAFFIC_AUTHOR,
  type CommitFile,
  type CommitInput,
  type CommitResult,
  type CommitDataVersion,
  type CommitPort,
  type ArtifactToCommitOptions,
  type ReadCommittedResult,
  type WarmSource,
  type WarmFileReader,
} from "./traffic/write-back.js";
// --- Traffic: the runtime-owned host-analytics normaliser (012 FR-013, the deploy-cloudflare TODO(M3)
//     target). Folds a TrafficIngestAdapter's normalised partial rows into the committed artifact; the
//     runtime owns the merge + authority, the host contributes only demand/recency (NFR-007). ---
export {
  normalizeHostAnalytics,
  type HostAnalyticsRow,
  type NormalizeHostAnalyticsOptions,
} from "./deploy/traffic-normalize.js";

// --- Trace: replayable trace, replay, telemetry ---
export { traceConversation } from "./trace/conversation.js";
export {
  buildTrace,
  InMemoryTraceSink,
  DEFAULT_TRACE_CAPACITY,
  type TraceSink,
  type TraceInputs,
} from "./trace/trace.js";
// --- Structural OTel trace (§76.2, FR-018): the per-stage span tree a served request emits ---
export {
  buildStructuralTrace,
  NOOP_GENERATION_TRACE_SINK,
  STRUCTURAL_SPAN_NAMES,
  type StructuralGenerationTrace,
  type StructuralSpan,
  type StructuralProvenanceKeys,
  type StructuralAgentSubtree,
  type StructuralTraceInputs,
  type GenerationTraceSink,
  type AgentUsage,
} from "./trace/structural-trace.js";
export {
  requestFromTrace,
  snapshotFromTrace,
  isReplayable,
  replayDrift,
  requesterForAudience,
  httpRequestFromTrace,
  replayTrace,
  type ReplayVersions,
  type ReplayDriftField,
  type ReplayRequestOptions,
  type ReplayHandle,
  type ReplayResult,
} from "./trace/replay.js";
export {
  NoopTelemetry,
  withSpan,
  withSyncSpan,
  type Telemetry,
  type Span,
} from "./trace/telemetry.js";

// --- Improve (013): the self-improvement loop DRIVE — Observer/Reviewer/EvalGate/Promoter/Autonomy/
//     BudgetGuard + the assembled bounded drive (`0 review` / `0 loop` consume it). Delivery-only,
//     propose-never-push, gated + reversible (FR-013..FR-030). The AS-BUILT-noted contract target. ---
export {
  // shapes
  DELIVERY_WRITE_TARGETS,
  // Observer
  FsObserver,
  observeSignals as observeLoopSignals,
  // Reviewer + the write-set guard
  DeliveryReviewer,
  assertDeliveryOnly,
  DEFAULT_RATIONALE,
  DEFAULT_HOT_SHARE,
  DEFAULT_FAITHFULNESS_FLOOR as DEFAULT_REVIEW_FAITHFULNESS_FLOOR,
  // EvalGate
  DeliveryEvalGate,
  goldenDiff,
  DEFAULT_FAITHFULNESS_SEAM,
  DEFAULT_POLICY_SEAM,
  DEFAULT_FAITHFULNESS_BAR,
  GOLDEN_REGRESSION_EPSILON,
  // Promoter
  AliasPromoter,
  inMemoryPromoterSeams,
  // AutonomyPolicy
  DefaultAutonomyPolicy,
  // BudgetGuard
  LoopBudgetGuard,
  // the assembled drive
  driveLoop as driveImproveLoop,
  runReview as runImproveReview,
  HARD_ITERATION_CAP,
} from "./improve/index.js";
export type {
  GenerationTraceRef,
  EvalScore,
  LoopSignals,
  Observer,
  DeliveryWriteTarget,
  ImprovementAction,
  ProposalStatus,
  ImprovementProposal,
  Reviewer,
  PreviewEnvironment,
  EvalGateResult,
  EvalGate,
  DataModelKitTriple,
  Promoter,
  AutonomyPolicy,
  BudgetGuard,
  SelfImprovementLoop,
  ReviewResult,
  RejectedProposal,
  RationaleSource,
  DeliveryReviewerDeps,
  DeliveryEvalGateDeps,
  FaithfulnessSeam,
  FaithfulnessVerdict,
  PolicySeam,
  AdvisoryJudgeSeam,
  CommitSeam,
  AliasRepointSeam,
  PromotionRecord,
  AliasPromoterDeps,
  AutonomyCycle,
  AutonomyPolicyInit,
  LoopBudgetGuardInit,
  BudgetBreach,
  DriveLoopDeps,
  DriveResult,
  GatedProposal,
  ReviewDriveResult,
  LoopStop as ImproveLoopStop,
} from "./improve/index.js";

// --- Budget: denial-of-wallet defense (the enforcement seam) ---
export {
  evaluateBudget,
  scopeKeyFor,
  InMemorySpendMeter,
  // 029 budget-out: the render-degradation marker + the metadata stamper a
  // project/persist stage applies to a budget-exhausted Tier-2 fallback (the subtle "simplified view"
  // indicator the render kit then surfaces). Additive — never a content/behavior change.
  simplifiedViewMeta,
  type SpendMeter,
  type BudgetDecision,
  type EvaluateBudgetOptions,
  type RenderDegradation,
} from "./budget/budget.js";
// The maxTier/budget BACKSTOP resolver wired into the generate stage's `maxTier` seam (§76.5).
export { makeMaxTierResolver } from "./budget/backstop.js";
export type { MaxTierResolver, MaxTierResolverDeps } from "./budget/backstop.js";

// --- Validate: the DEFAULT render-kit schema injected into the validate stage (§55 step 5) ---
export { DEFAULT_RENDER_KIT_SCHEMA, RenderKitNodeSchema } from "./pipeline/kit-schema.js";
export type { KitSchema, ValidateDeps, SafeTemplateFactory } from "./pipeline/validate.js";

// --- Errors: the RuntimeError taxonomy ---
export {
  RuntimeError,
  ValidationFailedError,
  ManifestMissError,
  BudgetExceededError,
  WarmReachedDbError,
  asRuntimeError,
  isRuntimeError,
  RUNTIME_ERROR_CODES,
  type RuntimeErrorCode,
  type RuntimeErrorOptions,
  type BudgetScope,
} from "./errors.js";

// --- 037 materialize engine (the GENERATE half): the keystone generation/materialization engine
//     behind `MaterializationProviderRef`. Re-exports the subsystem barrel — gather (per-artifact
//     facts + the per-artifact `dataVersion` content hash), the strategy decision (copy/det/ai), the
//     three generators (deterministic templating with NO model call, AI generation via the consumed
//     AgentProvider, byte-for-byte skill copy), and the provenance builder. The seam contract lives
//     in @ever-zero/core, the token in @ever-zero/plugin; this engine consumes them and reaches every external
//     capability through the resolved seams only (CON-001 — no vendor). The DRIVE half (driver /
//     eval-gate / runtime-validator / cache / materialize-write / regenerate / recording provenance)
//     is added additively as it lands. ---
export {
  gatherFacts,
  dataVersionFor,
  normalizeFactBytes,
  hashBytes,
  makeFactEntry as makeMaterializeFactEntry,
  DEFAULT_MATERIALIZE_DATA_VERSION_LENGTH,
  decideStrategy,
  generateDeterministic,
  generateAi,
  copySkill,
  buildProvenance,
  // --- 037 DRIVE half (GATE/CACHE/WRITE/DRIVER): the L2 validator adapter, the layered eval gate +
  //     the never-silently-materialize orchestration, the per-artifact cache, the write/commit leg,
  //     provenance recording + the dev/test invariant guards, the regenerate loop, the config parser,
  //     and the top-level driver that sequences the six steps cache-first (CON-001: no vendor). ---
  adaptRuntimeValidator,
  runEvalGate,
  materializeArtifactGated,
  NoViableArtifactError,
  materializeCacheKey,
  canonicalizeMaterializeKey,
  probeMaterializeCache,
  putMaterializeCache,
  writeMaterialized,
  buildCachePathFor,
  gitattributesEntry,
  markedArtifactBytes,
  isGeneratedArtifact,
  WriteUnderEverError,
  OverwriteUserFileError,
  DEFAULT_MATERIALIZE_OUTPUT_DIR,
  GENERATED_BANNER,
  recordProvenance,
  stateJsonEntry,
  assertInvariants,
  InvariantViolation,
  MATERIALIZE_STATE_KEY,
  regenerateArtifact,
  parseMaterializeConfig,
  isMaterializeConfigOk,
  makeEmit,
  emitStep,
  materialize,
  isNativeSelection,
  isValidManifest,
} from "./materialize/index.js";
export type {
  GatherDeps,
  GatheredFacts,
  RawFact,
  DeterministicOpts,
  AiOpts,
  CopySkillOpts,
  BuildProvenanceArgs,
  MaterializeRuntimeValidator,
  RuntimeValidateResult,
  RuntimeValidatorSurface,
  RunEvalGateDeps,
  EvalVerdictResult,
  EvalPassResult,
  EvalRejectResult,
  LayerCheck,
  LayerCheckResult,
  MaterializeArtifactGatedDeps,
  MaterializeCachePort,
  MaterializeCacheEntry,
  WriteMaterializedOptions,
  WriteMaterializedResult,
  EmitFn,
  RecordProvenanceOptions,
  ProvenanceSidecar,
  AssertInvariantsOptions,
  RegenerateDeps,
  RegenerateResult,
  MaterializeConfigResult,
  MaterializeConfigOk,
  MaterializeConfigError,
  MaterializeOptions,
  MaterializeDeps,
  MaterializePolicyGate,
  MaterializePolicyDecision,
  MaterializeObserver,
} from "./materialize/index.js";

// --- 039 risk-tiers: the runtime side of the native risk-tier governance ENGINE. APPLIES the posture
//     the kernel resolved ONCE at boot over the EXISTING controls (CON-001 — no vendor; selects and
//     tightens, never forks). `applyPosture` selects the EXISTING gate's disposition over `clearGate`
//     (the absolute floor: the gate always exists, NFR-001) + surfaces the permission-mode DEFAULT
//     (T047 — a per-session change is bounded stricter-only; modes.ts is NOT modified, the default is
//     read off `AppliedPosture.permissionModeDefault`); `enforceToolScope` tightens the EXISTING
//     `agentMayUse` scope at high/critical; `createAuditor`/`clearGateAudited` emit a GovernanceEvent
//     for every gate decision/tool/skill/memory at high/critical (off the path at low/standard,
//     NFR-007; fail-closed on a missing/erroring mandated sink, NFR-002); `createKillSwitch` flips the
//     active gate to the EXISTING `denyAllGate` for the env, audited, no redeploy (critical). The seam
//     contract + the fixed mapping live in @ever-zero/core/governance. ---
export {
  applyPosture,
  agentMayUse as agentMayUseScoped,
  isToolInScope,
  enforceToolScope,
  createAuditor,
  primitiveToCapability,
  clearGateAudited,
  MandatedAuditError,
  InMemoryAuditSink,
  createKillSwitch,
} from "./governance/index.js";
export type {
  ApplyPostureOptions,
  AppliedPosture,
  ScopedAgent,
  Auditor,
  AuditorOptions,
  Clock as GovernanceClock,
  RuntimeKillSwitch,
  KillSwitchOptions,
} from "./governance/index.js";

// --- 038 inbound channels (the RETURN leg): the runtime-side half of the native inbound-channel seam
//     (`@ever-zero/core`'s `ChannelProviderRef` / the `ChannelKindPoint`). Re-exports the subsystem barrel —
//     the concrete `ChannelBridge` (threads a GATE-CLEARED `Untrusted<InboundMessage>` through the
//     UNCHANGED route→ground→constrain→project pipeline via the active runtime's agent facet — no second
//     renderer, no cache re-key), the ordered FAIL-CLOSED auth walk, the policy gate-before-handle
//     wrapper, the absent-safe observability seam, the three GENERIC transport kinds (http /
//     chat-webhook / scheduled, structural over `req: unknown` — no transport vendor), and the
//     single-winner default `ChannelProvider` (`createDefaultChannelProvider`). STRICTLY ADDITIVE +
//     OPT-IN: with no `channel:` selection nothing mounts and the project projects outward unchanged.
//     CON-001 native-generic — no messaging product / guest runtime named. ---
export {
  createChannelBridge,
  runAuthWalk,
  assertAuthDeclared,
  gateInbound,
  makeChannelGuards,
  makeChannelEmit,
  emitChannelStep,
  createHttpKind,
  createWebhookKind,
  verifyWebhookSignature,
  createScheduledKind,
  synthesizeScheduledMessage,
  createDefaultChannelProvider,
  GENERIC_CHANNEL_KIND_NAMES,
} from "./channels/index.js";
export type {
  ChannelBridgeOptions,
  GateInboundResult,
  BoundChannelGuards,
  ChannelObserver,
  HttpKindOptions,
  WebhookKindOptions,
  VerifyWebhookOptions,
  SecretResolver,
  WebhookHeaderNames,
  ScheduledKindOptions,
  DefaultChannelProviderOptions,
} from "./channels/index.js";

// --- 055-durable-execution-providers: the creds-free local `process` durable runner (FR-006). ---
//     The shipped zero-config DEFAULT behind `DurableExecutionProviderRef`: command-carrying jobs
//     spawn a REAL local child process (the injectable `ProcessSpawner` port — child_process pipes
//     by default, a PTY host swaps in), command-less jobs ride @ever-zero/core's in-memory floor. The
//     CLI kernel-bridge injects it via `KernelOptions.durableProvider`; ZERO credentials, channels
//     are in-process pipes (`publishUrl` undefined — NFR-001). Opt-in backends live in their own
//     `@ever-zero/plugin-runner-*` packages (NFR-005, OSS-only-defaults).
export {
  childProcessSpawner,
  createProcessDurableProvider,
} from "./durable/process-runner.js";
export type {
  ProcessDurableProviderOptions,
  ProcessJobCommand,
  ProcessSpawner,
  SpawnedProcess,
} from "./durable/process-runner.js";

export {
  conversationArtifacts, evaluateConversations, gradeConversationTurn, parseConversationCases,
  publishConversationReport, sessionEvaluationTarget,
} from "./evaluations.js";
export type {
  ConversationCase, ConversationReport, ConversationResult, EvaluationFailure,
  EvaluationSession, EvaluationTarget, EvaluationUsage,
} from "./evaluations.js";
