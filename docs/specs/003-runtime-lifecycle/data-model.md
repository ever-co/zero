# Phase 1 — Data Model: Runtime: request lifecycle, render tiers, cache

**Feature**: `003-runtime-lifecycle` · **Spec**: ./spec.md · **Plan**: ./plan.md

The entities the runtime operates on, as TS-ish interfaces. These are the *shapes the runtime
owns* (ordering + tier/cache logic); provider contracts (`AgentProvider`, `GroundingProvider`,
`CacheProvider`, `RenderEngine`, `Transformer`) are owned by `@ever-zero/core` (feature 002) and only
*referenced* here. Field provenance is the design doc (§7, §8, §10, §11, §15.2, §55, §56) — most
directly cache-key Listing 3 (§10) and the lifecycle trace (§15.2).

---

## Audience & visitor

```ts
/** The surface a response is projected for — the ONE cache-key field that differs
 *  between an otherwise-identical human and agent request (§10 Listing 3, §55). */
type Audience =
  | "human-html"   // rendered UI for a browser
  | "agent-md"     // Markdown for an agent to read
  | "agent-json"   // JSON for an agent to act
  | "mcp"          // MCP resources/read for a tool-using agent
  | "crawler";     // indexable HTML for a search crawler (shared namespace)

/** A coarse, privacy-preserving bucket — NEVER an individual identity (§10, §56).
 *  Used for personalization and as a cache-key field. */
interface VisitorClass {
  locale: string;             // e.g. "en-US" — also drives i18n (one data set, many languages, §56)
  role?: string;              // coarse role/segment, e.g. "anon" | "member" | "admin" (032 CohortPolicy)
  device?: "mobile" | "desktop" | "tablet";
  referrerCohort?: string;    // coarse referrer bucket, not a raw referrer URL
  region?: string;            // ADDITIVE (032): coarse region bucket, e.g. "EU" | "NA" (§56)
  stage?: string;             // ADDITIVE (032): coarse seniority bucket, e.g. "senior" (§56)
  // INVARIANT: no field may carry raw PII or an individual identity (§56, NFR-009).
  // The shipped runtime derives this from personalization cohorts (src/personalization/*, FR-037):
  // claims → coarse buckets via an assert-no-identity guard; an anonymous canonical class is the floor.
}
```

---

## Intent & RenderRequest

```ts
/** The normalized meaning of a request — the shared key across human and agent paths.
 *  Derived from URL+headers OR an equivalent agent call (§7 step 2, §55 step 1). */
interface Intent {
  collection?: string;                 // e.g. "jobs"
  filters?: Record<string, string>;    // e.g. { team: "robotics" }
  locale: string;                       // a locale lives in the intent (§56)
  // INVARIANT: a human GET /jobs?team=robotics and an agent list_jobs{team:"robotics"}
  // MUST normalize to the SAME Intent (FR-025, scenario #7).
}

/** The unit the pipeline operates on, produced at Resolve (§7 step 2). */
interface RenderRequest {
  route: string;            // the stable URL path, e.g. "/jobs"
  intent: Intent;           // normalized meaning
  audience: Audience;       // human|agent surface
  visitorClass: VisitorClass;
  requester: "human" | "agent";  // classified at Resolve (FR-003)
  seed: number;             // pinned for deterministic replay (§15.2, NFR-002)
}
```

---

## Grounding snapshot & data version

```ts
/** The request-scoped slice of data used to render, plus its content-hash data version.
 *  Retrieved at Ground, on a miss only, scoped to the request (no cross-tenant context). */
interface GroundingSnapshot {
  sources: GroundingRef[];   // data-repo files, query-source rows, retrieved passages (§13, §55 step 3)
  dataVersion: string;       // content hash over the grounding data — keys & invalidates the cache (§10, §13.1)
  // INVARIANT: scoped to THIS request only — no cross-tenant context (FR-004, Appendix F).
  // INVARIANT: sources are UNTRUSTED input and MUST NOT inject instructions to the model (NFR-003).
}

interface GroundingRef {
  uri: string;               // provenance pointer, e.g. "jobs/senior-rust.md#frontmatter"
  kind: "collection" | "rag" | "query" | "asset";
}
```

---

## Cache key, policy, namespace

```ts
/** The composite cache key — Listing 3 (§10), verbatim field set.
 *  Versioning data, model, and kit makes invalidation correct-by-construction. */
interface CacheKey {
  route: string;             // /jobs
  resolvedIntent: Intent;    // normalized intent + filters
  audience: Audience;        // human-html | agent-md | agent-json | mcp | crawler
  visitorClass: VisitorClass;// anon | segment; NEVER raw PII in a shared key
  dataVersion: string;       // content hash of the grounding data
  modelVersion: string;      // invalidates on model/prompt change
  kitVersion: string;        // invalidates on component-kit change
}

/** The two cache namespaces (§10 "Shared vs. per-user"). */
type CacheNamespace =
  | "shared"        // anonymous + crawler responses — maximizes hit-rate & SEO stability
  | "per-visitor";  // personalized responses — PII MUST stay out of shared layers

/** Per-route cache policy (§10 "per-tier policies"; FR-022). */
interface CachePolicy {
  exactMatchOnly: boolean;   // disable L2 semantic serving for high-stakes routes (checkout/legal)
  ttlSeconds?: number;       // bounds staleness  [NEEDS CLARIFICATION: binding default — §10 gives none; shipped: OPTIONAL, no baked default]
  namespace: CacheNamespace;
  semanticThreshold?: number;// L2 similarity floor  [NEEDS CLARIFICATION: binding default — §10 says "conservative"]
  // Shipped (src/cache/policy.ts): when semanticThreshold is omitted, PolicyResolver applies the SAFE,
  // overridable default DEFAULT_SEMANTIC_THRESHOLD = 0.92 (per-route or global override); the probe
  // clamps any value into [0,1]. DEFAULT_POLICY = { exactMatchOnly:false, namespace:"shared" }.
}
```

**Validation rules**
- A value stored under a `CacheKey` is served **only** when *every* field matches at L1, or (at
  L2) when route/audience/visitorClass match, `dataVersion` matches exactly, and semantic
  similarity ≥ `semanticThreshold` (FR-005, FR-006, FR-023).
- An L2 (semantic) entry **MUST NOT** serve once its `dataVersion` no longer matches the current
  grounding data version — a semantic entry never outlives the data it described (FR-023, §10).
- If `CachePolicy.exactMatchOnly` is true, L2 is skipped and a semantically-near request is
  treated as a miss (FR-022, scenario #12).
- A `per-visitor` namespace entry **MUST NOT** be written to or read from a `shared` layer; no
  PII may appear in any shared `CacheKey` field (FR-018, NFR-009).

---

## Render tier & tier decision

```ts
/** One of the four render tiers — the chosen cost/latency band (§8 Figure 4, Table 3). */
enum RenderTier {
  Prebaked       = 0,   // generated at deploy/warm from data; edge-served (~SSG); ~10–40 ms
  CachedGen      = 1,   // prior generation reused; revalidated on data change/TTL (~ISR); ~10–60 ms
  TemplateFill   = 2,   // constrained decode into the component DSL (small model ok); ~50–400 ms
  Synthesis      = 3,   // full generation, streamed + parse/heal; ~0.3–3 s (TTFB low)
}

/** The deterministic on-miss tier selection (§55 step 4): cheapest viable. */
interface TierDecision {
  tier: RenderTier;                    // Tier-2 if a distilled template fits, else Tier-3
  templateId?: string;                 // set when tier === TemplateFill (the distilled template used)
  reason: "template-fit" | "novel";    // why this tier was chosen
  // INVARIANT: Tier-0/1 are served BEFORE selection (cache/warm outcomes), not chosen here.
}
```

---

## Render plan & validation

```ts
/** The validated, audience-agnostic plan the Agent produces (the json-render IR).
 *  ONE plan is projected per audience at Project (§55, §75.3). Detailed IR shape is feature 004. */
interface RenderPlan {
  ir: unknown;                 // json-render IR (catalog-typed; owned by feature 004)
  provenance: GroundingRef[];  // the data sources each claim drew from (§15.2 "provenance on every claim")
  links: EmittedLink[];        // links to be integrity-checked before serving
}

/** The schema + faithfulness gate (§55 step 5; FR-009, FR-010). */
interface ValidationResult {
  ok: boolean;
  schemaValid: boolean;        // structurally valid against the kit schema (Standard Schema / Zod)
  faithful: boolean;           // every claim supported by the grounding snapshot
  action: "serve" | "repaired" | "fallback-template";  // never "serve-raw"
  strippedClaims?: string[];   // ungrounded assertions omitted/deferred (omit-or-defer, FR-010)
}
```

**Validation rules**
- Output reaching a client **MUST** be `action ∈ {serve, repaired, fallback-template}` — raw,
  unvalidated output **MUST NOT** be served (FR-009, edge case "Validation failure").
- When the model lacks grounding for a claim, the claim is **omitted or deferred**, not invented;
  it is recorded in `strippedClaims` (FR-010, §13 "omit or defer, not invent").

---

## Emitted link & route manifest

```ts
/** A link the generated response wants to emit — must resolve to a manifest-valid route (§11). */
interface EmittedLink {
  toRoute: string;             // candidate route or typed route-builder output
  resolved: boolean;           // set true only after manifest validation
}

/** The authoritative, versioned set of valid routes (§11 "A route manifest"). */
interface RouteManifest {
  version: string;             // the manifest is itself versioned (§11)
  routes: RouteEntry[];
}

interface RouteEntry {
  pattern: string;             // concrete ("/about", "/jobs") or parameterized ("/jobs/:id")
  parameterized: boolean;      // parameterized routes resolve their params against the data repo
}
```

**Validation rules**
- Every `EmittedLink` **MUST** validate against the current `RouteManifest`; an unresolved link is
  **repaired or dropped**, never served as a dangling link (FR-019, §11, NFR-004).
- Following a resolved link runs the **same** pipeline (resolve → ground → cache → project) — it is
  just another `RenderRequest` (FR-020, §11).

---

## Promotion, distilled template, traffic artifact

```ts
/** The automatic movement of hot generations toward cheaper tiers (§8 Figure 5). */
interface Promotion {
  fromTier: RenderTier;
  toTier: RenderTier;          // 3→1 (cache) · 1→2 (distill) · 2→0 (prebake) — always cheaper
  routeKeyFamily: string;      // the (route, intent-shape) the promotion applies to
}

/** A reusable template extracted from recurring Tier-3 generations (§8 "distills a template"). */
interface DistilledTemplate {
  id: string;
  intentShape: string;         // the recurring request shape this template serves at Tier-2
  modelVersion: string;        // pinned so a model change re-invalidates it (§10)
  kitVersion: string;
}

/** Versioned, diffable per-route demand — written back to .ever/traffic/ on a schedule (§8.1). */
interface TrafficArtifact {
  version: string;
  generatedAt: string;         // ISO timestamp  [NEEDS CLARIFICATION: rollup cadence — §8.1 says "on a schedule"]
  routes: RouteDemand[];
}

interface RouteDemand {
  route: string;
  requestCount: number;        // per-route demand (§8.1)
  lastSeen: string;            // recency (§8.1)
  tierHits: Record<RenderTier, number>;  // tier hit/miss distribution (§8.1)
  generationCostMs: number;    // generation cost (§8.1)
  generationCostUsd?: number;  // cost-per-route signal (§76.3/§76.5)
}
```

**Validation rules**
- A `Promotion` **MUST** only ever move a route to a **cheaper** tier (3→1→2→0); the loop "only
  ever makes responses cheaper and faster" (§8, §52 Table 26).
- The `TrafficArtifact` is **facts/state**, written to the data repo under `.ever/traffic/`; it
  **MUST** be diffable and reproducible, and the prebaker **MUST** read only the committed artifact
  + committed data — never a production DB at build time (FR-014, FR-015, FR-016, NFR-007).
- A `DistilledTemplate` is cached **outside** the data repo (it is code/technology, not facts —
  Constitution Principle 1); only the *traffic signal* is committed.

---

## Generation trace & budget

```ts
/** The replayable record of a response's inputs (§15.2; FR-024, NFR-002). */
interface GenerationTrace {
  intent: Intent;
  groundingSnapshot: GroundingSnapshot;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
  seed: number;
  tier: RenderTier;
  cacheHit: "l1" | "l2" | "miss";
  audience: Audience;
  timestamp: string;
  // INVARIANT: written for EVERY response (hit or miss) so (intent, dataVersion, seed) replays
  // the projected output exactly (NFR-002, Principle 3).
}

/** Denial-of-wallet defense (§76.5; NFR-010). Ownership of cap policy is an open clarification. */
interface Budget {
  scope: "client" | "route" | "global";   // §76.5 spreads budgets across three layers (BudgetScope)
  capUsd?: number;
  onBreach: "degrade-cheap-tier";          // serve Tier-0/1 cached/template rather than synthesise
  // INVARIANT: the runtime ALWAYS honours single-flight + the cheap-tier-default backstop.
  // [NEEDS CLARIFICATION: whether cap ENFORCEMENT lives here or in an adjacent security feature.]
}

/** ADDITIVE (FR-036, src/budget/budget.ts): the backstop's evaluation result + the injected meter. */
interface BudgetDecision {
  allowSynthesis: boolean;                 // false → must degrade rather than synthesise (§76.5)
  maxTier: RenderTier;                     // the permitted ceiling on a breach (default CachedGen=1)
  reason: "within-budget" | "degrade-cheap-tier";
  breachedScope?: "client" | "route" | "global"; // which scope breached, for attribution
  breachedKey?: string;                    // e.g. "route:/jobs" — the meter key that breached
}

/** The injected per-scope spend accumulator the breach check reads (NOT necessarily runtime-owned). */
interface SpendMeter {
  spent(scopeKey: string): number;         // current USD spend for a scope key
  add(scopeKey: string, usd: number): void;// record spend (non-finite/negative deltas ignored)
}
```

---

## ADDITIVE entities (shipped subsystems, FR-031 … FR-043)

These shapes were added with the additive subsystems. They extend the model; none replaces an
entity above. Field provenance: the shipped `packages/runtime` exports + sibling-feature design §§.

```ts
/** The lifecycle hook bus the runtime exposes read-only (FR-031, src/hooks.ts). */
interface RuntimeHooks {
  "request:served": (signal: DemandSignal) => void | Promise<void>;   // per served response (§8.1)
  "trace:written": (trace: GenerationTrace) => void | Promise<void>;  // when the trace is written (§15.2)
  "promotion:emitted": (promotion: Promotion) => void | Promise<void>;// a tier transition 3→1→2→0 (§8)
  "route:prebake-candidate": (demand: RouteDemand) => void | Promise<void>; // crossed prebake threshold
  "cache:invalidated": (info: { cause: "data" | "model" | "kit"; count: number }) => void | Promise<void>;
}

/** A single served-request atom the recorder folds + the promotion loop reasons over (FR-014/031). */
interface DemandSignal {
  route: string;
  routeKeyFamily: string;        // (route, intent-shape) family the promotion loop aggregates by
  intent: Intent;
  tier: RenderTier;
  cacheHit: "l1" | "l2" | "miss";
  generationCostMs: number;      // 0 on a cache hit
  generationCostUsd?: number;    // optional metered cost feeding budgets (§76.5)
  at: string;                    // ISO 8601 served-at timestamp
}

/** The vendor-neutral observability seam the conductor wraps each stage in (FR-034). */
interface Telemetry {
  startSpan(name: string, attributes?: Record<string, string | number | boolean>): Span;
}
interface Span {
  setAttribute(key: string, value: string | number | boolean): void;
  recordException(error: unknown): void;
  end(): void;
  // INVARIANT: a misbehaving exporter MUST NEVER affect the wrapped render (swallowed, §15).
}

/** The typed error taxonomy the pipeline raises (FR-035, src/errors.ts). Mapped to safe HTTP status. */
type RuntimeErrorCode =
  | "ingress-failed" | "resolve-failed" | "grounding-failed" | "cache-failed"
  | "generation-failed" | "validation-failed" | "manifest-miss" | "projection-failed"
  | "persist-failed" | "budget-exceeded" | "warm-reached-db" | "invariant-violation";

/** The OPTIONAL capability guards the runtime narrows OPTIONAL provider seams with (FR-032). */
// hasSemanticLayer(cache): cache has searchSemantic + indexSemantic (L2) — else treat as no L2.
// supportsEmbedding(grounding): grounding.embed exists — required to run an L2 probe/fill.
```

**Validation rules (additive)**
- The hook bus is FIRE-AND-FORGET at Persist: a throwing tap **MUST NOT** break the response, and
  hooks **MUST NOT** block the body (FR-031, §8.1, §15.2).
- A `BudgetDecision.maxTier` only ever **caps** (degrades) the selected tier — it never escalates to
  a more expensive tier (FR-036, §76.5; enforced by `capTier`).
- When `hasSemanticLayer(cache)` or `supportsEmbedding(grounding)` is false, L2 is **skipped** and a
  semantically-near request becomes a **miss** — never an error (FR-032, NFR-012).
- A `RuntimeError` body served to a client is the typed `code` only — raw model output is **never**
  leaked (FR-035, FR-009).
- The shipped `Runtime` surface is `{ handle, warm, rollupTraffic }` PLUS additive `invalidate(ev)`
  and a read-only `hooks` bus; `warm()` returns `{ prebaked, attempted?, failed? }` (the required
  `prebaked` field is preserved); `RenderResult` is `{ body, tier, cacheHit }` (the trace is
  delivered via the trace sink / `trace:written` hook, FR-031).

---

## Entity relationships (summary)

```
RenderRequest ──(route,intent,audience,visitorClass)──> CacheKey ──probe──> CacheProvider {L1 exact, L2 semantic}
     │                                                      │
     │ on miss                                              │ data-version scoping (FR-023)
     ▼                                                      ▼
GroundingSnapshot ──> TierDecision ──> RenderPlan ──> ValidationResult ──> Project(per Audience) ──> Persist
     │ dataVersion          │                │                                                          │
     │                      │                └─ EmittedLink ──validate──> RouteManifest                 │
     │                      ▼                                                                           ▼
     │                 Promotion (3→1→2→0)  ◄── DistilledTemplate                               GenerationTrace
     │                                                                                          + TrafficArtifact → .ever/traffic/
     └─ never outlives its dataVersion in L2; never crosses tenant; never carries PII to a shared key
```
