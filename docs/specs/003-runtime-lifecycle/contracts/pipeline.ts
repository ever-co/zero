/**
 * Contract: the fixed eight-stage pipeline and the RenderRequest → RenderResult type flow.
 *
 * The order is the whole game (§7): the cache and the cheap deterministic stages are
 * consulted BEFORE any large model is touched, and the model appears exactly once, behind a
 * cache (§7 Listing 2). The stage ORDER is not pluggable — it is the constitutional invariant
 * (Principle 4). Each stage touches a swappable provider EXCEPT cache + tier logic, which are
 * the core (§55, §75.3).
 *
 * Grounding: §7 (Listing 2), §55, §75.3. Nothing invented.
 */

import type { Audience, VisitorClass } from "./pipeline-types";

// ---------------------------------------------------------------------------
// Core request/intent shapes (see data-model.md for full field docs).
// ---------------------------------------------------------------------------

export interface Intent {
  collection?: string;
  filters?: Record<string, string>;
  locale: string;
}

export interface RenderRequest {
  route: string;
  intent: Intent;
  audience: Audience;
  visitorClass: VisitorClass;
  requester: "human" | "agent";
  seed: number;
}

export interface GroundingSnapshot {
  sources: { uri: string; kind: "collection" | "rag" | "query" | "asset" }[];
  dataVersion: string;
}

// ---------------------------------------------------------------------------
// The cache key (Listing 3, §10) — re-exported for the cache-key contract.
// ---------------------------------------------------------------------------

export interface CacheKey {
  route: string;
  resolvedIntent: Intent;
  audience: Audience;
  visitorClass: VisitorClass;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
}

export type CacheNamespace = "shared" | "per-visitor";

export interface CachePolicy {
  exactMatchOnly: boolean;
  ttlSeconds?: number;
  namespace: CacheNamespace;
  semanticThreshold?: number;
}

// ---------------------------------------------------------------------------
// Tiers, plan, validation (see render-tier.ts for the tier decision/promotion).
// ---------------------------------------------------------------------------

export enum RenderTier {
  Prebaked = 0,
  CachedGen = 1,
  TemplateFill = 2,
  Synthesis = 3,
}

export interface RenderPlan {
  ir: unknown; // json-render IR; owned by feature 004
  provenance: { uri: string; kind: string }[];
  links: { toRoute: string; resolved: boolean }[];
}

export interface ValidationResult {
  ok: boolean;
  schemaValid: boolean;
  faithful: boolean;
  action: "serve" | "repaired" | "fallback-template"; // never "serve-raw"
  strippedClaims?: string[];
}

export interface RouteManifest {
  version: string;
  routes: { pattern: string; parameterized: boolean }[];
}

export interface GenerationTrace {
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
}

export interface TrafficArtifact {
  version: string;
  generatedAt: string;
  routes: {
    route: string;
    requestCount: number;
    lastSeen: string;
    tierHits: Partial<Record<RenderTier, number>>;
    generationCostMs: number;
    generationCostUsd?: number;
  }[];
}

// ---------------------------------------------------------------------------
// The fixed pipeline as a typed sequence of stages. Order is FIXED, not pluggable.
// ---------------------------------------------------------------------------

/** The eight named stages, in their immutable order (§7, §55). */
export type StageName =
  | "ingress"   // 1 · terminate HTTP/HTTPS/WS; parse URL/headers/cookies/auth
  | "resolve"   // 2 · classify human|agent; derive intent + visitor → RenderRequest
  | "ground"    // 3 · retrieve grounding (miss only); compute data-version hash
  | "cache"     // 4 · L1 exact then L2 semantic; HIT → skip to project (the fast path)
  | "generate"  // 5 · MISS only: cheapest viable tier; the ONE model call
  | "validate"  // 6 · schema + faithfulness; repair or safe-template fallback
  | "project"   // 7 · lower ONE plan to the audience surface
  | "persist";  // 8 · stream to client; write to cache; emit trace + telemetry

/**
 * The accumulating context threaded through the pipeline.
 *
 * ALIGNMENT (shipped src/pipeline/context.ts): the shipped context is a SUPERSET of the fields below,
 * all additive: `parsed` (ingress output: url/path/headers/method), `probe` (raw two-layer result),
 * `tier` + `cacheHit` (the served tier + layer), `body` + `contentType` (project output), `generationCostMs`
 * + `generationCostUsd` (demand/budget signal), and `synthesis` (the Tier-3 stream-and-fill tee). The
 * fields below all exist with the same meaning; `STAGE_ORDER` + `Stage` + `initialContext` + the
 * `isResolved`/`isCacheHit` guards ship alongside it.
 */
export interface PipelineContext {
  raw: Request;
  request?: RenderRequest;          // after resolve
  key?: CacheKey;                   // after cache-key
  snapshot?: GroundingSnapshot;     // after ground (miss only)
  hit?: { tier: RenderTier; plan: RenderPlan; via: "l1" | "l2" }; // after cache probe
  plan?: RenderPlan;                // after generate
  validation?: ValidationResult;    // after validate
  trace?: GenerationTrace;          // after persist
}

/**
 * INVARIANT (enforced by tests, not the type system alone):
 *  - "cache" runs before "generate" in EVERY path.
 *  - "generate" (the AgentProvider call) executes ONLY when "cache" produced no `hit`.
 *  - "validate" runs before "project"; raw output is never projected (FR-009).
 *  - "project" lowers exactly ONE plan, parameterized by `request.audience` (§55, Principle 7).
 */
export type Stage = (ctx: PipelineContext) => Promise<PipelineContext>;

/** The conductor: stages run in StageName order, with the fast path short-circuiting
 *  generate→validate when the cache produces a hit (§7 Listing 2). */
export type Pipeline = (raw: Request) => Promise<Response>;
