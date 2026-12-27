/**
 * The composite cache key — Listing 3 (§10), field-for-field.
 *
 * Versioning data, model, and kit makes invalidation correct-by-construction (§10). The
 * hash is STABLE and ORDER-INDEPENDENT over the field set: two requests whose intents differ
 * only by key insertion order MUST hash identically (the bi-modal invariant, FR-025).
 *
 * Grounding: §10 (Listing 3), §13.1 (data-version = cache truth). Nothing invented.
 */

import { createHash } from "node:crypto";
import type { CacheKey, Intent, VisitorClass } from "../types.js";

/** The canonical, order-independent shape an {@link Intent} reduces to for hashing/serialization. */
interface CanonicalIntent {
  collection: string | null;
  filters: Record<string, string>;
  locale: string;
}

/**
 * The canonical, order-independent shape a {@link VisitorClass} reduces to for hashing.
 * Coarse cohort buckets ONLY — never a raw identity (§56, NFR-009).
 */
interface CanonicalVisitor {
  locale: string;
  role: string | null;
  device: string | null;
  referrerCohort: string | null;
  region: string | null;
  stage: string | null;
}

/** The canonical, order-independent shape of a whole {@link CacheKey} prior to hashing. */
interface CanonicalKey {
  route: string;
  resolvedIntent: CanonicalIntent;
  audience: CacheKey["audience"];
  visitorClass: CanonicalVisitor;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
}

/**
 * Hash algorithms accepted by {@link cacheKey}. The DEFAULT is `"sha256"` (the prior, fixed
 * behaviour); the union is open to any `node:crypto` digest name via the `string` arm so a
 * deployment can opt into a faster/longer digest without a runtime change — existing callers
 * who pass nothing are unaffected.
 */
export type CacheHashAlgorithm = "sha256" | "sha512" | "sha1" | "md5" | (string & {});

/** The default digest used when {@link cacheKey} is called without an explicit algorithm. */
export const DEFAULT_CACHE_HASH_ALGORITHM = "sha256" as const satisfies CacheHashAlgorithm;

/** The tag-namespace prefix for a data-version invalidation tag (`data:<version>`). */
export const DATA_TAG_PREFIX = "data:" as const;

/** The tag-namespace prefix for a route-family invalidation tag (`route:<route>`). */
export const ROUTE_TAG_PREFIX = "route:" as const;

/**
 * Canonicalize an intent so equivalent intents serialize identically (FR-025).
 *
 * Filter KEYS are sorted so insertion order is irrelevant; filter VALUES are passed through
 * verbatim. A `null`/`undefined` filter value is coerced to the empty string rather than being
 * dropped, so `{ team: undefined }` and `{}` stay distinguishable (the prior `!` assertion would
 * have silently leaked an `undefined` into the JSON).
 */
function canonicalIntent(intent: Intent): CanonicalIntent {
  const filters = intent.filters ?? {};
  const sortedFilters: Record<string, string> = {};
  for (const k of Object.keys(filters).sort()) {
    const v = filters[k];
    sortedFilters[k] = v ?? "";
  }
  return {
    collection: intent.collection ?? null,
    filters: sortedFilters,
    locale: intent.locale,
  };
}

/**
 * Canonicalize a visitor class — coarse bucket only, never raw PII (§56, NFR-009, 032 FR-007/008).
 * The visitor class is the ONLY personalization dimension folded into the key (§10 Listing 3); the
 * region + stage cohort buckets (feature 032) join the same key field so a same-class request is a
 * hit and no identity-bearing value ever reaches the key.
 */
function canonicalVisitor(v: VisitorClass): CanonicalVisitor {
  return {
    locale: v.locale,
    role: v.role ?? null,
    device: v.device ?? null,
    referrerCohort: v.referrerCohort ?? null,
    region: v.region ?? null, // coarse cohort bucket (032 FR-007)
    stage: v.stage ?? null, // coarse cohort bucket (032 FR-007)
  };
}

/**
 * Produce the canonical, order-independent JSON encoding of a cache key. Exposed so the
 * two-layer cache can use it as both the hash input and a human-debuggable tag prefix.
 *
 * The returned string is byte-for-byte stable for two keys that are equal up to filter
 * insertion order — this is the substrate of the bi-modal invariant (FR-025).
 */
export function canonicalizeKey(k: CacheKey): string {
  // Field order here is FIXED so the encoding is deterministic regardless of caller order.
  const canonical: CanonicalKey = {
    route: k.route,
    resolvedIntent: canonicalIntent(k.resolvedIntent),
    audience: k.audience,
    visitorClass: canonicalVisitor(k.visitorClass),
    dataVersion: k.dataVersion,
    modelVersion: k.modelVersion,
    kitVersion: k.kitVersion,
  };
  return JSON.stringify(canonical);
}

/**
 * Hash the composite key (Listing 3). Stable, order-independent over the field set.
 * The returned string is a lowercase hex digest, safe as an unstorage key segment.
 *
 * @param k the composite cache key (Listing 3)
 * @param algorithm OPTIONAL `node:crypto` digest name. Defaults to
 *   {@link DEFAULT_CACHE_HASH_ALGORITHM} (`"sha256"`) — the prior, fixed behaviour. Passing a
 *   different algorithm changes the digest (and therefore the storage key), which is itself a
 *   cache-busting operation, so it MUST be a deploy-time constant, never varied per request.
 */
export function cacheKey(
  k: CacheKey,
  algorithm: CacheHashAlgorithm = DEFAULT_CACHE_HASH_ALGORITHM,
): string {
  return createHash(algorithm).update(canonicalizeKey(k)).digest("hex");
}

/**
 * The invalidation tag for a key's grounding data. Tag-based data invalidation (the ISR
 * `revalidateTag` analogue, §10) matches every key sharing this data version regardless of
 * intent — so a single content change can sweep all dependent entries.
 */
export function dataTag(dataVersion: string): string {
  return `${DATA_TAG_PREFIX}${dataVersion}`;
}

/** The invalidation tag for a route, used to sweep an entire route family. */
export function routeTag(route: string): string {
  return `${ROUTE_TAG_PREFIX}${route}`;
}
