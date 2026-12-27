/**
 * Demand harvest + route-synthesis interfaces (028-self-building-routes).
 *
 * Barrel for the RUNTIME side of self-building: the serve-time unmet-demand harvest (append-only,
 * fire-and-forget, the request path stays cache-first) and the typed route-synthesis shapes the
 * request path produces / the offline @ever-zero/plugin-self-building pass consumes. The offline
 * pipeline (genesis → rollup → cluster → ground-check → propose/gap → gate → commit) is NOT here.
 */

export type {
  UnmetSignal,
  ResolvedHit,
  DemandEventKind,
  DemandEvent,
  DemandLedgerEntry,
  DemandLedger,
  LayoutRef,
  RouteManifestEntry,
  // Decision 2 — the demand→sitemap hit-count promotion threshold (Governance, §14/§11).
  SitemapPromotionConfig,
  RoutePromotionState,
  // Canonical name for the self-building route manifest concept (028). The bare `RouteManifest`
  // name at the package top level is the 003 data-model manifest (types.ts); to avoid two top-level
  // names for one concept we expose the self-building manifest under the explicit, qualified name
  // `SelfBuildingRouteManifest` (defined in ./contracts.js). `RouteManifest` below is the BACK-COMPAT
  // alias for direct importers of this subpath (`@ever-zero/runtime/demand`), where the un-prefixed name
  // is unambiguous — additive, never removed.
  SelfBuildingRouteManifest,
  RouteManifest,
  DemandCluster,
  GroundingCheck,
  RouteProposal,
  ContentGap,
  SynthesisPipeline,
} from './contracts.js';
export {
  DEMAND_EVENT_KINDS,
  DEMAND_LEDGER_VERSION,
  isRouteProposal,
  isContentGap,
  isUnmetSignal,
  isDemandEvent,
  // Decision 2 — the demand→sitemap hit-count promotion gate (Governance, §14/§11).
  DEFAULT_SITEMAP_PROMOTION_HITS,
  resolveSitemapPromotionHits,
  isSitemapPromotable,
  indexingFor,
} from './contracts.js';

export {
  UNMET_SIGNALS,
  INTENT_SCRUB_PATTERNS,
  normalizeIntent,
  routeMiss,
  searchNoResult,
  agentAbsentResource,
  lowFaithfulness,
} from './signals.js';
export { DemandSpool, type DemandSpoolSink, type DemandSpoolOptions } from './spool.js';

// The committed `.ever/` store seam + the two creds-free implementations: the in-memory default and
// the DURABLE filesystem-backed store (writes survive the process; §14 layout, FR-014).
export { InMemoryEverStore, FsEverStore, nodeFsEverStore } from './store.js';
export type {
  EverStore,
  FsEverStoreFs,
  FsEverStoreOptions,
} from './store.js';
export {
  DemandHarvester,
  harvest,
  defaultDemandSpool,
  defaultDemandHarvester,
  setDefaultDemandHarvester,
} from './harvest.js';
