/**
 * @ever-zero/plugin-self-building — the offline demand-driven route-SYNTHESIS pipeline (spec 028).
 *
 * The OFFLINE half of self-building: genesis (seed → initial route manifest) → rollup (the
 * versioned `.ever/demand/` ledger, PII-scrubbed) → cluster (semantic, anomaly-gated) →
 * grounding-check (can the real data answer this faithfully?) → propose-route OR log-content-gap
 * (the anti-thin-page guardrail, FR-006/007/017) → gate (per-proposal immutable preview + the four
 * evals; route CREATION held to a STRICTER gate, FR-008/009/011) → commit (a reviewable `.ever/`
 * route-manifest data diff, FR-010). It builds ON the runtime's serve-time harvest (@ever-zero/runtime);
 * the runtime owns `harvest`, this plugin owns everything else (NFR-006).
 *
 * Everything written to `.ever/` is DATA, not code (Principle 1, NFR-001). The plugin carries NO
 * vendor dependency: it imports core/plugin/runtime interface types and CONSUMES the eval harness,
 * grounding path, preview machinery, and git data-plane as injected seams (CON-001).
 *
 * See Ever_Framework_Design.pdf §8.1 / §14 / §52; docs/specs/028-self-building-routes/.
 */

import { definePlugin, CommandPoint } from '@ever-zero/plugin';
import type { CommandContribution } from '@ever-zero/plugin';

import { assertPipelineDeps, registerSynthesisLoop, synthesisLoopStage } from './pipeline.js';

/* ----------------------------------------------------------- public surface (named exports) */

// The assembled pipeline + its injected-seam dependency shape + the realized loop-stage seam.
export {
  SelfBuildingPipeline,
  createSynthesisPipeline,
  assertPipelineDeps,
  synthesisLoopStage,
  synthesisLoopRegistration,
  registerSynthesisLoop,
  SYNTHESIS_LOOP_STAGE_NAME,
} from './pipeline.js';
export type { PipelineDeps } from './pipeline.js';

// Policy / config.
export {
  DEFAULT_CONFIG,
  resolveConfig,
  validateConfig,
  SelfBuildingConfigError,
  // Named default constants — reference (don't re-derive) a default in a downstream policy.
  DEFAULT_FAITHFULNESS_FLOOR,
  DEFAULT_ROUTE_CREATION_FAITHFULNESS_BAR,
  DEFAULT_MIN_DEMAND,
  DEFAULT_MIN_DISTINCT_EXEMPLARS,
  DEFAULT_SPIKE_DAMPING_FACTOR,
  DEFAULT_BURST_FRACTION_THRESHOLD,
  DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY,
  // Route-creation autonomy mode: the 3-way knob + its defaults + readers.
  DEFAULT_ROUTE_CREATION_MODE,
  ROUTE_CREATION_MODES,
  DEFAULT_PROBATION_MIN_ENGAGEMENT,
  routeCreationMode,
  probationMinEngagement,
} from './config.js';
export type {
  SelfBuildingConfig,
  AnomalyConfig,
  AutonomyConfig,
  RouteCreationMode,
} from './config.js';

// The committed `.ever/` store seam: the in-memory default + the DURABLE filesystem-backed store
// (re-exported from @ever-zero/runtime, which owns the §14 `.ever/` shapes). Both satisfy `EverStore`; the
// fs store persists a committed batch on disk as a reviewable, reversible diff (FR-010/FR-014).
export { InMemoryEverStore, FsEverStore, nodeFsEverStore } from './store.js';
export type { FsEverStoreFs, FsEverStoreOptions } from './store.js';

// Genesis.
export { runGenesis } from './genesis/genesis.js';
export type { GenesisOptions } from './genesis/genesis.js';
export {
  deriveSeedIA,
  // M1 (realized): the model-assisted faceted/semantic IA seam — the richer IA behind an injected
  // classifier (a deterministic fake creds-free; the OpenAI-backed classifier when a key is present).
  deriveSeedIAWithModel,
  createOpenAIFacetClassifier,
  slugify,
  DEFAULT_KIT,
  DEFAULT_INDEX_ISLAND,
  DEFAULT_ENTITY_ISLAND,
  DEFAULT_FACET_MODEL,
  OPENAI_CHAT_URL as SEED_IA_OPENAI_CHAT_URL,
} from './genesis/seed-ia.js';
export type {
  SeedIaOptions,
  SeedFacet,
  SeedFacetGrouping,
  SeedIaClassifier,
  OpenAIFacetClassifierOptions,
} from './genesis/seed-ia.js';

// Ledger: rollup + PII scrub.
export { foldEvents, rollupFromSpool, DEFAULT_MAX_EXEMPLARS } from './ledger/rollup.js';
export type { DrainableSpool, RollupOptions } from './ledger/rollup.js';
export { DefaultPiiScrubber, defaultPiiScrubber, PII_REDACTION_RULES, REDACTION } from './ledger/scrub.js';
// The SECOND demand source (FR-015/NFR-007): a Common/Combined Log Format access-log → DemandEvent
// normalizer that folds into the SAME ledger/traffic rollup as the runtime's own request-log harvest.
export {
  normalizeAccessLog,
  parseClfLine,
  recordToDemandEvent,
  DEFAULT_MISS_STATUS_FLOOR,
} from './ledger/host-analytics.js';
export type { AccessLogRecord, AccessLogOptions } from './ledger/host-analytics.js';

// Synthesis: cluster, anomaly gate, ground-check, propose/gap.
export { clusterLedger, jaccardSimilarity, DEFAULT_CLUSTER_THRESHOLD } from './synthesis/cluster.js';
export type { ClusterOptions, SimilarityFn } from './synthesis/cluster.js';
export { gateAnomaly, sourceDiversityEntropy } from './synthesis/anomaly.js';
export { groundCheckCluster } from './synthesis/ground-check.js';
export type { GroundCheckDeps } from './synthesis/ground-check.js';
export {
  proposeOrGap,
  // The async convenience that PRE-EMBEDS a warmable (opt-in semantic) resolver before resolving, so a
  // direct caller can select the B2 resolver without driving the full pipeline. No-op for the floor.
  proposeOrGapAsync,
  gapFromCheck,
  urlForIntent,
  gapExemplarsFromCluster,
  DEFAULT_GAP_EXEMPLARS,
} from './synthesis/propose.js';
export type { ProposeOptions } from './synthesis/propose.js';

// The REALIZED, opt-in + creds-gated MODEL-BACKED seams: the OpenAI embedder, the
// embedding-cosine similarity backend (replaces token-Jaccard so synonyms cluster), and the semantic
// near-duplicate resolver (merges substantial overlaps to the IA-restructure path). All reach the
// REST API over `fetch` (no SDK vendored, CON-001); the token-Jaccard / exact-URL defaults stay default.
export {
  createOpenAIEmbedder,
  createEmbeddingCosineBackend,
  createSemanticNearDuplicateResolver,
  cosineSimilarity,
  DEFAULT_EMBEDDING_MODEL,
  OPENAI_EMBEDDINGS_URL,
  DEFAULT_COSINE_CLUSTER_THRESHOLD,
  DEFAULT_NEAR_DUPLICATE_THRESHOLD,
} from './synthesis/embedding.js';
export type {
  IntentEmbedder,
  OpenAIEmbedderOptions,
  EmbeddingCosineBackend,
  SemanticNearDuplicateResolver,
  SemanticNearDuplicateOptions,
} from './synthesis/embedding.js';

// The REALIZED, opt-in + creds-gated LIVE eval harness + retrieval corpus (B5/B6): a real OpenAI /
// AI-Gateway chat faithfulness judge + four-dimension proposal scorer, and a tiny real retrieval
// corpus grounding path. Reaches the REST API over `fetch` (no SDK vendored, CON-001); the mock
// harness in test/helpers.ts stays the creds-free default the offline pass uses.
export {
  createOpenAIEvalHarness,
  createCorpusGroundingPath,
  OPENAI_CHAT_URL,
  AI_GATEWAY_CHAT_URL,
  DEFAULT_JUDGE_MODEL,
} from './synthesis/judge.js';
export type {
  OpenAIEvalHarnessOptions,
  CorpusDoc,
  CorpusGroundingOptions,
} from './synthesis/judge.js';

// Gate: gate, autonomy, commit.
export { gateProposal } from './gate/gate.js';
export type { GateDeps } from './gate/gate.js';
export { faithfulnessBarFor, reviewModeFor, indexingPolicyForCreation } from './gate/autonomy.js';
export {
  evaluateSynthesisLoopBudget,
  failedSynthesisLoopDimensions,
  hasSynthesisLoopCeiling,
  explainSynthesisLoopBudget,
  SYNTHESIS_LOOP_BUDGET_DIMENSIONS,
} from './gate/loop-budget.js';
export type {
  SynthesisLoopBudget,
  SynthesisLoopActuals,
  SynthesisLoopDimension,
  SynthesisLoopHalt,
} from './gate/loop-budget.js';
export { commitGate, entryFromGate } from './gate/commit.js';
export type { CommitOptions } from './gate/commit.js';

// Deterministic a11y + policy HARD gate (R4, FR-005/NFR-009) — the binary gate that beats the advisory
// LLM judge (R5, FR-006). Injected into `gateProposal` via `GateDeps.deterministicGate`.
export {
  defaultA11yChecker,
  checkPolicy,
  deterministicGateOverHtml,
  makeDeterministicGate,
} from './gate/deterministic-gate.js';
export type {
  A11yChecker,
  DeterministicCheck,
  DeterministicGate,
  DeterministicGateVerdict,
} from './gate/deterministic-gate.js';
export type { DeterministicVerdict, DeterministicCheckResult } from './contracts.js';

// Manifest grow/retire + the continuous-loop shape proposer.
export {
  findRoute,
  upsertRoute,
  retireRoute,
  activeRoutes,
  routesByOrigin,
  synthesizedRoutes,
} from './manifest/route-manifest.js';
export type { RouteOrigin } from './manifest/route-manifest.js';
export {
  asShapeChange,
  SHAPE_DIMENSIONS,
  createShapeProposer,
  // M1 (realized): the gated model-driven shape backend behind the §14 proposers (same interface).
  filterByShapeModel,
  createOpenAIShapeModelBackend,
  DEFAULT_SHAPE_MODEL_SCORE,
  DEFAULT_SHAPE_MODEL,
  SHAPE_OPENAI_CHAT_URL,
} from './shape/propose-shape.js';
export type {
  ShapeProposer,
  ShapeProposerInputs,
  ShapeCandidate,
  ShapeModelBackend,
  OpenAIShapeModelOptions,
} from './shape/propose-shape.js';
// The REALIZED creds-free `rendering` proposer + the traffic rollup it reads (the supply-side
// counterpart to the demand ledger).
export {
  proposeRendering,
  currentTierOf,
  targetTierFor,
  DEFAULT_PREBAKE_REQUESTS,
  DEFAULT_CACHE_REQUESTS,
} from './shape/propose-rendering.js';
export type {
  RenderingProposal,
  RenderingThreshold,
  CachePolicy,
  ProposeRenderingOptions,
} from './shape/propose-rendering.js';
// The REALIZED creds-free `ia-linking` proposer: internal links between CO-DEMANDED routes, derived
// from the demand rollup + the existing IA (no model — token co-demand). Richer semantic-graph
// backend stays a gated seam (TODO(M1)).
export {
  proposeIaLinking,
  DEFAULT_LINK_SIMILARITY,
  DEFAULT_LINK_DEMAND,
} from './shape/propose-ia-linking.js';
export type {
  IaLinkingProposal,
  IaLinkingThreshold,
  ProposeIaLinkingOptions,
} from './shape/propose-ia-linking.js';
// The REALIZED creds-free `composition` proposer: SECTION REUSE — propagate a kit's common section to
// the routes of that kit missing it (no model — section dominance over the manifest).
export {
  proposeComposition,
  DEFAULT_REUSE_RATIO,
  DEFAULT_MIN_KIT_ROUTES,
} from './shape/propose-composition.js';
export type { CompositionProposal, CompositionThreshold } from './shape/propose-composition.js';
// The REALIZED creds-free `island` proposer: promote INTERACTIVITY where ENGAGEMENT warrants, from the
// traffic rollup + the existing IA (no model — engagement floor over the interactive-island vocabulary).
export {
  proposeIsland,
  DEFAULT_INTERACTIVITY_ENGAGEMENT,
  DEFAULT_INTERACTIVE_ISLANDS,
  DEFAULT_INTERACTIVITY_ISLAND,
} from './shape/propose-island.js';
export type {
  IslandProposal,
  IslandThreshold,
  ProposeIslandOptions,
} from './shape/propose-island.js';
export {
  foldTraffic,
  trafficRollupFromSpool,
  TRAFFIC_ROLLUP_VERSION,
} from './shape/traffic-rollup.js';
export type {
  TrafficRollup,
  TrafficRouteStat,
  TrafficMeta,
  TrafficRollupOptions,
  TrafficSpool,
} from './shape/traffic-rollup.js';

// The spec-OPEN synthesis swap-points (028), realized as typed extension points: the interfaces +
// their deterministic, vendor-free DEFAULT adapters. A model/live-infra backend slots in behind the
// same interface (TODO(M1/M2) in seams.ts) without changing the pipeline.
export {
  // clustering backend
  tokenJaccardBackend,
  similarityFnOf,
  // the warmable-seam bridge: pre-embed an opt-in semantic backend/resolver before the sync step
  // (a no-op for the deterministic floor seams, which are not warmable).
  isWarmable,
  warmSeam,
  // near-duplicate resolver
  exactUrlResolver,
  // indexing-promotion policy: the conservative default + the REALIZED engagement-driven promoter
  noindexUntilThresholdPolicy,
  createEngagementThresholdPolicy,
  engagementThresholdPolicy,
  // the PROBATION indexing policy (route-creation mode 'probation'): born
  // noindex-monitored, graduated to index once it clears the probation engagement window.
  createProbationIndexingPolicy,
  probationIndexingPolicy,
  promoteManifestIndexing,
  DEFAULT_PROMOTION_ENGAGEMENT,
  DEFAULT_PROMOTION_FAITHFULNESS,
  // manifest writer (reviewed-pr vs direct): the in-memory default + the REALIZED fs/git-level writer
  directManifestWriter,
  createFsManifestWriter,
  // B3 (was TODO M2): the LIVE-GIT pull-request writer — clone → write → branch/commit → push →
  // open a PR via the injected @ever-zero/git-* control-plane seam (CON-001).
  createGitPullRequestManifestWriter,
  nodeFs,
  // the bundled seam set + resolver
  DEFAULT_SEAMS,
  resolveSeams,
  // the self-improvement loop-stage kernel point (013) the synthesis stage registers on
  LoopPoint,
} from './seams.js';
export type {
  SemanticSimilarityBackend,
  Warmable,
  NearDuplicateResolver,
  NearDuplicateOutcome,
  IndexingPromotionPolicy,
  RouteEngagement,
  EngagementThreshold,
  ManifestWriter,
  ManifestSink,
  ManifestWriteResult,
  WriteMode,
  FsManifestWriterOptions,
  FsLike,
  LoopStage,
  LoopStageRegistration,
  SynthesisSeams,
} from './seams.js';

// The typed contract surface (re-exports the runtime-shared shapes + the offline-only shapes).
export type {
  // shared (runtime-owned)
  UnmetSignal,
  DemandEvent,
  DemandLedgerEntry,
  DemandLedger,
  LayoutRef,
  RouteManifestEntry,
  // The canonical spec-028 route set; `SelfBuildingRouteManifest` is the IDENTICAL runtime-barrel
  // alias re-exported here so either name resolves to the same type (028 naming alignment).
  RouteManifest,
  SelfBuildingRouteManifest,
  DemandCluster,
  GroundingCheck,
  RouteProposal,
  ContentGap,
  DemandSpoolSink,
  // offline-only (this package)
  SeedData,
  ProposalEvals,
  ReviewMode,
  GateResult,
  ShapeDimension,
  ShapeChange,
  AnomalyVerdict,
  PiiScrubber,
  EvalHarness,
  PreviewRenderer,
  EverStore,
  GroundingPath,
  SynthesisPipeline,
} from './contracts.js';
export { isRouteProposal, isContentGap, UNMET_SIGNALS, normalizeIntent } from './contracts.js';

// 030 partial-fail (Decision B): FLAG a partially-failed background-built block
// as "still generating" (`_generating: true`) so `@ever-zero/kit-html` can surface the optional inert
// indicator (default a tiny animated `0`). Creds-free + additive — a `'live'` build is never flagged.
export {
  isStillGenerating,
  markStillGenerating,
  markStillGeneratingFor,
} from './incomplete.js';
export type { IncompleteBlock } from './incomplete.js';

/* ----------------------------------------------------------------------------- the plugin */

/**
 * The `0 synthesize` CLI command — the offline pass's entry point. The self-building pipeline runs
 * OFFLINE (build/warm time + on a schedule, NFR-006), so it is surfaced as a command. The command is
 * now a thin MANUAL TRIGGER over the REALIZED self-improvement loop stage: it builds the same
 * concrete {@link LoopStage} (`synthesisLoopStage`, pipeline.ts) a scheduler would and runs one turn
 * (rollup → cluster → ground-check → propose/gap → gate → commit), returning the committed entries.
 *
 * The loop stage itself is real and creds-free; it is ALSO exported (`synthesisLoopStage`) so a
 * kernel/scheduler can register and drive it directly. When the kernel publishes a typed loop-stage
 * registration point, the plugin registers there too — the stage + pipeline + seams do not change.
 */
function synthesizeCommand(): CommandContribution {
  return {
    name: 'synthesize',
    run: async (deps: unknown) => {
      // The kernel/runtime injects the resolved seams (store, spool, grounding, evals, preview).
      // The command context is not yet a typed kernel surface, so it arrives as `unknown`; validate
      // + narrow it here (a clear error beats a cryptic downstream failure) instead of a blind cast,
      // then run exactly one loop-stage turn — the same stage a scheduler drives.
      assertPipelineDeps(deps);
      return synthesisLoopStage(deps).run();
    },
  };
}

/**
 * The `@ever-zero/plugin-self-building` plugin. Contributes the offline synthesis pass TWO ways, both
 * accumulating (they coexist with every other contribution):
 *   - on `CommandPoint` as the `0 synthesize` command — the MANUAL trigger;
 *   - on the kernel's `LoopPoint` as the self-improvement loop stage (`registerSynthesisLoop`) — so
 *     the offline pass ACTUALLY schedules, driven by the kernel's loop on its own turns (013, §8.1).
 *
 * Both run the SAME `runSynthesis` pass over the seams the kernel injects; registering the loop stage
 * is what wires the previously-orphaned stage object onto a scheduler. Creds-free (CON-001, NFR-006).
 */
export default definePlugin({
  name: '@ever-zero/plugin-self-building',
  register(reg) {
    reg.get(CommandPoint).add(synthesizeCommand());
    // Register the synthesis stage on the kernel loop point so the offline pass schedules (013).
    registerSynthesisLoop(reg);
  },
});

/** Package version marker (kept for parity with sibling @ever-zero/* packages). */
export const VERSION = '0.0.0';
