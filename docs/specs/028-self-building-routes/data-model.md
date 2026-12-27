# Data Model — Self-building site: demand-driven route synthesis

**Feature**: `028-self-building-routes` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the genesis/harvest/synthesis domain objects from §8.1 (the demand ledger
+ the harvest→cluster→ground-check→propose→gate→commit pipeline), §14 (genesis + the flexible
shape dimensions + shape-vs-truth), and §52 (Table 26 signals→actions). Types are illustrative
TypeScript — the authoritative contracts live in `./contracts/`. Every field traces to a
design-doc section or a spec requirement; nothing is invented. **Everything written to `.ever/` is
data, not code** (Principle 1, NFR-001).

---

## Entity overview & relationships

```
SeedData ──genesis──> RouteManifest (seed IA)                 [§14 genesis; FR-001]

request path ──appends──> DemandEvent (4 unmet-demand kinds)  [§8.1; FR-002]
                              │ (offline rollup, PII-scrubbed)
                              ▼
                         DemandLedger (.ever/demand/)          [§8.1; FR-003]
                              │ (offline synthesis)
              cluster ──> DemandCluster                        [§8.1; FR-004]
                              │
                  GroundingCheck: can the data answer faithfully?  [§8.1; FR-005]
                  ┌───────────yes───────────┐   └──────no──────┐
                  ▼                          ▼                  ▼
            RouteProposal {url, intent,  preview + evals    ContentGap (.ever/gaps/)
              groundingQuery, layout}   (GateResult)         [never a page; FR-007]
                  │                          │
                  └── admit ──> commit ──> RouteManifestEntry (.ever/routes/)  [FR-010]
                                            (reviewable data diff; reversible)

continuous loop ──> ShapeChange (route set / IA / composition / island / rendering)  [§14; FR-012]
                    vs. content/claim change = reviewed data diff only              [§14; FR-013]
```

Cardinality & gate summary (§52 Table 26):

| Signal (data in the repo) | Source | Action (gated) |
|---|---|---|
| What was wanted but missing | `.ever/demand/` ledger (§8.1) | synthesize a new grounded route |
| How the site is organized | link graph + IA analysis (§14) | propose IA / internal-linking restructure |
| What is visited / correct / recurs | traffic / evals / traces (§8.1, §9.1, §15.2) | prebake / block regression / distill template (other features) |

---

## SeedData

The minimal initial input from which genesis derives the seed IA. "Start from almost nothing."

```ts
interface SeedData {
  content: string[];      // a handful of content/ files (the facts the site starts from)
  brandTokens: Record<string, unknown>; // brand/style tokens (§9.2 kit inputs, not facts about the business)
  intents: string[];      // one or two declared intents (e.g. "a jobs directory")
}
```

**Validation.**
- Genesis MUST derive routes from what the seed **implies**, not from a human-enumerated page tree
  (FR-001). The output is committed to `.ever/` as data (Principle 1).

---

## RouteManifest & RouteManifestEntry

The authoritative, versioned set of valid routes, committed to `.ever/` as data. Genesis seeds it;
synthesis grows it; the loop may retire dead entries (§11, §14, §8.1).

```ts
interface RouteManifest {
  version: string;                 // versioned + diffable; a bad batch is a revert (FR-014)
  routes: RouteManifestEntry[];
}

interface RouteManifestEntry {
  url: string;                     // concrete or patterned, stable + crawlable (Principle 11)
  intent: string;                  // what this route is for (drives the Agent at render time)
  groundingQuery: string;          // the query that backs it — provenance, the fact source (Principle 5)
  layout: LayoutRef;               // a kit/island composition REFERENCE (§9.2) — never component code
  origin: 'genesis' | 'synthesis' | 'authored';
  status: 'active' | 'retired';    // the loop may retire dead routes (§14; FR-012)
  indexing?: 'index' | 'noindex';  // synthesized routes born 'noindex'; engagement promoter flips
                                   // 'noindex'→'index' (IMPLEMENTED, creds-free — engagementThresholdPolicy /
                                   // promoteManifestIndexing); genesis routes born 'index'. Governance VALUE open.
}

interface LayoutRef { kit: string; islands: string[] }  // references §9.2 kit/islands; NOT code (NFR-001)
```

**Validation.**
- An entry carries a URL + intent + grounding query + kit/island layout — **and asserts no facts**;
  facts come from the grounding query at render time (FR-006, FR-013, NFR-001).
- The manifest is `.ever/` data, portable and reversible like content (FR-014, Principle 1).
- URLs MUST remain stable and crawlable (Principle 11, NFR-004).

---

## DemandEvent

A single observed signal of demand the request path appends (fire-and-forget). Unmet-demand kinds
are the four §8.1 signals; resolved-route hits feed the traffic side (§8.1) and are recorded too.

```ts
type UnmetSignal =
  | 'route-miss'           // a 404 / no matching manifest route (§8.1)
  | 'search-no-result'     // an internal-search query with no good result (§8.1)
  | 'agent-absent-resource'// an agent (MCP) request for a resource that doesn't exist (§8.1)
  | 'low-faithfulness';    // a route exists but the data can't satisfy it (§8.1, §9.1)

interface DemandEvent {
  kind: UnmetSignal | 'resolved-hit';
  intent: string;          // normalized intent (not raw PII-bearing URL/query) (FR-016 scrub)
  at: string;              // timestamp (for recency)
  // resolved-hit only: request count / tier hit-miss / generation cost (§8.1 traffic side)
  meta?: Record<string, unknown>;
}
```

**Validation.**
- Appending a `DemandEvent` MUST be cheap (serve-time side-effect; the request path stays
  cache-first — Principle 4, NFR-006).
- PII in URLs/search terms MUST be scrubbed before the event reaches the committed ledger
  (FR-016; [NEEDS CLARIFICATION] scrubbing policy → security pass).

---

## DemandLedger (`.ever/demand/`)

The versioned, diffable rollup of unmet demand committed alongside the traffic rollup — the record
of *what users tried to reach that the site could not serve* (§8.1, §52).

```ts
interface DemandLedger {
  version: string;
  entries: DemandLedgerEntry[];
}

interface DemandLedgerEntry {
  intent: string;          // normalized, PII-scrubbed
  signal: UnmetSignal;
  count: number;           // how many times demanded
  lastSeen: string;        // recency
  exemplars: string[];     // a few scrubbed exemplars for the operator
}
```

**Validation.**
- Written on a schedule by an offline rollup; never reaches a production DB (NFR-006).
- It is `.ever/` data — diffable, portable, revertible (FR-003, FR-014, Principle 1).
- PII-scrubbed before commit (FR-016).

---

## DemandCluster

A group of semantically related demand entries coalesced into one candidate (§8.1).

```ts
interface DemandCluster {
  candidateIntent: string;     // the unified intent the cluster represents
  members: DemandLedgerEntry[];// the related misses
  weight: number;              // aggregate demand (subject to anomaly-gating, FR-016)
}
```

**Validation.**
- Many near-identical misses MUST coalesce into ONE cluster (FR-004), not many proposals.
- Cluster `weight` MUST pass anomaly/rate-gating before it can drive creation — a manufactured
  spike alone MUST NOT trigger a proposal (FR-016).

---

## GroundingCheck

The decisive evaluation that routes a cluster to a route (viable) or a content gap (unviable)
(§8.1). Reuses grounding + the faithfulness judge (§9.1); this feature does not reimplement them.

```ts
interface GroundingCheck {
  cluster: DemandCluster;
  canAnswerFaithfully: boolean;  // "can the real grounding data answer this faithfully?" (§8.1)
  groundingQuery?: string;       // present iff viable — the query that backs the route
  faithfulness?: number;         // judge score; a floor applies (anti-thin-content)
}
```

**Validation.**
- `canAnswerFaithfully === true` ⇒ proceed to `RouteProposal` (FR-006).
- `canAnswerFaithfully === false` ⇒ emit a `ContentGap`; **no route, no page** (FR-005, FR-007,
  NFR-002).
- A proposal whose faithfulness sits just under the floor degrades to a gap, not a shipped thin
  page (FR-017, spec edge case).

---

## RouteProposal (synthesized route)

A candidate new route for a viable cluster — the "demand creates a page" reflex made
grounded and persistent (§8.1). Carries exactly four things and **asserts no facts**.

```ts
interface RouteProposal {
  url: string;             // the new URL the page tree never had
  intent: string;          // what the route is for
  groundingQuery: string;  // the query that backs it (provenance; the fact source)
  layout: LayoutRef;       // a kit/island composition reference (§9.2) — never code
  sourceCluster: DemandCluster;
}
```

**Validation.**
- Exactly `{ url, intent, groundingQuery, layout }` — no asserted facts (shape, not truth)
  (FR-006, FR-013, NFR-001).
- MUST be preview-rendered (one immutable URL per proposal) and eval-scored before admission
  (FR-008, FR-009).
- Route CREATION is held to a **stricter** gate than prebake/IA tweak (FR-011; [NEEDS
  CLARIFICATION] exact strictness).

---

## ContentGap (`.ever/gaps/`)

A logged record of viable demand the grounding data cannot back; surfaced to the operator to add
data — **never emitted as a page** (§8.1 guardrail; FR-007).

```ts
interface ContentGap {
  intent: string;          // what users wanted that the data can't answer
  demand: number;          // how strongly it's wanted (operator prioritization)
  reason: 'no-backing-data' | 'below-faithfulness-floor';
  exemplars: string[];     // scrubbed exemplars
}
```

**Validation.**
- A gap NEVER produces a route or a page (FR-007, FR-017). This is the anti-thin-content /
  anti-programmatic-SEO-penalty invariant (§8.1).

---

## GateResult

The admit/reject outcome for a proposal: an immutable preview render plus eval scores (§8.1, §14).

```ts
// As shipped, the eval block is the named `ProposalEvals` interface (contracts.ts); the inline
// shape below is identical.
interface ProposalEvals {
  faithfulness: number;
  policy: 'pass' | 'fail';
  a11y: 'pass' | 'fail';
  linkIntegrity: 'pass' | 'fail';
}

type ReviewMode = 'reviewed-pr' | 'autonomous';  // reviewed-PR default; autonomous where evals trusted

interface GateResult {
  proposal: RouteProposal;
  previewUrl: string;                  // one immutable preview URL per proposal (§76.3/§62)
  evals: ProposalEvals;
  decision: 'admit' | 'reject';
  reviewMode: ReviewMode;
  // (additive, FR-021/FR-017) when rejected for below-bar faithfulness, the content gap the demand
  // degrades to instead of a thin page; the pipeline persists it so the demand stays observable.
  degradedTo?: ContentGap;
}
```

**Validation.**
- A regression on any gated eval, or an unclean preview render, ⇒ `reject` (FR-009).
- `admit` ⇒ a reviewable data diff to the route manifest, versioned + reversible (FR-010,
  Principle 10).
- `reviewMode` defaults to `reviewed-pr`; `autonomous` only where evals are trusted (FR-010,
  FR-011).
- A reject driven by below-bar faithfulness attaches `degradedTo` (a `below-faithfulness-floor`
  gap), which the pipeline logs via `EverStore.appendGap` — never a shipped thin page (FR-017,
  FR-021).
- **Fail-closed (FR-021):** if the preview renderer throws / returns no URL, or the scorer throws,
  the gate scores a full failure and `reject`s rather than crashing the offline pass (NFR-006).

---

## ShapeChange

A proposed change to the site's *shape* the continuous loop may make under a gate — distinct from a
**content/claim change** (what a page asserts about the data), which is never the loop acting alone
(§14 "Bounded autonomy over shape, not truth"; §52).

```ts
type ShapeDimension =
  | 'route-set'        // add demand-synthesized routes; retire dead ones (§14; FR-012)
  | 'ia-linking'       // re-derive semantic IA / internal linking (not a folder tree) (§14)
  | 'composition'      // which sections a page carries and in what order (§14)
  | 'island'           // island/component selection & promotion (§9.2) (§14)
  | 'rendering';       // tier assignment, prebake set, cache policy (§14)

interface ShapeChange {
  dimension: ShapeDimension;
  proposal: unknown;     // dimension-specific; always gated + preview-rendered + reversible
  gate: GateResult;
}
```

**Validation.**
- A `ShapeChange` MAY be proposed by the loop because each is eval-gated, preview-rendered,
  versioned, and reversible (FR-012, FR-013, NFR-003).
- A change to **what a page asserts about the data** is NOT a `ShapeChange` — it is a reviewed data
  diff (a human/agent through the console, §39), preserving the §52 / Principle 5 invariant
  (FR-013).
- The invariant in one line: **shape grows under a gate; truth changes only under review** (§14).

---

## Additive shapes shipped in `@ever-zero/plugin-self-building` (FR-019 … FR-024, NFR-008/009)

These are AS-SHIPPED domain objects added during hardening. They are additive — they do not change
any entity above. The authoritative declarations live in `packages/plugins/self-building/src/`.

### AnomalyVerdict (`synthesis/anomaly.ts`, contracts.ts) — FR-016/FR-022

```ts
interface AnomalyVerdict {
  allowed: boolean;               // true ⇒ the cluster's weight looks organic enough to drive creation
  effectiveWeight: number;        // weight AFTER anomaly-discounting (a manufactured spike is damped)
  reason: 'organic' | 'below-min-demand' | 'spike-anomaly' | 'too-few-exemplars' | 'too-recent-burst';
}
```
**Validation.** A blocked cluster (`allowed === false`) is recorded as a `ContentGap`
(`anomaly-gated:<reason>`) and never proceeds to creation; downstream creation sees the EFFECTIVE
(damped) weight, never the raw count (FR-016, FR-022).

### EverStore (`store.ts`, contracts.ts) — FR-023

```ts
interface EverStore {
  readManifest(): Promise<RouteManifest | undefined>;
  writeManifest(manifest: RouteManifest): Promise<void>;
  readLedger(): Promise<DemandLedger | undefined>;
  writeLedger(ledger: DemandLedger): Promise<void>;
  appendGap(gap: ContentGap): Promise<void>;
}
```
**Validation.** The single boundary between the offline pass and the committed `.ever/` data. The
in-memory default (`InMemoryEverStore`) backs tests + the offline pass. The on-disk `.ever/` layout
is now reachable creds-free via the filesystem `ManifestWriter` (`createFsManifestWriter`, seams.ts):
`autonomous` writes `.ever/routes/manifest.json`, `reviewed-pr` stages `.ever/proposals/<slug>.json`.
Only the fully git-backed store that clones/commits `.ever/routes/`/`.ever/demand/`/`.ever/gaps/` as
Git diffs is TODO(M2) behind this same interface (FR-010, FR-014, NFR-006).

### SelfBuildingConfig + AnomalyConfig (`config.ts`) — FR-019

```ts
interface AnomalyConfig {
  minDemand: number;                 // below this organic demand ⇒ never drives creation
  minDistinctExemplars: number;      // fewer distinct sources ⇒ treated as one manufactured source
  spikeDampingFactor: number;        // [0,1] factor a burst/single-source weight is damped by
  burstFractionThreshold?: number;   // (0,1] fraction-in-one-window above which it is a burst (default 0.8)
}
interface SelfBuildingConfig {
  faithfulnessFloor: number;                 // default 0.7 (DEFAULT_FAITHFULNESS_FLOOR)
  routeCreationFaithfulnessBar: number;      // default 0.8; MUST be >= floor (stricter gate, FR-011)
  anomaly: AnomalyConfig;
  autonomousDimensions: readonly ShapeDimension[]; // default ['rendering']; route-set absent (FR-011)
  routeCreationAutonomyEarned: boolean;      // default false — route CREATION reviewed-PR-first
}
```
**Validation.** `resolveConfig` merges an override over `DEFAULT_CONFIG` and `validateConfig`s the
result; a faithfulness score outside `[0,1]`, a route bar below the floor, or an out-of-range
anomaly knob throws `SelfBuildingConfigError` at construction — a typo fails loudly, never
silently mis-gates a pass (FR-019).

### Synthesis seams (`seams.ts`) — FR-020

The five spec-open / model-assisted decisions, each a typed interface with a deterministic,
vendor-free default adapter:

| Seam | Default (deterministic) | Non-default backend (status) |
|---|---|---|
| `SemanticSimilarityBackend` | `tokenJaccardBackend` (token Jaccard) | embedding-cosine — **GATED on an injected embedder** (TODO(M1), CON-001) |
| `NearDuplicateResolver` | `exactUrlResolver` (exact active-URL collision → gap) | semantic-overlap → IA-restructure — **GATED on an injected embedder** (TODO(M1), CON-001) |
| `IndexingPromotionPolicy` | `noindexUntilThresholdPolicy` (born `noindex`, no auto-promote) | **engagement-driven promotion — IMPLEMENTED, creds-free**: `engagementThresholdPolicy` / `createEngagementThresholdPolicy` / `promoteManifestIndexing` (defaults `DEFAULT_PROMOTION_ENGAGEMENT=10`, `DEFAULT_PROMOTION_FAITHFULNESS=0.8`; promote when both clear, never demote). Reads caller-supplied `RouteEngagement`; the durable signal store is the caller's seam (TODO(M2)) |
| `ManifestWriter` | `directManifestWriter` (in-memory direct write; the `.ever/` diff IS the review surface) | **filesystem PR-vs-direct — IMPLEMENTED, creds-free**: `createFsManifestWriter` (`id: 'fs'`, injectable `FsLike`/`nodeFs`) — `autonomous` ⇒ `.ever/routes/manifest.json`, `reviewed-pr` ⇒ staged `.ever/proposals/<slug>.json`. The live-Git-creds PR-OPENING writer (`id: 'git-pull-request'`) is TODO(M2) |
| `LoopStage` | n/a (interface) | **IMPLEMENTED, creds-free**: `synthesisLoopStage(deps)` / `SYNTHESIS_LOOP_STAGE_NAME='self-building:synthesis'` (pipeline.ts) — a concrete `{ name, run() }` a kernel/scheduler drives; the `0 synthesize` command is a manual trigger over it. The typed kernel *registration point* is TODO(M1) |

`DEFAULT_SEAMS` bundles the four runtime seams (the deterministic in-memory defaults);
`resolveSeams(partial)` swaps any subset — e.g. drop in `engagementThresholdPolicy` or
`createFsManifestWriter({ everDir })` to use the realized creds-free backends.
**Validation.** Swapping a seam never changes the pipeline's shape or output types (CON-001,
Principle 8); both the shipped DEFAULT path AND the realized non-default backends (engagement
promoter, fs writer, loop stage) require no model and no live creds (NFR-009). Only the
embedder-backed and live-Git-creds backends remain gated.

### Realized creds-free seam backends (`seams.ts`, `pipeline.ts`) — FR-020

These are AS-SHIPPED additive shapes for the three seam backends that have been REALIZED creds-free.
They are additive — they do not change any entity above; they are the concrete, vendor-free backends
behind the existing seam interfaces.

```ts
// --- engagement-driven indexing promotion (IndexingPromotionPolicy non-default) ---
interface RouteEngagement {                 // the durable signal the CALLER supplies (its own seam)
  engagement?: number;                      // organic impressions/clicks since the route was committed
  faithfulness?: number;                    // latest re-scored faithfulness (optional; treated as still-at-bar if absent)
}
interface EngagementThreshold {
  minEngagement?: number;                   // default DEFAULT_PROMOTION_ENGAGEMENT = 10
  minFaithfulness?: number;                 // default DEFAULT_PROMOTION_FAITHFULNESS = 0.8
}
// createEngagementThresholdPolicy(threshold?) -> IndexingPromotionPolicy (id: 'engagement-threshold')
//   indexingForNew(): 'noindex'            // a fresh synthesized route is still born unindexed
//   promote(entry, signal): flips 'noindex'->'index' when engagement>=min AND faithfulness>=min; never demotes
// engagementThresholdPolicy = createEngagementThresholdPolicy()  // at the defaults
// promoteManifestIndexing(manifest, signals, policy?, version?) -> RouteManifest  // pure; only synthesized routes participate

// --- filesystem PR-vs-direct manifest writer (ManifestWriter non-default) ---
interface FsManifestWriterOptions {
  everDir: string;                          // REQUIRED — the .ever/ root
  manifestPath?: string;                    // default 'routes/manifest.json' (the autonomous "branch" write)
  proposalsDir?: string;                    // default 'proposals' (the reviewed-pr staged file dir)
  indent?: number;                          // default 2 (deterministic, diff-friendly)
  fs?: FsLike;                              // injectable; default nodeFs = real node:fs/promises (no creds)
}
interface FsLike {                          // the minimal creds-free fs surface (injectable for tests)
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
}
// createFsManifestWriter(options) -> ManifestWriter (id: 'fs')
//   autonomous  -> writes .ever/routes/manifest.json + advances the sink   -> { landed: 'branch' }
//   reviewed-pr -> stages .ever/proposals/<url-slug>.json, sink NOT advanced -> { landed: 'pull-request', pullRequest: <path> }

// --- the realized self-improvement loop stage (LoopStage) ---
// synthesisLoopStage(deps | SelfBuildingPipeline, name?='self-building:synthesis') -> LoopStage
//   run(): Promise<RouteManifestEntry[]>   // idempotent; invokes pipeline.runSynthesis(); empty spool -> []
// SYNTHESIS_LOOP_STAGE_NAME = 'self-building:synthesis'
```

**Validation.** All three backends are creds-free and deterministic (NFR-006/NFR-009): the engagement
promoter reads only the caller-supplied `RouteEngagement` (the durable store is the caller's seam,
CON-001) and never demotes; the fs writer's disk access is the injectable `FsLike` seam (a test needs
no real disk) and its JSON is stable + newline-terminated; the loop stage's `run()` is idempotent. None
changes the pipeline's shape or output types. The embedder-backed (`embedding-cosine`,
`semantic-overlap`) and live-Git-creds (`git-pull-request`) backends remain gated seams.

### PipelineDeps (`pipeline.ts`) — the injected integration surface (CON-001)

```ts
interface PipelineDeps {
  store: EverStore;                  // committed .ever/ (FR-023)
  spool: DrainableSpool & { append?(event: DemandEvent): void }; // the serve-time spool the rollup drains
  grounding: GroundingPath;          // Principle 5 retrieval
  evals: EvalHarness;                // faithfulness judge + proposal scorer (017-eval-harnesses)
  preview: PreviewRenderer;          // one immutable preview URL per proposal (§62)
  config?: Partial<SelfBuildingConfig>;
  scrubber?: PiiScrubber;            // default DefaultPiiScrubber (FR-016)
  cluster?: ClusterOptions;
  rollupOptions?: Pick<RollupOptions, 'maxExemplars' | 'validateEvents'>;
  seams?: Partial<SynthesisSeams>;   // FR-020 swap-points
  now?: () => Date;                  // deterministic clock seam
  gateDimension?: ShapeDimension;    // default 'route-set' (strictest); additive per-call override (FR-027)
  maxGapExemplars?: number;          // default 5 (DEFAULT_GAP_EXEMPLARS) (FR-027)
}
```
**Validation.** `assertPipelineDeps(unknown)` structurally narrows the injected context and throws a
clear error if `store`/`spool`/`grounding`/`evals`/`preview` are missing — a blind cast is refused
(FR-024). The four seams are CONSUMED, never re-implemented here (CON-001).

### Shared-shape ownership note (NFR-008)

`DemandEvent`/`UnmetSignal`/`DemandLedger`(+Entry)/`DemandCluster`/`GroundingCheck`/`RouteProposal`/
`ContentGap`/`RouteManifestEntry`/`LayoutRef` and the route-set manifest are OWNED by `@ever-zero/runtime`
(`runtime/src/demand/contracts.ts`) and RE-EXPORTED by the plugin. The route-set manifest is exposed
under both `RouteManifest` (canonical 028 name in the plugin) and `SelfBuildingRouteManifest` (the
runtime-barrel alias that avoids colliding with the kernel render-time `RouteManifest`) — both resolve
to the IDENTICAL type. A `DemandEvent.kind` may also be `resolved-hit` (the supply-side signal,
FR-026), which the demand rollup drops (it belongs to the traffic rollup).
