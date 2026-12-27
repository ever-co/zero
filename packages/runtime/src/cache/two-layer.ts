/**
 * The two-layer probe (§10): L1 exact first, then L2 semantic — over a resolved CacheProvider.
 *
 * INVARIANTS (cache-key.ts contract, FR-005/006/022/023):
 *  - L1 is probed before L2 (§10 "exact, then semantic"; §55 step 2).
 *  - An L2 match MUST share the request's dataVersion exactly — a semantic entry never outlives
 *    the data it described (FR-023, §10 false-hit risk). Enforced both here and at the provider.
 *  - If policy.exactMatchOnly, L2 is skipped and a near match is treated as a miss (FR-022).
 *  - A per-visitor entry never reads/writes a shared layer; PII never reaches a shared key.
 *
 * The runtime calls the provider; the storage driver (unstorage) is feature 010.
 */

import type { GroundingProvider } from "../providers.js";
import type { CacheProvider } from "../providers.js";
import { hasSemanticLayer, supportsEmbedding } from "../providers.js";
import type { CacheKey, CachePolicy, RenderPlan } from "../types.js";
import { cacheKey, dataTag, routeTag } from "./key.js";
import { assertSharedSafe, namespaceFor, namespacePrefix } from "./namespace.js";
import { DEFAULT_SEMANTIC_THRESHOLD } from "./policy.js";

/** The result of a two-layer probe (cache-key.ts CacheProbeResult). */
export interface CacheProbeResult {
  hit: boolean;
  via?: "l1" | "l2";
  plan?: RenderPlan;
}

/**
 * Build the namespaced storage key for an exact (L1) lookup. The namespace prefix keeps shared
 * and per-visitor keyspaces from ever colliding (§10, FR-018).
 */
export function storageKeyFor(key: CacheKey, policy: CachePolicy): string {
  const ns = namespaceFor(key, policy.namespace);
  if (ns === "shared") assertSharedSafe(key);
  return `${namespacePrefix(ns)}:${cacheKey(key)}`;
}

/** The L2 namespace string for a key — vector entries are scoped per (namespace, route). */
function semanticNamespace(key: CacheKey, policy: CachePolicy): string {
  const ns = namespaceFor(key, policy.namespace);
  return `${namespacePrefix(ns)}:${key.route}`;
}

/**
 * Clamp a similarity floor into the valid [0,1] band. A policy threshold outside the band would
 * otherwise either accept everything (< 0) or reject everything (> 1); clamping keeps the floor
 * meaningful and matches the cosine range the provider compares against (§10).
 */
function clampSimilarity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SEMANTIC_THRESHOLD;
  return Math.max(0, Math.min(1, value));
}

/**
 * The two-layer cache: a thin orchestration over a resolved CacheProvider that owns the
 * L1-before-L2 ordering, the dataVersion scoping, and the namespace guard. It holds NO state —
 * the provider is the store.
 */
export class TwoLayerCache {
  constructor(
    private readonly cache: CacheProvider,
    /** Used to embed an intent for the L2 probe; optional — without it L2 is skipped. */
    private readonly grounding?: GroundingProvider,
  ) {}

  /**
   * Resolve the L2 semantic seam for a given policy/query, or `undefined` when L2 cannot run:
   * the route forbids semantic serving, no usable query was supplied, the provider lacks the L2
   * seam, or the grounding provider cannot embed. Centralizes the capability checks that gate
   * both {@link probe} and {@link fill} (DRY) and returns the precisely-narrowed seams so neither
   * caller needs an unsafe cast.
   */
  private resolveSemanticSeam(
    policy: CachePolicy,
    semanticQuery: string | undefined,
  ):
    | {
        cache: Required<Pick<CacheProvider, "searchSemantic" | "indexSemantic">>;
        embed: (text: string) => Promise<number[]>;
        query: string;
      }
    | undefined {
    if (policy.exactMatchOnly) return undefined;
    if (typeof semanticQuery !== "string" || semanticQuery.length === 0) return undefined;
    if (!hasSemanticLayer(this.cache)) return undefined;
    const grounding = this.grounding;
    if (grounding === undefined || !supportsEmbedding(grounding)) return undefined;
    return {
      cache: this.cache,
      embed: async (text) => Array.from(await grounding.embed(text)),
      query: semanticQuery,
    };
  }

  /**
   * Probe L1 exact first, then (unless exactMatchOnly) L2 semantic above threshold and within
   * the request's dataVersion. A hit skips generation entirely (§7, FR-006).
   */
  async probe(
    key: CacheKey,
    policy: CachePolicy,
    /** The text to embed for the L2 probe — the resolved intent rendered to a query string. */
    semanticQuery?: string,
  ): Promise<CacheProbeResult> {
    // --- L1: exact ---
    const sk = storageKeyFor(key, policy);
    const exact = await this.cache.getExact(sk);
    if (exact) return { hit: true, via: "l1", plan: exact };

    // --- L2: semantic (skipped when policy forbids it, or no embedder/driver) ---
    const seam = this.resolveSemanticSeam(policy, semanticQuery);
    if (!seam) return { hit: false };

    const embedding = await seam.embed(seam.query);
    const minSimilarity = clampSimilarity(policy.semanticThreshold ?? DEFAULT_SEMANTIC_THRESHOLD);
    const match = await seam.cache.searchSemantic(embedding, {
      namespace: semanticNamespace(key, policy),
      dataVersion: key.dataVersion, // FR-023: must match exactly
      minSimilarity,
    });

    // Defense-in-depth: re-check dataVersion + threshold even though the provider was asked to.
    if (match && match.dataVersion === key.dataVersion && match.similarity >= minSimilarity) {
      return { hit: true, via: "l2", plan: match.plan };
    }
    return { hit: false };
  }

  /**
   * Write a freshly-generated plan into BOTH layers (the 3→1 stream-and-fill promotion, §10):
   * L1 exact (keyed) + L2 semantic (indexed under the embedding), tagged for invalidation by
   * data-version and route so a content change sweeps it correctly.
   */
  async fill(
    key: CacheKey,
    policy: CachePolicy,
    plan: RenderPlan,
    semanticQuery?: string,
  ): Promise<void> {
    const sk = storageKeyFor(key, policy);
    const tags = [dataTag(key.dataVersion), routeTag(key.route)];

    const setOpts: { ttlSeconds?: number; tags?: string[] } = { tags };
    if (policy.ttlSeconds !== undefined) setOpts.ttlSeconds = policy.ttlSeconds;
    await this.cache.setExact(sk, plan, setOpts);

    // Index for L2 only when the route allows semantic serving and an embedder exists.
    const seam = this.resolveSemanticSeam(policy, semanticQuery);
    if (seam) {
      const embedding = await seam.embed(seam.query);
      await seam.cache.indexSemantic(embedding, plan, {
        namespace: semanticNamespace(key, policy),
        dataVersion: key.dataVersion,
        tags,
      });
    }
  }
}

/**
 * Render a resolved intent to a stable query string for embedding/semantic probing. Stable &
 * order-independent so two equivalent intents embed identically.
 *
 * Filter values are coerced to the empty string when absent so a `{ team: undefined }` filter
 * never interpolates the literal text `undefined` into the embedded query.
 */
export function intentToQuery(key: CacheKey): string {
  const intent = key.resolvedIntent;
  const filters = intent.filters ?? {};
  const parts = Object.keys(filters)
    .sort()
    .map((k) => `${k}=${filters[k] ?? ""}`);
  return [key.route, intent.collection ?? "", ...parts, intent.locale].join(" ");
}
