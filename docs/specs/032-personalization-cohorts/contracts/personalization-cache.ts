/**
 * Contract: personalization cache policy — visitor class in the key, per-class namespace,
 * and the crawler/anon canonical-render rule.
 *
 * Feature 032-personalization-cohorts. The cache key already carries a visitor class
 * (§10 Listing 3). This contract guarantees: (1) the class is the ONLY personalization
 * dimension and is always coarse; (2) identity-bearing claims never enter a shared key/value
 * (§10 "NEVER raw PII in shared cache", §56, Appendix F); (3) personalized renders live under a
 * per-visitor-class namespace; (4) crawler + default-anon requests resolve to the canonical
 * (anon) render on the shared cache so the URL stays crawlable (§10, Constitution Principle 11).
 *
 * This file is the design contract; the cache ENGINE (CacheProvider, two-layer L1/L2) is out of
 * scope — this feature contributes the key field, the namespace rule, and the audience routing.
 *
 * AS SHIPPED (verified — additive note, contract shape unchanged):
 *   - cacheKey(input)                         → packages/runtime/src/cache/key.ts: cacheKey(k, algorithm?)
 *                                                (k.resolvedIntent is the structured `Intent` object;
 *                                                 optional `CacheHashAlgorithm`, default sha256 — NFR-008)
 *   - RenderRoutingPolicy.isCanonical/.namespace/.canonicalClass
 *                                             → packages/runtime/src/personalization/anon-canonical.ts:
 *                                                isCanonical(audience, hasSession),
 *                                                namespaceFor(audience, vc, hasSession)  [barrel:
 *                                                  `cohortNamespaceFor`, returns 'shared' | `class:${id}`],
 *                                                canonicalClass(locale)
 *   - CacheNamespace 'shared' | `class:${string}`  → the runtime cache-engine enum is the coarser
 *                                                'shared' | 'per-visitor' (packages/runtime/src/types.ts);
 *                                                the personalization layer narrows per-visitor to the
 *                                                concrete `class:<visitorClassId(vc)>` segment.
 *   - assertNoIdentityInShared(namespace, fields) → realized as cache-layer assertSharedSafe(key) +
 *                                                hasPii(vc) and derivation-layer assertNoIdentity(signals).
 *                                                A single `assertNoIdentityInShared` ships in the
 *                                                platform consumer (025-saas-personalization), not yet
 *                                                in @ever-zero/runtime (see research.md follow-up #4).
 *   - resolveProbe(req, versions, routing)    → no single aggregator module; the step-2 pieces are
 *                                                cacheKey + cohortNamespaceFor + cache/two-layer.ts.
 *   See docs/specs/032-personalization-cohorts/plan.md "Contract ↔ code signature drift".
 */

import type { VisitorClass } from './visitor-class';

export type Audience = 'human-html' | 'agent-md' | 'agent-json' | 'mcp' | 'crawler';

// ---------------------------------------------------------------------------
// Cache key WITH visitor class (§10 Listing 3) — FR-007, FR-008
// ---------------------------------------------------------------------------

export interface CacheKeyInput {
  route: string; // "/jobs"
  resolvedIntent: string; // normalized intent + filters
  audience: Audience;
  /** COARSE bucket only — the sole personalization dimension. No identity field, ever. */
  visitorClass: VisitorClass;
  dataVersion: string; // content hash of the grounding data
  modelVersion: string; // invalidates on model/prompt change
  kitVersion: string; // invalidates on component-kit change
}

/**
 * cacheKey = hash(route, resolvedIntent, audience, visitorClass, dataVersion, modelVersion,
 * kitVersion). For a fixed input the key is stable, so the same render is reused across all
 * visitors of one class (FR-011). The visitorClass MUST be coarse and PII-free (FR-007, FR-008).
 */
export declare function cacheKey(input: CacheKeyInput): string;

// ---------------------------------------------------------------------------
// Namespace + audience routing — FR-009, FR-010
// ---------------------------------------------------------------------------

/** Where a render is stored. The shared layer is the indexable, anon/crawler baseline (§10). */
export type CacheNamespace = 'shared' | `class:${string}`;

export interface RenderRoutingPolicy {
  /**
   * crawler (and anonymous human by default) → the shared, indexable canonical render
   * (FR-010, Principle 11). A crawler MUST NOT receive or be able to trigger a personalized
   * variant.
   */
  isCanonical(audience: Audience, hasSession: boolean): boolean;

  /**
   * Personalized renders live under a per-class namespace; the shared layer is never polluted
   * with PII or a personalized variant (FR-008, FR-009). The class id is derived from the
   * COARSE VisitorClass only — never from identity.
   */
  namespace(visitorClass: VisitorClass, hasSession: boolean): CacheNamespace;

  /**
   * The canonical (anon) class used for crawler + anonymous traffic — a coarse, identity-free
   * bucket (locale/device/referrer). This is the indexable baseline (§10, FR-002, FR-010).
   */
  canonicalClass(visitorClass: VisitorClass): VisitorClass;
}

// ---------------------------------------------------------------------------
// The shared-write guard — the load-bearing privacy invariant (FR-008, §10, Appendix F)
// ---------------------------------------------------------------------------

/**
 * Asserts that nothing identity-bearing reaches a SHARED key or value. Implementations MUST
 * call this before any write to the `shared` namespace. Throws if a forbidden field is present.
 *
 * Forbidden in a shared key/value: sub, name, email, email_verified, picture, raw tokens, and
 * any free-text one-tap answer (only bounded buckets are allowed). (§10, §56, Appendix F.)
 */
export declare function assertNoIdentityInShared(
  namespace: CacheNamespace,
  payloadKeyFields: ReadonlyArray<string>,
): void;

// ---------------------------------------------------------------------------
// Request-resolution shape — ties §55 step 1 (normalize) to step 2 (cache probe)
// ---------------------------------------------------------------------------

export interface NormalizedRequest {
  route: string;
  resolvedIntent: string;
  audience: Audience;
  visitorClass: VisitorClass; // derived per §55 step 1 (see contracts/visitor-class.ts)
  hasSession: boolean;
}

/** Resolve the probe key + namespace for a normalized request (§55 step 2, §10). */
export declare function resolveProbe(
  req: NormalizedRequest,
  versions: { dataVersion: string; modelVersion: string; kitVersion: string },
  routing: RenderRoutingPolicy,
): { key: string; namespace: CacheNamespace };
