/**
 * Contract: the provider seams and build-phase surface for TPR.
 *
 * Feature: 012-traffic-prerender (TPR)
 * Traces: design §8 / §8.1 (tiers, signal-in-repo), §52/Table 26 (rank → prebake/demote),
 *         §75.4 (PERSIST telemetry feeds §8.1), §76.6 (the loop), Appendix L (provider seams).
 *
 * DESIGN SKETCH of the TypeScript interfaces every implementation must satisfy.
 * All four are SWAPPABLE providers behind the kernel (constitution §8/§9, NFR-009):
 * the MVP defaults (request-log source, unstorage cache, isomorphic-git writer) sit
 * behind these interfaces and are selected by token in `ever.yml`.
 *
 * ── AS-BUILT RECONCILIATION (additive; nothing below removed) ────────────────────
 * Shipped in `@ever-zero/runtime`. The seams below map to real exports as follows:
 *   DemandRecord            → `RouteDemand` (rolled-up) + `DemandSignal` (per-request atom)
 *                             `packages/runtime/src/{types,hooks}.ts`. Mapping: count→requestCount,
 *                             tier(+hit) is captured per-request as `tier`/`cacheHit`; the rolled-up
 *                             row carries the `tierHits` distribution + `prebakeCandidate`.
 *   DemandSource.collect()  → realised by the `request:served` hook (default request-log) and the
 *                             deploy-layer `TrafficIngestAdapter` (host analytics, e.g.
 *                             `packages/plugins/deploy-cloudflare/src/zone-analytics.ts`). A
 *                             standalone `DemandSource` with `collect(window)` is forward-looking (G5).
 *   DemandRecorder          → `TrafficRecorder` (`packages/runtime/src/traffic/record.ts`).
 *                             `record(...)` matches; planned `drain()` → `snapshot()` (immutable
 *                             point-in-time copy) + a separate `reset()`.
 *   RollupWriter.rollup()   → `rollup(recorder, promotion?, now?, options?)` produces the
 *                             `TrafficArtifact`; the Git WRITE/COMMIT is the kernel/GitProvider's job
 *                             (`Runtime.rollupTraffic()`), so the shipped fn returns the artifact, not
 *                             `{ summary, path, commit }`. `packages/runtime/src/traffic/rollup.ts`.
 *   Ranker.rank() + Prebaker.prebake()
 *                           → combined in `selectPrebakeTargets(artifact, manifest, head?)` →
 *                             `PrebakeTarget[]` (candidates first, then top-N by requestCount,
 *                             manifest-intersected) + `Runtime.warm(manifest)` →
 *                             `WarmResult { prebaked, attempted?, failed? }`.
 *                             `packages/runtime/src/tiers/tier0-prebake.ts`, `runtime.ts`.
 *   HeadSet / reproducibleKey / coverage / PromotionEvent diff
 *                           → DESIGN INTENT not yet materialised; the shipped bound is the fixed
 *                             `DEFAULT_PREBAKE_HEAD = 20`, and `Promotion` records cheaper-only tier
 *                             transitions (3→1→2→0) rather than a promote/demote event diff
 *                             (`packages/runtime/src/tiers/promote.ts`; research.md G1, G4).
 *   No-DB guard             → `assertCommittedOnly()` → `WarmReachedDbError`
 *                             (`packages/runtime/src/tiers/tier0-prebake.ts`, `errors.ts`).
 * The interfaces below remain the target shape; they are not removed.
 */

import type { TrafficSummary, HeadPolicy, DemandSourceId } from './traffic-summary.schema';

type Route = string;
type Tier = 0 | 1 | 2 | 3;
type DataVersion = string;

/** The raw per-route observation recorded while serving (FR-001). */
export interface DemandRecord {
  route: Route;
  count: number;
  lastSeen: string;
  tier: Tier;
  hit: boolean;
  cost: number;
  audience?: 'human' | 'agent'; // reserved, unset in MVP (research D8)
  source: DemandSourceId;
}

/**
 * SEAM 1 — DemandSource (FR-012/013, NFR-007).
 * Default `request-log`; optional host-analytics plugins normalise into the SAME record
 * so downstream prebake logic is identical regardless of source (§8.1). Ingested data is
 * DATA only — collect() MUST NOT execute anything from the source (NFR-007).
 */
export interface DemandSource {
  readonly id: DemandSourceId;
  collect(window: { start: string; end: string }): AsyncIterable<DemandRecord>;
}

/**
 * SEAM 2 — DemandRecorder (FR-001).
 * Hooked at the runtime PERSIST stage: `telemetry.record(intent, tier, cost)` (§75.4).
 * Buffers records; the buffer is snapshotted at rollup start (concurrent-rollup edge case).
 */
export interface DemandRecorder {
  record(input: { route: Route; tier: Tier; hit: boolean; cost: number }): void;
  /** point-in-time drain for the rollup (consistent snapshot). */
  drain(): DemandRecord[];
}

/**
 * SEAM 3 — Rollup writer (FR-002/003/004).
 * Aggregates records into a TrafficSummary and COMMITS it via the GitProvider to
 * `.ever/traffic/summary@<date>.json` (+ latest.json). One commit per cycle (§76.6).
 * Writes DATA into the data repo only — never code (constitution §1, NFR-003).
 */
export interface RollupWriter {
  rollup(input: {
    records: DemandRecord[];
    dataVersion: DataVersion;
    source: DemandSourceId;
    window: { start: string; end: string };
  }): Promise<{ summary: TrafficSummary; path: string; commit: string }>;
}

/** Ranking outputs — one list, two uses (FR-014). */
export interface RankedRoute {
  route: Route;
  rank: number;
  count: number;
  cumulativeShare: number;
}

export interface DemandRanking {
  fromSummary: string; // summary.generatedAt
  ranked: RankedRoute[];
}

export interface HeadSet {
  dataVersion: DataVersion;
  policy: HeadPolicy;
  routes: Route[];
  coverage: number;
  reproducibleKey: string; // hash(rankingId, dataVersion, policy) — FR-010
}

export interface PromotionEvent {
  route: Route;
  kind: 'promote' | 'demote';
  fromRank?: number;
  toRank?: number;
  reason: 'demand-rose' | 'demand-fell' | 'content-removed' | 'seed';
}

/**
 * SEAM 4 — Ranker + Prebaker (FR-005/006/007/008/009/010).
 * Pure function of COMMITTED inputs (summary + data at dataVersion). MUST NOT reach the
 * production DB (FR-009, NFR-002). Same inputs → same HeadSet on any target (FR-010, NFR-005).
 */
export interface Ranker {
  /** rank routes by demand from a committed summary (FR-005). */
  rank(summary: TrafficSummary): DemandRanking;
}

export interface Prebaker {
  /**
   * Select + bake the head (FR-006/008). Routes not in the head fall to the tail path
   * (on-demand + Tier-1 cache, FR-007). Output is emitted to `ever.output/` OUTSIDE the
   * repo (NFR-003); only the summary is committed.
   *
   * `summary === null` => cold-start / missing-summary => empty head, build succeeds
   * (research D3/D4).
   */
  prebake(input: {
    summary: TrafficSummary | null;
    ranking: DemandRanking | null;
    policy: HeadPolicy;
    dataVersion: DataVersion;
    /** routes present at dataVersion — used to drop phantom routes for removed content. */
    presentRoutes: ReadonlySet<Route>;
    previousHead?: HeadSet;
  }): Promise<{ head: HeadSet; promotions: PromotionEvent[] }>;
}

/**
 * BUILD/CLI surface (informative, not a TS module).
 *
 *   0 build    SEQUENTIAL: transform (Oxc) -> rank -> prebake(head) -> emit ever.output/  (§5537)
 *              never reaches the production DB; reproducible from the committed repo (NFR-002).
 *
 *   0 deploy [--prod]
 *              reports the baked set, e.g.:
 *                "+ build · 31 routes prebaked (94% of traffic)   ← traffic-aware prebake (§8.1)"
 *              (design §4851) — i.e. HeadSet.routes.length and HeadSet.coverage.
 *
 *   git log .ever/traffic/
 *              shows demand shift release over release; revert a summary commit to revert a
 *              bad prebake set (FR-011, NFR-004, §6242).
 */
