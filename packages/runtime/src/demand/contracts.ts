/**
 * Self-building route-synthesis interfaces (028, §8.1 / §14 / §52).
 *
 * AUTHORITATIVE SHAPE: docs/specs/028-self-building-routes/contracts/self-building.ts. The OFFLINE
 * synthesis pipeline (genesis → rollup → cluster → ground-check → propose/gap → gate → commit)
 * lives in `@ever-zero/plugin-self-building`. The RUNTIME owns only the SERVE-TIME harvest (append a
 * cheap, fire-and-forget unmet-demand event) plus the typed shapes the request path produces and
 * the synthesis pipeline consumes. These are mirrored here STRUCTURALLY (the M0 seam pattern) so
 * the runtime's demand harvest compiles standalone and the self-building plugin lines up field-for
 * -field.
 *
 * TODO(M0): when `@ever-zero/plugin-self-building` publishes the shared contract, collapse the shared
 *   shapes (DemandEvent, UnmetSignal, DemandLedger, RouteProposal, RouteManifestEntry, ContentGap,
 *   SynthesisPipeline) to a re-export.
 *
 * Everything written to `.ever/` is DATA, not code (Principle 1, NFR-001). The request path only
 * APPENDS a demand event; all clustering/grounding/synthesis is OFFLINE, never per-request.
 */

// ---- demand harvesting (§8.1 — the four unmet-demand signals) ------------------------------

/** The four unmet-demand signals named verbatim in §8.1. */
export type UnmetSignal =
  | 'route-miss' // a 404 / no matching manifest route
  | 'search-no-result' // an internal-search query with no good result
  | 'agent-absent-resource' // an agent (MCP) request for a resource that doesn't exist
  | 'low-faithfulness'; // a route exists but the data can't satisfy it

/** The supply-side counterpart kind: a request that WAS satisfied (the §8.1 traffic side). */
export type ResolvedHit = 'resolved-hit';

/** Every `DemandEvent.kind` — the four unmet signals plus the supply-side resolved-hit. */
export type DemandEventKind = UnmetSignal | ResolvedHit;

/** A single observed demand signal the request path appends (fire-and-forget). */
export interface DemandEvent {
  kind: DemandEventKind;
  /** normalized, PII-scrubbed intent — never the raw URL/query (FR-016). */
  intent: string;
  /** when the event was observed (ISO 8601). */
  at: string;
  /** resolved-hit only: request count / tier hit-miss / generation cost (§8.1 traffic side). */
  meta?: Record<string, unknown>;
}

/** Every `DemandEvent.kind`, for iteration/validation (the four unmet signals + resolved-hit). */
export const DEMAND_EVENT_KINDS: readonly DemandEventKind[] = [
  'route-miss',
  'search-no-result',
  'agent-absent-resource',
  'low-faithfulness',
  'resolved-hit',
] as const;

export interface DemandLedgerEntry {
  intent: string;
  signal: UnmetSignal;
  count: number;
  lastSeen: string;
  exemplars: string[]; // a few scrubbed exemplars for the operator
}

/** The schema version the runtime-side demand ledger shape emits (§8.1). Bumped on shape change. */
export const DEMAND_LEDGER_VERSION = '1';

/** The .ever/demand/ ledger: versioned, diffable, committed alongside the traffic rollup (§8.1). */
export interface DemandLedger {
  version: string;
  entries: DemandLedgerEntry[];
}

// ---- route manifest (the site's shape — DATA in .ever/, §14, §11) --------------------------

/** A kit/island composition REFERENCE (§9.2) — never committed component code (NFR-001). */
export interface LayoutRef {
  kit: string;
  islands: string[];
}

export interface RouteManifestEntry {
  url: string; // concrete or patterned URL; stable + crawlable (Principle 11, NFR-004)
  intent: string; // what the route is for; drives the Agent at render time (Principle 2)
  groundingQuery: string; // the query that backs it — provenance; asserts no facts (Principle 5)
  layout: LayoutRef;
  origin: 'genesis' | 'synthesis' | 'authored';
  status: 'active' | 'retired';
  /**
   * Whether the route is in the sitemap (`index`) or held out of it (`noindex`). A synthesized route
   * is born `noindex` and promoted to `index` only once it is committed + eval-passed AND has earned
   * at least `demand.sitemapPromotionHits` real requests (RESOLVED, Governance — the hit-count
   * threshold; see {@link SitemapPromotionConfig} / {@link isSitemapPromotable}). Genesis/authored
   * routes are `index` from birth. Never demoted here (promotion is one-way; §11, NFR-004).
   */
  indexing?: 'index' | 'noindex';
}

// ---- sitemap promotion: the hit-count threshold (RESOLVED, Governance — §14 / §11) -----------

/**
 * The operator-facing `demand.*` config the sitemap-promotion gate reads. Additive: the single knob
 * is optional and defaults to a near-current value (see {@link DEFAULT_SITEMAP_PROMOTION_HITS}).
 */
export interface SitemapPromotionConfig {
  /**
   * The hit-count threshold N: a committed + eval-passed synthesized route is promoted into the
   * sitemap (`noindex → index`) only after it has received at least N real requests. DEFAULT
   * {@link DEFAULT_SITEMAP_PROMOTION_HITS} (= 1) so behavior is near-current (a single real hit on a
   * committed, eval-passed route promotes it — the prior implicit behavior) while the knob exists to
   * raise the bar (e.g. require sustained demand before exposing a synthesized URL to crawlers). A
   * non-positive / non-finite value is treated as the default by {@link resolveSitemapPromotionHits}.
   */
  sitemapPromotionHits?: number;
}

/**
 * The default hit-count threshold for sitemap promotion (Decision 2 default). Chosen as `1` so the
 * shipped behavior is the LEAST surprising / closest to today's: a synthesized route that is
 * committed + eval-passed AND has been hit at least once is promoted, exactly as before the knob
 * existed — while raising `demand.sitemapPromotionHits` lets an operator demand sustained real demand
 * (>1) before a synthesized URL enters the sitemap, the conservative anti-thin-content / anti-
 * manufactured-demand lever the §8.1 research brief flagged as a Governance value.
 */
export const DEFAULT_SITEMAP_PROMOTION_HITS = 1;

/**
 * The promotion inputs for ONE route — the committed + eval-passed gates plus its REAL-request count.
 * The hit count is the per-route demand the runtime already records (the `requestCount` on a
 * `RouteDemand` from the traffic recorder, ../traffic/record.ts) — REUSED here, not a new store.
 */
export interface RoutePromotionState {
  /** The route is committed into the manifest as a real, addressable URL (§14). */
  committed: boolean;
  /** The route's render cleared the faithfulness/eval floor (§9.1 / §8.1 anti-thin-content). */
  evalPassed: boolean;
  /** The count of REAL requests this route has served (RouteDemand.requestCount, §8.1). */
  hits: number;
}

/** The authoritative route set, committed to .ever/ as versioned, diffable DATA (§14, §11). */
export interface RouteManifest {
  version: string;
  routes: RouteManifestEntry[];
}

/**
 * Canonical, disambiguated name for the self-building route manifest (028) — distinct from the 003
 * data-model `RouteManifest` (types.ts) that the package also exports at top level. This subpath's
 * `RouteManifest` is kept as a back-compat alias (it is unambiguous WITHIN `@ever-zero/runtime/demand`),
 * while consumers that pull from the package root should prefer `SelfBuildingRouteManifest`. Additive
 * — both names resolve to the same shape; neither is removed (028 P2 naming consolidation).
 */
export type SelfBuildingRouteManifest = RouteManifest;

// ---- synthesis (§8.1 — cluster → ground-check → propose/gap) -------------------------------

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
  groundingQuery?: string; // present iff viable — the query that backs the route
  faithfulness?: number; // judge score; a floor applies (anti-thin-content, §8.1)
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

// ---- the offline pipeline surface (consumed; impl in @ever-zero/plugin-self-building) -----------

/**
 * The synthesis pipeline. The runtime IMPLEMENTS only `harvest` (serve-time, here); the rest is the
 * OFFLINE @ever-zero/plugin-self-building pass. Declared here so the runtime's harvest seam lines up with
 * the consumer.
 */
export interface SynthesisPipeline {
  /** GENESIS — seed IA → initial route manifest (offline; @ever-zero/plugin-self-building). */
  genesis(seed: unknown): Promise<RouteManifest>;
  /** HARVEST — serve-time side-effect: append one unmet-demand event. Cheap, fire-and-forget. */
  harvest(event: DemandEvent): void;
  /** ROLLUP — OFFLINE: fold spooled events into the .ever/demand/ ledger, PII-scrubbed. */
  rollup(): Promise<DemandLedger>;
  cluster(ledger: DemandLedger): Promise<DemandCluster[]>;
  groundCheck(cluster: DemandCluster): Promise<GroundingCheck>;
  propose(check: GroundingCheck): Promise<RouteProposal | ContentGap>;
}

/** Type guards distinguishing the viable/unviable branch (the load-bearing guardrail, §8.1). */
export function isRouteProposal(x: RouteProposal | ContentGap): x is RouteProposal {
  return 'url' in x;
}
export function isContentGap(x: RouteProposal | ContentGap): x is ContentGap {
  return 'reason' in x;
}

/**
 * Resolve the effective sitemap-promotion hit threshold from config — the configured
 * `demand.sitemapPromotionHits` when it is a positive finite number, else the documented
 * {@link DEFAULT_SITEMAP_PROMOTION_HITS}. A non-positive/non-finite knob never DISABLES the gate
 * (it falls back to the default), so an operator can only RAISE the bar, never silently open it.
 *
 * @param config the resolved `demand` config block (or `undefined` for the default)
 */
export function resolveSitemapPromotionHits(config?: SitemapPromotionConfig): number {
  const n = config?.sitemapPromotionHits;
  return typeof n === 'number' && Number.isFinite(n) && n > 0
    ? Math.trunc(n)
    : DEFAULT_SITEMAP_PROMOTION_HITS;
}

/**
 * The Decision-2 gate: is a synthesized route eligible to be promoted into the sitemap? It is, iff it
 * is BOTH committed AND eval-passed AND has received at least N real requests, where N is
 * {@link resolveSitemapPromotionHits}`(config)`. This is the ONE place the hit-count threshold is
 * decided; it reuses the route's recorded `RouteDemand.requestCount` as the hit count (no new store).
 *
 * @param state the route's committed/eval-passed gates + its real-request count
 * @param config the `demand` config carrying the optional `sitemapPromotionHits` threshold
 */
export function isSitemapPromotable(
  state: RoutePromotionState,
  config?: SitemapPromotionConfig,
): boolean {
  if (!state.committed || !state.evalPassed) return false;
  const hits = typeof state.hits === 'number' && Number.isFinite(state.hits) ? state.hits : 0;
  return hits >= resolveSitemapPromotionHits(config);
}

/**
 * Resolve a route's `indexing` value under the Decision-2 threshold: `'index'` iff
 * {@link isSitemapPromotable}, else `'noindex'` (the conservative born-noindex default for a route
 * that has not yet earned promotion). Pure — never demotes a caller's already-`index` route on its
 * own; the caller composes this with its never-demote rule (promotion is one-way, §11).
 *
 * @param state the route's committed/eval-passed gates + its real-request count
 * @param config the `demand` config carrying the optional `sitemapPromotionHits` threshold
 */
export function indexingFor(
  state: RoutePromotionState,
  config?: SitemapPromotionConfig,
): 'index' | 'noindex' {
  return isSitemapPromotable(state, config) ? 'index' : 'noindex';
}

/** True iff `kind` is one of the four §8.1 unmet-demand signals (excludes `resolved-hit`). */
export function isUnmetSignal(kind: unknown): kind is UnmetSignal {
  return (
    kind === 'route-miss' ||
    kind === 'search-no-result' ||
    kind === 'agent-absent-resource' ||
    kind === 'low-faithfulness'
  );
}

/**
 * Structural guard for a well-formed {@link DemandEvent} — a known `kind`, a string `intent`, and a
 * string `at`. Useful for an offline rollup validating events drained from an untrusted/file spool
 * before folding them into the ledger.
 *
 * @param x an unknown value (e.g. a JSON-parsed spool entry)
 */
export function isDemandEvent(x: unknown): x is DemandEvent {
  if (typeof x !== 'object' || x === null) return false;
  const e = x as Record<string, unknown>;
  return (
    (isUnmetSignal(e['kind']) || e['kind'] === 'resolved-hit') &&
    typeof e['intent'] === 'string' &&
    typeof e['at'] === 'string'
  );
}
