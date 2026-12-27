/**
 * Shared (anon/crawler) vs per-visitor namespacing + the PII-exclusion guard (§10, FR-018, NFR-009).
 *
 * A `per-visitor` entry MUST NOT be written to or read from a `shared` layer, and no PII may
 * appear in any shared `CacheKey` field. We enforce this structurally: the namespace prefixes
 * the storage key, and a guard rejects any visitor-class field that looks like raw PII before a
 * key is ever used against a shared layer.
 *
 * Grounding: §10 "Shared vs. per-user", §56 (coarse buckets, never identities). Nothing invented.
 */

import type { CacheKey, CacheNamespace, VisitorClass } from "../types.js";

/**
 * The default crude PII shape guard — emails, long digit runs, raw URLs in a coarse bucket field.
 * Frozen so the shared default array can never be mutated by a caller.
 */
export const DEFAULT_PII_PATTERNS: readonly RegExp[] = Object.freeze([
  /@/, // email-ish
  /\b\d{6,}\b/, // long digit runs (phone/ssn/account)
  /https?:\/\//i, // a raw referrer URL (should be a coarse cohort instead)
]);

/**
 * The default crude PII shape guard, retained as a mutable named export for backward
 * compatibility with callers that imported `PII_PATTERNS` directly. Prefer
 * {@link DEFAULT_PII_PATTERNS} (frozen) for new code.
 */
export const PII_PATTERNS: RegExp[] = [...DEFAULT_PII_PATTERNS];

/**
 * The visitor-class fields that may carry coarse, free-text bucket values and therefore must be
 * scanned for accidental raw PII before a shared key is built. `region` and `stage` are cohort
 * buckets (032 FR-007) folded into the cache key (see cache/key.ts `canonicalVisitor`), so they
 * are scanned too — closing the gap where an identity-shaped `region`/`stage` could otherwise
 * reach a shared key unchecked. `locale`/`device` are constrained vocabularies but are kept in the
 * scan (they were before) as defense-in-depth.
 */
const PII_SCANNED_FIELDS = [
  "role",
  "referrerCohort",
  "locale",
  "device",
  "region",
  "stage",
] as const satisfies readonly (keyof VisitorClass)[];

/**
 * True if any visitor-class field carries something that looks like raw PII (NFR-009).
 *
 * @param v the coarse visitor class to inspect
 * @param patterns OPTIONAL custom PII shape patterns; defaults to {@link DEFAULT_PII_PATTERNS}.
 *   Supplying extra patterns only ever flags MORE inputs as unsafe, never fewer.
 */
export function hasPii(
  v: VisitorClass,
  patterns: readonly RegExp[] = DEFAULT_PII_PATTERNS,
): boolean {
  for (const field of PII_SCANNED_FIELDS) {
    const value = v[field];
    if (typeof value !== "string") continue;
    for (const re of patterns) {
      if (re.test(value)) return true;
    }
  }
  return false;
}

/**
 * Decide the namespace a key belongs in. Crawler + anonymous shared traffic uses "shared" to
 * maximise hit-rate & SEO stability; everything personalized is "per-visitor". The route policy
 * may force a namespace; otherwise the audience/visitor decides.
 */
export function namespaceFor(key: CacheKey, policyNamespace: CacheNamespace): CacheNamespace {
  // A high-stakes/personalized route policy wins.
  if (policyNamespace === "per-visitor") return "per-visitor";
  // Crawlers are always shared (indexable, identity-free).
  if (key.audience === "crawler") return "shared";
  // A request that carries a non-anon role is personalized.
  const role = key.visitorClass.role;
  if (role && role !== "anon") return "per-visitor";
  return "shared";
}

/**
 * Assert a key is legal for a shared layer: no PII in the bucket. Throws if violated so a
 * mistake fails loudly rather than leaking PII into a shared cache (FR-018, NFR-009).
 *
 * @param key the cache key about to be used against a shared layer
 * @param patterns OPTIONAL custom PII shape patterns; defaults to {@link DEFAULT_PII_PATTERNS}.
 */
export function assertSharedSafe(
  key: CacheKey,
  patterns: readonly RegExp[] = DEFAULT_PII_PATTERNS,
): void {
  if (hasPii(key.visitorClass, patterns)) {
    throw new Error(
      "Refusing to use a shared cache key containing raw PII-shaped visitor data (NFR-009, FR-018)",
    );
  }
}

/** The storage-key prefix for a namespace; segments the unstorage keyspace so layers never cross. */
export function namespacePrefix(ns: CacheNamespace): string {
  return ns === "shared" ? "s" : "v";
}
