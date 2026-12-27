/**
 * Visitor class: a coarse, privacy-preserving bucket (§10, §56, NFR-009).
 *
 * Derives a `VisitorClass` (locale, role, device, referrer cohort) from request headers WITHOUT
 * ever capturing an individual identity. Every field is a coarse bucket — never a raw IP, raw
 * referrer URL, or PII (§56). The class is a cache-key field, so coarseness is also what keeps the
 * shared cache hit-rate high.
 *
 * Grounding: §10 (Listing 3), §56 (coarse buckets), NFR-009. Nothing invented.
 */

import type { VisitorClass } from "../types.js";

/** The default locale when Accept-Language is absent or unparseable (§56). */
export const DEFAULT_LOCALE = "en-US";

/** The default coarse role/segment when the auth layer supplies none (§56). */
export const DEFAULT_ROLE = "anon";

/** The coarse referrer cohorts a raw referrer maps to — never the raw URL (NFR-009). */
export type ReferrerCohort = "search" | "social" | "referral";

/** Host substrings that map to the `search` cohort (search engines). */
const SEARCH_HOSTS = /google|bing|duckduckgo|yahoo/;
/** Host substrings that map to the `social` cohort (social networks / link shorteners). */
const SOCIAL_HOSTS = /twitter|x\.com|facebook|linkedin|reddit|t\.co/;

/** Derive a coarse device bucket from a User-Agent string (never a fingerprint). */
function deviceFromUserAgent(ua: string | null): VisitorClass["device"] | undefined {
  if (!ua) return undefined;
  if (/mobile|iphone|android(?!.*tablet)/i.test(ua)) return "mobile";
  if (/ipad|tablet/i.test(ua)) return "tablet";
  return "desktop";
}

/**
 * Derive a coarse locale from Accept-Language; falls back to the default (§56). Takes the first
 * language tag, strips the optional `;q=` weight and surrounding whitespace, and ignores a `*`
 * wildcard or an empty tag (so a header like `;q=0.8, *` still yields the default, never an empty
 * or junk locale that would fragment the cache key).
 */
export function localeFromAcceptLanguage(acceptLanguage: string | null): string {
  if (!acceptLanguage) return DEFAULT_LOCALE;
  const first = acceptLanguage.split(",")[0]?.split(";")[0]?.trim();
  if (!first || first === "*") return DEFAULT_LOCALE;
  return first;
}

/** Map a raw referrer to a COARSE cohort — never the raw URL (NFR-009). */
export function referrerCohort(referrer: string | null): ReferrerCohort | undefined {
  if (!referrer) return undefined;
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    if (SEARCH_HOSTS.test(host)) return "search";
    if (SOCIAL_HOSTS.test(host)) return "social";
    return "referral"; // any other external referrer — still coarse, no raw URL
  } catch {
    return undefined; // an unparseable referrer never becomes a cohort (and never throws)
  }
}

/**
 * Build a privacy-preserving VisitorClass from request headers. `role` is supplied by the auth
 * layer (a coarse segment like "anon"|"member"|"admin"), defaulting to {@link DEFAULT_ROLE}.
 *
 * @param headers the request headers (a `null`/missing value is treated as absent — never throws).
 * @param role    the coarse role/segment from the auth layer (defaults to "anon").
 */
export function deriveVisitorClass(
  headers: Headers,
  role: string = DEFAULT_ROLE,
): VisitorClass {
  const vc: VisitorClass = {
    locale: localeFromAcceptLanguage(headers.get("accept-language")),
    role,
  };
  const device = deviceFromUserAgent(headers.get("user-agent"));
  if (device) vc.device = device;
  const cohort = referrerCohort(headers.get("referer"));
  if (cohort) vc.referrerCohort = cohort;
  return vc;
}
