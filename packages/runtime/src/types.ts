/**
 * The shapes the runtime OWNS — ordering + tier/cache logic (data-model.md).
 *
 * Provider contracts (`AgentProvider`, `GroundingProvider`, `CacheProvider`,
 * `RenderEngine`, `Transformer`) are owned by `@ever-zero/core` (feature 002) and only
 * *referenced* here. Field provenance: design §7, §8, §10, §11, §15.2, §55, §56 —
 * most directly cache-key Listing 3 (§10) and the lifecycle trace (§15.2).
 *
 * NOTE: no vendor SDK is imported here (Constitution P8, §75.3). The cache substrate
 * (`unstorage`) and the schema validator (`zod` / `@standard-schema/spec`) are UnJS /
 * generic libraries, not vendors of a swappable capability.
 */

// ---------------------------------------------------------------------------
// Audience & visitor (pipeline-types.ts, §10 Listing 3, §56)
// ---------------------------------------------------------------------------

/**
 * The surface a response is projected for — the ONE cache-key field that differs
 * between an otherwise-identical human and agent request (§10 Listing 3, §55).
 */
export type Audience =
  | "human-html" // rendered UI for a browser
  | "agent-md" // Markdown for an agent to read
  | "agent-json" // JSON for an agent to act
  | "mcp" // MCP resources/read for a tool-using agent
  | "crawler"; // indexable HTML for a search crawler (shared namespace)

/** The set of audiences, in projection order; used for iteration/validation. */
export const AUDIENCES: readonly Audience[] = [
  "human-html",
  "agent-md",
  "agent-json",
  "mcp",
  "crawler",
] as const;

/**
 * A coarse, privacy-preserving bucket — NEVER an individual identity (§10, §56, NFR-009).
 * Used for personalization and as a cache-key field. The visitor class is the ONLY personalization
 * dimension of the cache key (§10 Listing 3); a login can set it via cohorts (§56, feature 032).
 */
export interface VisitorClass {
  locale: string; // e.g. "en-US" — also drives i18n (one data set, many languages, §56)
  role?: string; // coarse role/segment bucket, e.g. "anon" | "backend-eng" (032 CohortPolicy)
  device?: "mobile" | "desktop" | "tablet";
  referrerCohort?: string; // coarse referrer bucket, not a raw referrer URL
  region?: string; // coarse region bucket from the cohort policy, e.g. "EU" | "NA" (§56, 032)
  stage?: string; // coarse seniority bucket from the cohort policy, e.g. "senior" (§56, 032)
  // INVARIANT: no field may carry raw PII or an individual identity (§56, NFR-009, FR-006/008).
}

// ---------------------------------------------------------------------------
// Intent & RenderRequest (§7 step 2, §55 step 1)
// ---------------------------------------------------------------------------

/**
 * The normalized meaning of a request — the shared key across human and agent paths.
 * Derived from URL+headers OR an equivalent agent call.
 *
 * INVARIANT: a human `GET /jobs?team=robotics` and an agent `list_jobs{team:"robotics"}`
 * MUST normalize to the SAME Intent (FR-025, scenario #7).
 */
export interface Intent {
  collection?: string; // e.g. "jobs"
  filters?: Record<string, string>; // e.g. { team: "robotics" }
  locale: string; // a locale lives in the intent (§56)
}

/** The classification of who is asking — set at Resolve (FR-003). */
export type Requester = "human" | "agent";

/** The unit the pipeline operates on, produced at Resolve (§7 step 2). */
export interface RenderRequest {
  route: string; // the stable URL path, e.g. "/jobs"
  intent: Intent; // normalized meaning
  audience: Audience; // human|agent surface
  visitorClass: VisitorClass;
  requester: Requester; // classified at Resolve (FR-003)
  seed: number; // pinned for deterministic replay (§15.2, NFR-002)
}

// ---------------------------------------------------------------------------
// Grounding snapshot & data version (§13, §13.1, §55 step 3)
// ---------------------------------------------------------------------------

export interface GroundingRef {
  uri: string; // provenance pointer, e.g. "jobs/senior-rust.md#frontmatter"
  kind: "collection" | "rag" | "query" | "asset";
}

/**
 * The request-scoped slice of data used to render, plus its content-hash data version.
 * Retrieved at Ground, on a miss only, scoped to the request (no cross-tenant context).
 *
 * INVARIANT: scoped to THIS request only — no cross-tenant context (FR-004, Appendix F).
 * INVARIANT: sources are UNTRUSTED input and MUST NOT inject instructions (NFR-003).
 */
export interface GroundingSnapshot {
  sources: GroundingRef[]; // data-repo files, query rows, retrieved passages (§13, §55 step 3)
  dataVersion: string; // content hash over the grounding data — keys & invalidates the cache (§10, §13.1)
}

// ---------------------------------------------------------------------------
// Cache key, policy, namespace (Listing 3, §10)
// ---------------------------------------------------------------------------

/**
 * The composite cache key — Listing 3 (§10), verbatim field set.
 * Versioning data, model, and kit makes invalidation correct-by-construction.
 */
export interface CacheKey {
  route: string; // /jobs
  resolvedIntent: Intent; // normalized intent + filters
  audience: Audience; // human-html | agent-md | agent-json | mcp | crawler
  visitorClass: VisitorClass; // anon | segment; NEVER raw PII in a shared key
  dataVersion: string; // content hash of the grounding data
  modelVersion: string; // invalidates on model/prompt change
  kitVersion: string; // invalidates on component-kit change
}

/** The two cache namespaces (§10 "Shared vs. per-user"). */
export type CacheNamespace =
  | "shared" // anonymous + crawler responses — maximizes hit-rate & SEO stability
  | "per-visitor"; // personalized responses — PII MUST stay out of shared layers

/** Per-route cache policy (§10 "per-tier policies"; FR-022). See cache/policy.ts for the schema. */
export interface CachePolicy {
  exactMatchOnly: boolean; // disable L2 semantic serving for high-stakes routes (checkout/legal)
  ttlSeconds?: number; // bounds staleness
  namespace: CacheNamespace;
  semanticThreshold?: number; // L2 similarity floor
  /**
   * Cross-audience generation reuse (§55, FR-025): a generation paid ONCE for one audience MUST be
   * reusable across audiences (the key differs only in the `audience` field). When `true` (the
   * default), a miss-path cache fill ALSO writes the same audience-agnostic plan under the sibling
   * audiences' keys so a follow-on request for a different surface is an instant L1 hit with NO
   * second model call. An operator opts a route OUT (e.g. an audience whose content legitimately
   * diverges) by setting this `false`. OPTIONAL + additive: `undefined` is treated as `true`, so
   * existing policies gain the reuse without a config change. The shared crawler namespace is
   * preserved by the existing namespace rule — the fan-out only ever swaps the `audience` field.
   */
  crossAudienceReuse?: boolean;
}

// ---------------------------------------------------------------------------
// Render tier & tier decision (§8 Figure 4, Table 3, §55 step 4)
// ---------------------------------------------------------------------------

/** One of the four render tiers — the chosen cost/latency band (§8 Figure 4, Table 3). */
export enum RenderTier {
  Prebaked = 0, // deploy/warm from data; edge-served (~SSG); ~10–40 ms
  CachedGen = 1, // prior generation reused; revalidated on data change/TTL (~ISR); ~10–60 ms
  TemplateFill = 2, // constrained decode into the component DSL (small model ok); ~50–400 ms
  Synthesis = 3, // full generation, streamed + parse/heal; ~0.3–3 s (TTFB low)
}

/** The cache-hit layer recorded on every trace. */
export type CacheHit = "l1" | "l2" | "miss";

/** The deterministic on-miss tier selection (§55 step 4): cheapest viable. */
export interface TierDecision {
  tier: RenderTier; // Tier-2 if a distilled template fits, else Tier-3
  templateId?: string; // set when tier === TemplateFill (the distilled template used)
  reason: "template-fit" | "novel"; // why this tier was chosen
  // INVARIANT: Tier-0/1 are served BEFORE selection (cache/warm outcomes), not chosen here.
}

// ---------------------------------------------------------------------------
// Render plan & validation (§55, §75.3; FR-009, FR-010)
// ---------------------------------------------------------------------------

/** A link the generated response wants to emit — must resolve to a manifest-valid route (§11). */
export interface EmittedLink {
  toRoute: string; // candidate route or typed route-builder output
  resolved: boolean; // set true only after manifest validation
}

/**
 * The validated, audience-agnostic plan the Agent produces (the json-render IR).
 * ONE plan is projected per audience at Project (§55, §75.3). The IR shape is feature 004.
 */
export interface RenderPlan {
  ir: unknown; // json-render IR (catalog-typed; owned by feature 004)
  provenance: GroundingRef[]; // the data sources each claim drew from (§15.2)
  links: EmittedLink[]; // links to be integrity-checked before serving
  /**
   * How the plan was degraded when it was generated (050 FR-028) — stamped by persist onto the CACHED
   * copy only, so a later cache hit serves the same degraded plan WITH its `x-ever-degraded` kinds.
   * Absent on a clean plan (a clean cache entry is byte-identical to before).
   */
  degradation?: string[];
}

/** The schema + faithfulness gate (§55 step 5; FR-009, FR-010). */
export interface ValidationResult {
  ok: boolean;
  schemaValid: boolean; // structurally valid against the kit schema (Standard Schema / Zod)
  faithful: boolean; // every claim supported by the grounding snapshot
  action: "serve" | "repaired" | "fallback-template"; // never "serve-raw"
  strippedClaims?: string[]; // ungrounded assertions omitted/deferred (omit-or-defer, FR-010)
}

// ---------------------------------------------------------------------------
// Route manifest (§11)
// ---------------------------------------------------------------------------

export interface RouteEntry {
  pattern: string; // concrete ("/about", "/jobs") or parameterized ("/jobs/:id")
  parameterized: boolean; // parameterized routes resolve their params against the data repo
}

/** The authoritative, versioned set of valid routes (§11 "A route manifest"). */
export interface RouteManifest {
  version: string; // the manifest is itself versioned (§11)
  routes: RouteEntry[];
}

// ---------------------------------------------------------------------------
// Promotion, distilled template, traffic artifact (§8, §8.1)
// ---------------------------------------------------------------------------

/** The automatic movement of hot generations toward cheaper tiers (§8 Figure 5). */
export interface Promotion {
  fromTier: RenderTier;
  toTier: RenderTier; // 3→1 (cache) · 1→2 (distill) · 2→0 (prebake) — always cheaper
  routeKeyFamily: string; // the (route, intent-shape) the promotion applies to
}

/**
 * One reusable structural slot in a distilled template body: a path into the IR whose VALUE varied
 * across the recurring generations and so must be filled per-request. The slot carries the value
 * KIND the small model fills (never the fact itself — Constitution Principle 1: the template is
 * technology, not data).
 */
export interface TemplateSlot {
  /** Dotted/indexed path into the IR the slot fills, e.g. "props.label" or "children.0.props.text". */
  path: string;
  /** The value kind the model fills at this slot (drives the grammar's leaf production). */
  kind: "string" | "number" | "boolean";
}

/**
 * The reusable template BODY distilled from recurring Tier-1/3 plans (§8 "distills a template"):
 * the IR's structural SKELETON (node-type tree + the prop/child SHAPE) with the varying leaf values
 * lifted out into {@link TemplateSlot}s. It is technology, NOT facts — the skeleton + the slot PATHS
 * are reusable across every request that shares the intent shape; the small model fills the slots.
 */
export interface TemplateBody {
  /** The skeleton IR: the fixed node-type tree with slot leaves blanked to null. */
  skeleton: unknown;
  /** The set of node `type` discriminators that appear in the skeleton (bounds the grammar). */
  nodeTypes: string[];
  /** The varying leaves the model fills, by IR path (deterministically ordered). */
  slots: TemplateSlot[];
  /** The link route SKELETON (toRoute strings) the recurring plans emitted, for link binding (§11). */
  linkRoutes: string[];
}

/**
 * A constrained-decode GRAMMAR for a Tier-2 fill, DERIVED from the render-kit schema + the distilled
 * body (§8, Constitution P3). It bounds the small model's output to the kit: the allowed node `type`
 * discriminators, the allowed prop keys, the structural node shape, and the typed slot productions.
 * Creds-free — the grammar is computed from the schema/body, never from a model call.
 */
export interface DecodeGrammar {
  /** The closed set of node `type` discriminators the fill may emit (the kit vocabulary). */
  allowedNodeTypes: string[];
  /** The prop keys the fill may set on a node (union observed across the body's nodes). */
  allowedPropKeys: string[];
  /** The required structural shape of every node — the kit invariant the schema enforces. */
  nodeShape: { typeRequired: true; propsKind: "object"; childrenKind: "array" };
  /** The typed slot productions the model fills, mirrored from the body's slots. */
  slots: TemplateSlot[];
  /** True iff the grammar was constrained by a REAL kit schema (vs. body-only fallback). */
  schemaBounded: boolean;
}

/** A reusable template extracted from recurring Tier-3 generations (§8 "distills a template"). */
export interface DistilledTemplate {
  id: string;
  intentShape: string; // the recurring request shape this template serves at Tier-2
  modelVersion: string; // pinned so a model change re-invalidates it (§10)
  kitVersion: string;
  /**
   * The reusable template BODY extracted from the recurring plan(s) — the structural skeleton + the
   * fillable slots. Optional so a binding-only template (id+shape+versions) still type-checks; the
   * distill loop attaches a real body when a sample plan is available (§8).
   */
  body?: TemplateBody;
  /**
   * The constrained-decode GRAMMAR derived from the render-kit schema + body, bounding the Tier-2
   * fill to the kit (Constitution P3). Optional for the same back-compat reason as `body`.
   */
  grammar?: DecodeGrammar;
}

/** Per-route demand record (§8.1) — mirrors traffic-artifact.schema.json. */
export interface RouteDemand {
  route: string;
  requestCount: number; // per-route demand (§8.1)
  lastSeen: string; // recency (ISO 8601) (§8.1)
  tierHits: Partial<Record<RenderTier, number>>; // tier hit/miss distribution (§8.1)
  generationCostMs: number; // cumulative generation cost (§8.1)
  generationCostUsd?: number; // cost-per-route signal (§76.3/§76.5)
  prebakeCandidate?: boolean; // set by the promotion loop for stable high-traffic routes (§8, FR-013)
}

/** Versioned, diffable per-route demand — written back to .ever/traffic/ on a schedule (§8.1). */
export interface TrafficArtifact {
  version: string;
  generatedAt: string; // ISO timestamp
  routes: RouteDemand[];
}

// ---------------------------------------------------------------------------
// Generation trace & budget (§15.2, §76.5)
// ---------------------------------------------------------------------------

/**
 * The replayable record of a response's inputs (§15.2; FR-024, NFR-002).
 *
 * INVARIANT: written for EVERY response (hit or miss) so (intent, dataVersion, seed)
 * replays the projected output exactly (NFR-002, Principle 3).
 */
export interface GenerationTrace {
  intent: Intent;
  groundingSnapshot: GroundingSnapshot;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
  seed: number;
  tier: RenderTier;
  cacheHit: CacheHit;
  audience: Audience;
  timestamp: string;
}

/**
 * The scope a denial-of-wallet budget cap applies at (§76.5) — re-exported from `errors.ts`
 * so the three budget layers are named in exactly ONE place. Kept here for callers that import
 * the data model. Identical to the prior inline `"client" | "route" | "global"` union.
 */
export type { BudgetScope } from "./errors.js";
import type { BudgetScope } from "./errors.js";

/** Denial-of-wallet defense (§76.5; NFR-010). Cap-policy OWNERSHIP is an open clarification. */
export interface Budget {
  scope: BudgetScope; // §76.5 spreads budgets across three layers
  capUsd?: number;
  onBreach: "degrade-cheap-tier"; // serve Tier-0/1 cached/template rather than synthesise
  // INVARIANT: the runtime ALWAYS honours single-flight + the cheap-tier-default backstop (D11).
}
