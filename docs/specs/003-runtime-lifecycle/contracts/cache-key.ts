/**
 * Contract: the cache key (Listing 3, §10) + the two-layer probe + per-route policy.
 *
 * Versioning data, model, and kit makes invalidation correct-by-construction (§10). The key
 * field set is taken VERBATIM from design Listing 3. A Standard-Schema (Zod) sketch is given
 * so the shape is validator-checkable; Zod is the Appendix L.3 default.
 *
 * Grounding: §10 (Listing 3, Invalidation, Shared-vs-user, Stream-and-fill, false-hit risk),
 * §13.1 (data-version = cache truth). Nothing invented.
 */

import { z } from "zod"; // Standard-Schema default (Appendix L.3); swappable
import type { Audience, VisitorClass } from "./pipeline-types";
import type { Intent } from "./pipeline";

// ---------------------------------------------------------------------------
// The composite key — Listing 3, field-for-field.
// ---------------------------------------------------------------------------

export interface CacheKey {
  route: string;             // /jobs
  resolvedIntent: Intent;    // normalized intent + filters
  audience: Audience;        // human-html | agent-md | agent-json | mcp | crawler
  visitorClass: VisitorClass;// anon | segment; NEVER raw PII in a shared key
  dataVersion: string;       // content hash of the grounding data
  modelVersion: string;      // invalidates on model/prompt change
  kitVersion: string;        // invalidates on component-kit change
}

/** Hash the composite key (Listing 3). Stable, order-independent over the field set. */
export declare function cacheKey(k: CacheKey): string;

// ---------------------------------------------------------------------------
// Per-route policy (§10 "per-tier policies").
// ---------------------------------------------------------------------------

export const CachePolicySchema = z.object({
  /** Disable L2 semantic serving for high-stakes routes (checkout/legal) — §10, FR-022. */
  exactMatchOnly: z.boolean().default(false),
  /** Bounds staleness. [NEEDS CLARIFICATION: binding default — §10 gives no number.] Shipped: OPTIONAL, no baked default. */
  ttlSeconds: z.number().int().positive().optional(),
  /** Shared (anon/crawler) vs per-visitor (personalized; PII out of shared layers) — §10. */
  namespace: z.enum(["shared", "per-visitor"]).default("shared"),
  /** L2 similarity floor. [NEEDS CLARIFICATION: binding default — §10 says "conservative".] */
  semanticThreshold: z.number().min(0).max(1).optional(),
});
export type CachePolicy = z.infer<typeof CachePolicySchema>;

/**
 * ALIGNMENT (shipped src/cache/policy.ts): when a route declares no `semanticThreshold` but L2 is
 * enabled, the runtime applies a conservative SAFE default to minimise the §10 "semantic false hit"
 * hazard. This is overridable per-route or globally (`PolicyResolverOptions.defaultSemanticThreshold`)
 * and the probe clamps any value into [0,1]. The binding governance value is still to be blessed.
 */
export const DEFAULT_SEMANTIC_THRESHOLD = 0.92;

/** ALIGNMENT (shipped): the default policy for a route with no entry — exact+semantic on, shared. */
export const DEFAULT_POLICY: CachePolicy = { exactMatchOnly: false, namespace: "shared" };

// ---------------------------------------------------------------------------
// The two-layer probe contract (§10): L1 exact first, then L2 semantic.
// ---------------------------------------------------------------------------

export interface CacheProbeResult {
  hit: boolean;
  via?: "l1" | "l2";
  plan?: unknown; // the cached RenderPlan, served via projection on a hit
}

/**
 * Probe L1 exact-match first, then L2 semantic (above threshold, within dataVersion), unless
 * the route policy is exactMatchOnly. A hit skips generation entirely (§7, FR-006).
 *
 * INVARIANTS:
 *  - L1 is probed before L2 (§10 "exact, then semantic"; §55 step 2).
 *  - An L2 match MUST share the request's dataVersion exactly — a semantic entry never
 *    outlives the data it described (FR-023, §10 false-hit risk).
 *  - If policy.exactMatchOnly, L2 is skipped and a near match is treated as a miss (FR-022).
 */
export declare function probe(key: CacheKey, policy: CachePolicy): Promise<CacheProbeResult>;

/**
 * ALIGNMENT (shipped src/cache/two-layer.ts): the probe is realized as a method of the `TwoLayerCache`
 * class — `probe(key, policy, semanticQuery?)` — constructed over the resolved `CacheProvider` (+ the
 * `GroundingProvider` for embedding). The optional `semanticQuery` is the resolved intent rendered to a
 * stable string (`intentToQuery(key)`). L2 is reached only when `hasSemanticLayer(cache)` and
 * `supportsEmbedding(grounding)` both hold (FR-032); otherwise a near match is a miss. The companion
 * `fill(key, policy, plan, semanticQuery?)` writes BOTH layers tagged by data-version + route (the 3→1
 * stream-and-fill promotion, §10). The free-function form above remains the conceptual contract.
 */

// ---------------------------------------------------------------------------
// Invalidation (§10): tag-based on data-version; global on model/kit version.
// ---------------------------------------------------------------------------

export interface InvalidationEvent {
  /** "data" → recompute dataVersion, invalidate affected keys tag-based (ISR revalidateTag).
   *  "model" / "kit" → invalidate globally via the respective version field. */
  cause: "data" | "model" | "kit";
  /** For "data": the tag(s) whose keys are now stale (e.g. a changed collection). */
  tags?: string[];
}

/** Apply an invalidation. INVARIANT: a stale entry is never served after its cause fires (FR-017). */
export declare function invalidate(ev: InvalidationEvent): Promise<{ invalidated: number }>;

/**
 * ALIGNMENT (shipped src/cache/invalidate.ts): `invalidate(cache, ev, hooks?)` takes the resolved
 * `CacheProvider` (data → `invalidateTags(ev.tags)`; model/kit → `clearAll()`) and OPTIONALLY the
 * runtime hook bus, firing `cache:invalidated` with the cause + count. The `Runtime.invalidate(ev)`
 * method (runtime-api.ts) wraps this and additionally prunes templates pinned to the old model/kit
 * version on a model/kit bump (§10). Return shape `{ invalidated }` is unchanged.
 */
