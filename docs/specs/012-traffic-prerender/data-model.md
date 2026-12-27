# Data Model: Traffic-aware pre-rendering (TPR)

**Feature**: `012-traffic-prerender` · **Plan**: ./plan.md · **Contracts**: ./contracts/

The eight entities named in the spec, expressed as TypeScript-ish interfaces with fields, relationships, and validation notes. All shapes are **data, never code** (constitution §1, NFR-003); the committed artifact (`TrafficSummary`) is validated by Zod/Standard-Schema (Appendix L.3) — see `contracts/traffic-summary.schema.ts`.

> **As-built note.** The shipped runtime realises these entities with slightly different names and fields (e.g. `TrafficSummary` → `TrafficArtifact`, `DemandRecord` → `RouteDemand` + `DemandSignal`, `DemandRecorder` → `TrafficRecorder`). The planned shapes below are kept verbatim as the design intent; the concrete shipped types are documented in §"As-built shapes" at the end of this file, with a field-name mapping for each. Authoritative code: `packages/runtime/src/{types,hooks}.ts`, `packages/runtime/src/traffic/`, `packages/runtime/src/tiers/`.

> **Conventions**: `Route` is a stable URL path/pattern (constitution §11). `DataVersion` is the tree-at-HEAD hash from GROUND (§75.2). `Tier` is `0 | 1 | 2 | 3` (§8, Table 3). Times are ISO-8601 strings to stay diffable.

---

## 1. DemandRecord — the raw observation (FR-001)

The runtime-recorded signal for a single route, emitted at the PERSIST stage (`telemetry.record(intent, tier, cost)`, §75.4). The unit the rollup aggregates.

```ts
interface DemandRecord {
  route: Route;            // stable URL the request resolved to (§11)
  count: number;           // requests observed in this window (>= 1)
  lastSeen: string;        // ISO-8601 recency timestamp
  tier: Tier;              // serving tier that handled it (§8)
  hit: boolean;            // cache hit (true) or miss/generate (false)
  cost: number;            // generation cost units for the miss path (>= 0; 0 on a hit)
  audience?: 'human' | 'agent';  // RESERVED, unset in MVP (research D8) — never required
  source: DemandSourceId;  // which DemandSource produced this (provenance, NFR-007)
}
```

**Validation**: `count >= 1`; `cost >= 0`; `tier ∈ {0,1,2,3}`; `route` non-empty. Records are **data only** and never carry executable instructions (NFR-007).

---

## 2. TrafficSummary — the committed, versioned artifact (FR-002/003/004)

The rolled-up demand signal written to `.ever/traffic/summary@<date>.json`. A diffable, committed input to the next build; the unit of Git history operators read (§76.6).

```ts
interface TrafficSummary {
  version: 1;              // schema version of the artifact
  generatedAt: string;     // ISO-8601 rollup timestamp (the @<date> in the filename)
  windowStart: string;     // ISO-8601 start of the aggregation window
  windowEnd: string;       // ISO-8601 end of the aggregation window
  dataVersion: DataVersion;// repo tree hash this summary was rolled against (§75.2)
  source: DemandSourceId;  // default 'request-log' | 'cloudflare-zone' | 'access-log' (FR-012/013)
  totalRequests: number;   // sum across rows — denominator for coverage % (D2)
  routes: RouteDemand[];   // aggregated per-route rows, one per distinct route
}

interface RouteDemand {
  route: Route;
  count: number;           // total requests for this route in the window
  share: number;           // count / totalRequests, 0..1 (drives coverage target, D2)
  lastSeen: string;        // ISO-8601 most-recent request
  tierMix: Partial<Record<`${Tier}`, number>>; // how it was served (hit/miss distribution)
  avgCost: number;         // mean generation cost on the miss path
}
```

**Validation**: `Σ routes[].count === totalRequests`; `share` recomputable and within `0..1`; `routes` sorted is not required (the ranker sorts) but routes MUST be unique by `route`. Artifact MUST be pure data (NFR-003) and human-reviewable (FR-004).

**Relationship**: many `DemandRecord` (across many windows/sources) → aggregated into one `TrafficSummary` per rollup cycle.

---

## 3. DemandRanking — the ordered list (FR-005, FR-014)

The ordered routes by demand derived from a summary. **One list, two uses**: drives both what is prebaked and where eval/review effort goes (§8.1, §76.6).

```ts
interface DemandRanking {
  fromSummary: string;     // generatedAt of the source TrafficSummary
  ranked: RankedRoute[];   // descending by demand
}

interface RankedRoute {
  route: Route;
  rank: number;            // 1-based position
  count: number;
  cumulativeShare: number; // running Σ share, 0..1 — head cut-off is read off this (D2)
}
```

**Validation**: `ranked` strictly ordered by descending `count` (ties broken by `lastSeen` then `route` for determinism — NFR-005); `cumulativeShare` monotonically non-decreasing, last value ≈ 1.

---

## 4. HeadSet — the prebaked Tier-0 set (FR-006, FR-008)

The small set of highest-demand routes selected to bake at build/warm and serve from Tier-0 (~SSG). Bounded by the head policy (research D2).

```ts
interface HeadSet {
  dataVersion: DataVersion;     // the repo version this head was computed against
  policy: HeadPolicy;           // the bound applied (cap / coverage / budget)
  routes: Route[];              // the baked head (bounded ~50–200, §8.1)
  coverage: number;             // fraction of traffic this head covers, 0..1
  reproducibleKey: string;      // hash(rankingId, dataVersion, policy) — same in → same head (FR-010)
}

interface HeadPolicy {
  coverageTarget: number;       // e.g. 0.90 (D2)
  maxRoutes: number;            // hard cap, default 200 (D2, FR-016)
  bakeBudgetMs?: number;        // optional time/cost ceiling (D2)
  seed?: Route[];               // optional cold-start pre-warm list (research D3)
}
```

**Validation**: `routes.length <= policy.maxRoutes`; `routes` ⊆ content present at `dataVersion` (phantom routes for removed content excluded — spec edge case); `reproducibleKey` deterministic.

**Relationship**: one `DemandRanking` + one `HeadPolicy` → one `HeadSet`. Routes not in the head are `TailRoute`s.

---

## 5. TailRoute — the long tail (FR-007)

A route outside the head, served on demand and cached on first hit (Tier-1 / ISR-style).

```ts
interface TailRoute {
  route: Route;
  servedTier: 1 | 2 | 3;   // resolves on demand; cached as Tier-1 after first hit
}
```

**Validation**: `route ∉ HeadSet.routes`. Behaviour: first request generates + caches; repeats are served from Tier-1 (FR-007, NFR-001). The tail absorbs not-yet-promoted demand spikes (NFR-008).

---

## 6. DemandSource — the analytics adapter (FR-012, FR-013, NFR-007)

The origin of the demand signal. Default = runtime request log; optional = host-native analytics normalised into the *same* summary so prebake logic is identical (§8.1).

```ts
type DemandSourceId = 'request-log' | 'cloudflare-zone' | 'access-log' | (string & {});

interface DemandSource {
  id: DemandSourceId;
  collect(window: { start: string; end: string }): AsyncIterable<DemandRecord>;
}
```

**Validation / safety**: every record from a non-default source is schema-validated at the normalisation boundary; ingested analytics is **data**, never executed, never surfaced as content (NFR-007). The default `request-log` source is available on every deploy target without a host dashboard (FR-012). Optional sources are runtime plugins selected by token in `ever.yml`, declaring least-privilege resources (network host, secret name) per constitution §9.

---

## 7. PrebakeCycle — the build/warm event (FR-005, FR-008, FR-009/010)

The point in build/warm where the prebaker reads the committed summary, ranks, and bakes the head; refreshed every build so the set tracks current demand.

```ts
interface PrebakeCycle {
  at: string;                 // ISO-8601 build/warm time
  summaryRef: string | null;  // generatedAt of the summary read, or null on cold-start/missing (D3/D4)
  dataVersion: DataVersion;   // committed repo version baked against
  head: HeadSet;
  promotions: PromotionEvent[];
  emittedTo: 'ever.output/';  // out-of-repo artifact, never committed (NFR-003)
}
```

**Validation / invariants**:
- Computed **solely from committed inputs** — committed traffic + committed data; MUST NOT reach the production DB (FR-009, NFR-002).
- **Reproducible**: same repo (same summary + data) → same `head.reproducibleKey` across builds and targets (FR-010, NFR-005).
- On `summaryRef === null` → empty head (D3/D4), build still succeeds.

---

## 8. PromotionEvent — enter/leave the baked set (FR-008)

A route entering (rose hot) or leaving (went cold) the head at a build/warm boundary — observable as a change in the committed set across cycles (§76.6).

```ts
interface PromotionEvent {
  route: Route;
  kind: 'promote' | 'demote';
  fromRank?: number;
  toRank?: number;
  reason: 'demand-rose' | 'demand-fell' | 'content-removed' | 'seed';
}
```

**Validation**: `promote` ⇒ route now in head and previously not; `demote` ⇒ inverse. A demote is the route falling back to the on-demand + Tier-1 path (FR-007). Promotion is **eventual** — at the next cycle, not instant (NFR-008). The set of events between two cycles is exactly the diff a reviewer reads in `git log .ever/traffic/` (FR-004, NFR-004).

---

## Entity relationships (summary)

```
DemandRecord*  ──aggregate(rollup)──▶  TrafficSummary  (committed: .ever/traffic/summary@<date>.json)
                                             │ rank
                                             ▼
                                       DemandRanking  ──┬─▶ HeadSet (Tier-0)  ──▶ ever.output/ (NOT committed)
                                                        └─▶ TailRoute[] (Tier-1 on first hit)
TrafficSummary[n]  vs  TrafficSummary[n+1]  ──diff──▶  PromotionEvent[]  (the reviewable repo diff)
DemandSource  ──collect()──▶  DemandRecord  (request-log default | host analytics, normalised)
PrebakeCycle  wraps {ranking → head → promotions} per build/warm, from committed inputs only
```

**Invariant restated**: only `TrafficSummary` (data) is committed to the data repo under `.ever/traffic/`; `HeadSet` output is baked to `ever.output/` outside the repo (constitution §1, NFR-003).

---

## As-built shapes (additive — what shipped in `@ever-zero/runtime`)

The eight planned entities above are the *design intent*. The shipped runtime realises them with the names and fields below. This section is additive: every planned shape remains documented; these are the concrete TypeScript types you will find in code, so spec references resolve. Authoritative sources: `packages/runtime/src/types.ts`, `packages/runtime/src/hooks.ts`, `packages/runtime/src/traffic/{record,rollup}.ts`, `packages/runtime/src/tiers/{promote,tier0-prebake}.ts`, `packages/runtime/src/runtime.ts`, and the JSON Schema `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json`.

### A1. `DemandSignal` — the per-request atom (maps to planned §1 DemandRecord)

The atom emitted once per served response on the `request:served` hook; the recorder folds it into `RouteDemand`. (`packages/runtime/src/hooks.ts`.)

```ts
interface DemandSignal {
  route: string;
  routeKeyFamily: string;   // (route, intent-shape) family the promotion loop reasons over
  intent: Intent;
  tier: RenderTier;         // 0|1|2|3
  cacheHit: "l1" | "l2" | "miss";
  generationCostMs: number; // wall-clock cost for THIS request (0 on a cache hit)
  generationCostUsd?: number; // optional metered cost (denial-of-wallet budgets)
  at: string;               // ISO-8601 served-at
}
```

### A2. `RouteDemand` — the rolled-up per-route row (maps to planned §2 RouteDemand)

Per-route accumulator output (`packages/runtime/src/types.ts`, mirrors the JSON Schema). Field-name mapping from the planned shape: planned `count` → `requestCount`; planned `tierMix` → `tierHits`; planned `avgCost` → cumulative `generationCostMs` (+ optional `generationCostUsd`); planned `share` is **not** persisted (computed by the ranker when needed). Adds `prebakeCandidate`.

```ts
interface RouteDemand {
  route: string;
  requestCount: number;                         // per-route count (≥ 0)
  lastSeen: string;                             // ISO-8601 recency
  tierHits: Partial<Record<RenderTier, number>>;// tier hit/miss distribution
  generationCostMs: number;                     // cumulative generation cost (ms, ≥ 0)
  generationCostUsd?: number;                   // optional cost-per-route (USD)
  prebakeCandidate?: boolean;                   // set by the promotion loop's 2→0 mark
}
```

**Validation (as-built)**: `requestCount` integer ≥ 0; `generationCostMs` ≥ 0; `tierHits` keys ∈ {0,1,2,3}; non-finite/negative costs are coerced to `0` at record time (`packages/runtime/src/traffic/record.ts`). Rows are unique by route (one accumulator per route).

### A3. `TrafficArtifact` — the committed artifact (maps to planned §2 TrafficSummary)

`packages/runtime/src/types.ts` + `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json`. Field-name mapping: planned `generatedAt` is the same; planned `windowStart`/`windowEnd`/`dataVersion`/`source`/`totalRequests` are **not** top-level fields in the shipped artifact (the artifact is `{ version, generatedAt, routes }`); coverage/denominator concerns are computed by the selector from `routes[].requestCount`. The artifact is committed under `.ever/traffic/` (the Git write is the kernel/GitProvider's job).

```ts
interface TrafficArtifact {
  version: string;       // schema/content version (TRAFFIC_ARTIFACT_VERSION = "1")
  generatedAt: string;   // ISO-8601 rollup timestamp
  routes: RouteDemand[]; // stable order: ascending by route path (diffable)
}
```

**Schemas**: `TrafficArtifactSchema` (permissive timestamps) and `StrictTrafficArtifactSchema` (ISO-8601-strict, opt-in for disk round-trips); `RouteDemandSchema` validates a single row. `safeValidateArtifact(value, schema?)` is the non-throwing validator used for possibly-corrupt artifacts. (`packages/runtime/src/traffic/rollup.ts`.)

### A4. `TrafficRecorder` — the recorder (maps to planned §1/§6 DemandRecorder)

`packages/runtime/src/traffic/record.ts`. The planned `drain()` (snapshot + clear) is realised as `snapshot()` (immutable point-in-time copy; the live accumulator keeps growing) plus a separate `reset()`.

```ts
class TrafficRecorder {
  record(signal: DemandSignal): void;        // fold one served-request signal
  markPrebakeCandidate(route: string): void; // promotion loop's 2→0 mark
  snapshot(): RouteDemand[];                  // immutable point-in-time copy (concurrent-rollup safe)
  get(route: string): RouteDemand | undefined;
  routes(): string[];
  size(): number;
  reset(): void;                             // discard all recorded demand (epoch/test reuse)
}
```

### A5. `PrebakeTarget` + `selectPrebakeTargets` (maps to planned §3 DemandRanking + §4 HeadSet)

`packages/runtime/src/tiers/tier0-prebake.ts`. The ranking and the head selection are combined in one deterministic function: candidates-first, then descending `requestCount` (tie-break by route), intersected with the manifest, bounded by `head` (default `DEFAULT_PREBAKE_HEAD = 20`).

```ts
interface PrebakeTarget {
  route: string;
  requestCount: number;
  prebakeCandidate: boolean; // true when the promotion loop flagged it
}
function selectPrebakeTargets(
  artifact: TrafficArtifact,
  manifest: RouteManifest,
  head?: number, // default DEFAULT_PREBAKE_HEAD = 20; clamped to a non-negative integer
): PrebakeTarget[];
function assertCommittedOnly(artifactSource: string): void; // throws WarmReachedDbError on a non-file:// URL
```

**Forward-looking (research D2, not yet wired)**: the richer `HeadPolicy` (coverage target + hard cap 200 + `bakeBudgetMs` + optional `seed`) and `reproducibleKey` from the planned §4 `HeadSet` are documented design intent — see `contracts/traffic-summary.schema.ts` and research.md "Known gaps / follow-ups."

### A6. `Promotion` + `PromotionEngine` (maps to planned §8 PromotionEvent)

`packages/runtime/src/types.ts` + `packages/runtime/src/tiers/promote.ts`. The shipped `Promotion` records a cheaper-only tier transition (not the spec's `{ kind: 'promote'|'demote', reason }`); demotion is realised implicitly by a route simply not being selected next cycle. The promote/demote *event diff* shape (planned §8) is forward-looking.

```ts
interface Promotion {
  fromTier: RenderTier;
  toTier: RenderTier;       // 3→1 (cache) · 1→2 (distill) · 2→0 (prebake) — always cheaper
  routeKeyFamily: string;
}
class PromotionEngine {
  observe(tier: RenderTier, routeKeyFamily: string, route: string): Promotion | null;
  prebakeCandidates(): string[];
  isPrebakeCandidate(route: string): boolean;
  routeObservations(route: string): number;
}
// DEFAULT_PREBAKE_THRESHOLD = 50; PROMOTIONS lists the three legal cheaper-only transitions.
```

### A7. `Runtime.warm` / `WarmResult` (maps to planned §7 PrebakeCycle)

`packages/runtime/src/runtime.ts`. `warm(manifest)` reads the committed rollup, selects targets, and pre-fills the cache; a single route failing never aborts the pass.

```ts
interface WarmResult { prebaked: number; attempted?: number; failed?: number; }
// PREBAKE_ORIGIN = "https://prebake.local"; PREBAKE_USER_AGENT = "ever-prebaker"
```

**Invariant restated (as-built)**: only the `TrafficArtifact` (data) is committed under `.ever/traffic/`; the prebaker pre-fills the cache (Tier-0 is a cache outcome), never a real production DB (`assertCommittedOnly` → `WarmReachedDbError`).
