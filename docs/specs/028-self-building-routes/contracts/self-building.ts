/**
 * Contract: @ever-zero/plugin-self-building — the demand-driven route-synthesis surface.
 *
 * Feature 028-self-building-routes. This is the typed shape of the genesis + harvest +
 * synthesis pipeline (§8.1 "Demand-aware rendering: the signal that prebakes *and* grows the
 * site"; §14 genesis + the self-improvement loop; §52 Table 26). The request path appends
 * unmet demand (cheap, serve-time, fire-and-forget); everything else is an OFFLINE pass that
 * reads committed demand + committed data and emits DATA: a route-manifest diff, a demand
 * ledger, and content-gap logs — never component code (Constitution Principle 1).
 *
 * The pipeline is: harvest -> rollup -> cluster -> groundCheck -> propose -> gate -> commit.
 * A viable cluster becomes a grounded route; an unviable cluster becomes a logged content gap
 * (never a thin page — §8.1 guardrail; Principle 5). The loop grows SHAPE under a gate; what a
 * page asserts about the data changes only under review (§14 "Bounded autonomy over shape, not
 * truth"; §52 close).
 *
 * Implementation lives in packages/plugins/self-building/src + packages/runtime/src/demand (NOTE:
 * the plugin is under packages/plugins/, not packages/self-building/). The plugin carries NO vendor
 * dependency: it imports core interface types and CONSUMES the eval harness, grounding path, and
 * preview machinery as integration points.
 *
 * AS SHIPPED: the shared shapes below (DemandEvent, UnmetSignal, DemandLedger(+Entry), DemandCluster,
 * GroundingCheck, RouteProposal, ContentGap, RouteManifest(+Entry), LayoutRef) are OWNED by
 * @ever-zero/runtime (runtime/src/demand/contracts.ts) so the serve-time harvest compiles standalone, and
 * @ever-zero/plugin-self-building RE-EXPORTS them plus the offline-only shapes (SeedData, GateResult,
 * ShapeChange, and the additive seam/policy shapes appended at the end of this file). This .ts is the
 * AUTHORITATIVE shape reference; the runtime mirror lines up field-for-field (M0 collapse to one
 * @ever-zero/core contract is a documented TODO). See NFR-008.
 *
 * SEAM STATUS (now real, creds-free): three of the five FR-020 seams have had their non-default
 * backends REALIZED creds-free behind the SAME interfaces below — the engagement-driven
 * IndexingPromotionPolicy (engagementThresholdPolicy / promoteManifestIndexing), the filesystem
 * PR-vs-direct ManifestWriter (createFsManifestWriter, with FsManifestWriterOptions / FsLike), and the
 * LoopStage (synthesisLoopStage / SYNTHESIS_LOOP_STAGE_NAME). The embedding-cosine
 * SemanticSimilarityBackend and the semantic-overlap NearDuplicateResolver stay seams (each needs an
 * injected embedder; CON-001); the live-Git-creds PR-OPENING ManifestWriter ('git-pull-request') and a
 * fully git-backed EverStore stay TODO(M2). See the seam interfaces' docblocks below for specifics.
 */

// ---------------------------------------------------------------------------
// Seed + route manifest (the site's shape — DATA in .ever/, §14, §11)
// ---------------------------------------------------------------------------

export interface SeedData {
  /** a handful of content/ files — the facts the site starts from */
  content: string[];
  /** brand/style tokens (§9.2 kit inputs, not facts about the business) */
  brandTokens: Record<string, unknown>;
  /** one or two declared intents, e.g. "a jobs directory" */
  intents: string[];
}

/** A kit/island composition REFERENCE (§9.2) — never committed component code (NFR-001). */
export interface LayoutRef {
  kit: string;
  islands: string[];
}

export interface RouteManifestEntry {
  /** concrete or patterned URL; stable + crawlable (Principle 11, NFR-004) */
  url: string;
  /** what the route is for; drives the Agent at render time (Principle 2) */
  intent: string;
  /** the query that backs it — provenance; the fact source (Principle 5). Asserts no facts. */
  groundingQuery: string;
  layout: LayoutRef;
  origin: 'genesis' | 'synthesis' | 'authored';
  status: 'active' | 'retired';
  /**
   * Indexing state. Synthesized routes are born `noindex` (`noindexUntilThresholdPolicy`) and
   * promoted `noindex → index` by the engagement-driven promoter (IMPLEMENTED, creds-free —
   * `engagementThresholdPolicy` / `promoteManifestIndexing`); genesis routes are born `index`.
   * Only the governance VALUE (the exact promotion threshold) remains [NEEDS CLARIFICATION].
   */
  indexing?: 'index' | 'noindex';
}

/** The authoritative route set, committed to .ever/ as versioned, diffable DATA (§14, §11). */
export interface RouteManifest {
  version: string;
  routes: RouteManifestEntry[];
}

// ---------------------------------------------------------------------------
// Demand harvesting (§8.1 — the four unmet-demand signals)
// ---------------------------------------------------------------------------

/** The four unmet-demand signals named verbatim in §8.1. */
export type UnmetSignal =
  | 'route-miss' // a 404 / no matching manifest route
  | 'search-no-result' // an internal-search query with no good result
  | 'agent-absent-resource' // an agent (MCP) request for a resource that doesn't exist
  | 'low-faithfulness'; // a route exists but the data can't satisfy it

export interface DemandEvent {
  kind: UnmetSignal | 'resolved-hit';
  /** normalized, PII-scrubbed intent — never the raw URL/query (FR-016). */
  intent: string;
  at: string;
  /** resolved-hit only: request count / tier hit-miss / generation cost (§8.1 traffic side). */
  meta?: Record<string, unknown>;
}

export interface DemandLedgerEntry {
  intent: string;
  signal: UnmetSignal;
  count: number;
  lastSeen: string;
  exemplars: string[]; // a few scrubbed exemplars for the operator
}

/** The .ever/demand/ ledger: versioned, diffable, committed alongside the traffic rollup (§8.1). */
export interface DemandLedger {
  version: string;
  entries: DemandLedgerEntry[];
}

// ---------------------------------------------------------------------------
// Synthesis (§8.1 — cluster -> ground-check -> propose/gap)
// ---------------------------------------------------------------------------

export interface DemandCluster {
  candidateIntent: string;
  members: DemandLedgerEntry[];
  /** aggregate demand; MUST pass anomaly-gating before it can drive creation (FR-016). */
  weight: number;
}

/** The decisive yes/no: can the real grounding data answer this faithfully? (§8.1) */
export interface GroundingCheck {
  cluster: DemandCluster;
  canAnswerFaithfully: boolean;
  /** present iff viable — the query that backs the route */
  groundingQuery?: string;
  /** judge score; a floor applies (anti-thin-content, §8.1) */
  faithfulness?: number;
}

/** A candidate new route for a VIABLE cluster — exactly four fields, asserts no facts (§8.1). */
export interface RouteProposal {
  url: string;
  intent: string;
  groundingQuery: string;
  layout: LayoutRef;
  sourceCluster: DemandCluster;
}

/** A logged record of VIABLE demand the data can't back — never a page (§8.1 guardrail, FR-007). */
export interface ContentGap {
  intent: string;
  demand: number;
  reason: 'no-backing-data' | 'below-faithfulness-floor';
  exemplars: string[];
}

// ---------------------------------------------------------------------------
// Gate (§8.1 "eval-gate + preview"; §14 Gate; §52)
// ---------------------------------------------------------------------------

export interface GateResult {
  proposal: RouteProposal;
  /** one immutable preview URL per proposal (§76.3/§62). */
  previewUrl: string;
  evals: {
    faithfulness: number;
    policy: 'pass' | 'fail';
    a11y: 'pass' | 'fail';
    linkIntegrity: 'pass' | 'fail';
  };
  decision: 'admit' | 'reject';
  /** reviewed-PR by default; autonomous only where evals are trusted (FR-010). */
  reviewMode: 'reviewed-pr' | 'autonomous';
}

// ---------------------------------------------------------------------------
// Shape vs. truth (§14 "Bounded autonomy over shape, not truth"; §52)
// ---------------------------------------------------------------------------

export type ShapeDimension =
  | 'route-set' // add demand-synthesized routes; retire dead ones
  | 'ia-linking' // re-derive semantic IA / internal linking (not a folder tree)
  | 'composition' // which sections a page carries and in what order
  | 'island' // island/component selection & promotion (§9.2)
  | 'rendering'; // tier assignment, prebake set, cache policy

export interface ShapeChange {
  dimension: ShapeDimension;
  /** dimension-specific; always gated + preview-rendered + reversible (FR-012/013). */
  proposal: unknown;
  gate: GateResult;
}

// ---------------------------------------------------------------------------
// The pipeline surface (harvest -> rollup -> cluster -> groundCheck -> propose -> gate -> commit)
// ---------------------------------------------------------------------------

export interface SynthesisPipeline {
  /**
   * GENESIS — the loop's first turn (§14): derive the seed IA from minimal seed data and return
   * the initial route manifest. Eager-on-bootstrap; no human page tree (FR-001, FR-018).
   */
  genesis(seed: SeedData): Promise<RouteManifest>;

  /**
   * HARVEST — serve-time side-effect: append one unmet-demand event. Cheap, fire-and-forget; the
   * request path stays cache-first (FR-002, NFR-006). Implemented in packages/runtime.
   */
  harvest(event: DemandEvent): void;

  /**
   * ROLLUP — OFFLINE: fold spooled events into the versioned .ever/demand/ ledger, PII-scrubbed,
   * on a schedule. Reads/writes committed data only, never a production DB (FR-003, FR-016).
   */
  rollup(): Promise<DemandLedger>;

  /** CLUSTER — coalesce semantically related misses into candidate clusters (FR-004, §8.1). */
  cluster(ledger: DemandLedger): Promise<DemandCluster[]>;

  /**
   * GROUND-CHECK — the decisive yes/no for a cluster against the REAL grounding data, judged
   * faithful (FR-005). Reuses grounding + the faithfulness judge; does not reimplement them.
   */
  groundCheck(cluster: DemandCluster): Promise<GroundingCheck>;

  /**
   * PROPOSE — viable check -> a RouteProposal (URL + intent + grounding query + layout);
   * unviable check -> a ContentGap (never a page) (FR-006, FR-007, FR-017).
   */
  propose(check: GroundingCheck): Promise<RouteProposal | ContentGap>;

  /**
   * GATE — render the proposal into its own immutable preview, eval-score it, and admit/reject.
   * Route CREATION is held to a STRICTER gate than prebake/IA tweak (FR-008, FR-009, FR-011).
   */
  gate(proposal: RouteProposal): Promise<GateResult>;

  /**
   * COMMIT — an admitted proposal lands as a reviewable data diff to the route manifest in
   * .ever/ — reviewed-PR by default, versioned + reversible (FR-010, Principle 10).
   */
  commit(result: GateResult): Promise<RouteManifestEntry>;
}

/** Type guards distinguishing the viable/unviable branch (the load-bearing guardrail, §8.1). */
export function isRouteProposal(x: RouteProposal | ContentGap): x is RouteProposal {
  return 'url' in x;
}
export function isContentGap(x: RouteProposal | ContentGap): x is ContentGap {
  return 'reason' in x;
}

// ===========================================================================
// ADDITIVE — offline-only shapes & seams shipped in @ever-zero/plugin-self-building.
// (FR-019…FR-027, NFR-008/009.) These extend, never replace, the surface above.
// Authoritative declarations: packages/plugins/self-building/src/{contracts,config,seams,pipeline}.ts
// ===========================================================================

/** The named eval block carried by a GateResult (identical to the inline `evals` above). FR-009. */
export interface ProposalEvals {
  faithfulness: number;
  policy: 'pass' | 'fail';
  a11y: 'pass' | 'fail';
  linkIntegrity: 'pass' | 'fail';
}

/** When a proposal is rejected for below-bar faithfulness, the GateResult also carries `degradedTo`
 *  (the ContentGap the demand falls back to). The shipped GateResult adds this optional field. FR-017/021. */
export interface GateResultDegrade {
  degradedTo?: ContentGap;
}

/** An anomaly/rate-gating verdict for one cluster's aggregate weight (FR-016, FR-022). */
export interface AnomalyVerdict {
  allowed: boolean;
  effectiveWeight: number;
  reason: 'organic' | 'below-min-demand' | 'spike-anomaly' | 'too-few-exemplars' | 'too-recent-burst';
}

/** A PII scrub seam over one string before it enters committed `.ever/` (idempotent). FR-016. */
export interface PiiScrubber {
  scrub(text: string): string;
}

/** The committed `.ever/` store seam: route manifest, demand ledger, content-gap logs. FR-023. */
export interface EverStore {
  readManifest(): Promise<RouteManifest | undefined>;
  writeManifest(manifest: RouteManifest): Promise<void>;
  readLedger(): Promise<DemandLedger | undefined>;
  writeLedger(ledger: DemandLedger): Promise<void>;
  appendGap(gap: ContentGap): Promise<void>;
}

/** The eval harness, consumed as the faithfulness judge AND the proposal scorer (017). CON-001. */
export interface EvalHarness {
  judgeFaithfulness(intent: string, groundingRefs: readonly unknown[]): Promise<number>;
  scoreProposal(proposal: RouteProposal, previewUrl: string): Promise<ProposalEvals>;
}

/** The preview/environment machinery (§62): one immutable preview URL per proposal. CON-001. */
export interface PreviewRenderer {
  render(proposal: RouteProposal): Promise<string>;
}

/** The grounding/retrieval path (Principle 5); an empty array when nothing matches. CON-001. */
export interface GroundingPath {
  retrieve(query: string): Promise<readonly unknown[]>;
}

/** The clustering similarity backend (FR-020 seam 1); default token-Jaccard. */
export interface SemanticSimilarityBackend {
  readonly id: string;
  score(a: string, b: string): number;
}

/** Near-duplicate reconciliation against the committed manifest (FR-020 seam 2); default exact-URL. */
export type NearDuplicateOutcome =
  | { kind: 'novel'; proposal: RouteProposal }
  | { kind: 'duplicate'; gap: ContentGap };
export interface NearDuplicateResolver {
  readonly id: string;
  resolve(proposal: RouteProposal, manifest: RouteManifest | undefined): NearDuplicateOutcome;
}

/**
 * Indexing/sitemap promotion policy (FR-020 seam 3); default `noindexUntilThresholdPolicy`.
 * The engagement-driven promoter is now IMPLEMENTED creds-free behind this interface:
 * `createEngagementThresholdPolicy(threshold?)` / `engagementThresholdPolicy` (id 'engagement-threshold')
 * flip an existing synthesized route `noindex → index` once accrued engagement >= `EngagementThreshold.minEngagement`
 * (default `DEFAULT_PROMOTION_ENGAGEMENT` = 10) AND faithfulness still >= `minFaithfulness`
 * (default `DEFAULT_PROMOTION_FAITHFULNESS` = 0.8), and never demote. `promoteManifestIndexing(manifest, signals, policy?, version?)`
 * applies it purely across a manifest's synthesized routes. It reads the caller-supplied `RouteEngagement`;
 * the durable per-route engagement-signal store is the caller's seam (CON-001), TODO(M2).
 */
export interface RouteEngagement {
  engagement?: number;
  faithfulness?: number;
}
/** The engagement + faithfulness floors the engagement-driven promoter clears (defaults 10 / 0.8). */
export interface EngagementThreshold {
  minEngagement?: number;
  minFaithfulness?: number;
}
export interface IndexingPromotionPolicy {
  readonly id: string;
  indexingForNew(): 'index' | 'noindex';
  promote(entry: RouteManifestEntry, signal: RouteEngagement): 'index' | 'noindex';
}

/**
 * The manifest writer / PR-vs-direct (FR-020 seam 4); default `directManifestWriter` (in-memory).
 * The filesystem PR-vs-direct writer is now IMPLEMENTED creds-free behind this interface:
 * `createFsManifestWriter(options: FsManifestWriterOptions)` (id 'fs') writes `.ever/routes/manifest.json`
 * directly in `autonomous` mode (`landed: 'branch'`) and stages an un-merged `.ever/proposals/<slug>.json`
 * in `reviewed-pr` mode (`landed: 'pull-request'`, `pullRequest` = staged path) WITHOUT live Git creds,
 * via the injectable `FsLike` seam (default `nodeFs` = real node:fs/promises). The live-Git-creds
 * PR-OPENING writer (id 'git-pull-request') is the only remaining TODO(M2) behind this interface.
 */
export type WriteMode = 'reviewed-pr' | 'autonomous';
export interface ManifestWriteResult {
  entry: RouteManifestEntry;
  landed: 'branch' | 'pull-request';
  pullRequest?: string;
}
export interface ManifestSink {
  readManifest(): Promise<RouteManifest | undefined>;
  writeManifest(manifest: RouteManifest): Promise<void>;
}
export interface ManifestWriter {
  readonly id: string;
  write(next: RouteManifest, entry: RouteManifestEntry, mode: WriteMode, sink: ManifestSink): Promise<ManifestWriteResult>;
}
/** Options for the creds-free filesystem manifest writer (`createFsManifestWriter`). */
export interface FsManifestWriterOptions {
  everDir: string;          // REQUIRED — the .ever/ root
  manifestPath?: string;    // default 'routes/manifest.json'
  proposalsDir?: string;    // default 'proposals'
  indent?: number;          // default 2
  fs?: FsLike;              // default nodeFs (real node:fs/promises; no creds)
}
/** The minimal, injectable, creds-free fs surface the fs writer needs. */
export interface FsLike {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
}

/**
 * The self-improvement loop stage (FR-020 seam 5 / FR-024). Now IMPLEMENTED creds-free:
 * `synthesisLoopStage(deps | SelfBuildingPipeline, name?)` (pipeline.ts, default name
 * `SYNTHESIS_LOOP_STAGE_NAME` = 'self-building:synthesis') returns a concrete `{ name, run() }` whose
 * idempotent `run()` invokes `pipeline.runSynthesis()` and returns the entries committed this turn
 * (empty spool ⇒ []). A kernel/scheduler can register and drive it directly; the `0 synthesize`
 * command is a manual trigger over the same stage. Only the migration to a future *typed kernel
 * loop-stage registration point* (`013-self-improvement`) remains TODO(M1) — a registration change only.
 */
export interface LoopStage {
  readonly name: string;
  run(): Promise<RouteManifestEntry[]>;
}

/**
 * The SUPERSET pipeline surface as shipped: the SynthesisPipeline above (which stops at `propose`
 * in the runtime mirror) PLUS `gate` + `commit`. The shipped `SelfBuildingPipeline` implements this
 * full surface (genesis → harvest → rollup → cluster → groundCheck → propose → gate → commit).
 */
export interface OfflineSynthesisPipeline extends SynthesisPipeline {
  gate(proposal: RouteProposal): Promise<GateResult>;
  commit(result: GateResult): Promise<RouteManifestEntry>;
}
