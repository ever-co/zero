/**
 * Cohort/personalization contracts — claims → coarse class, the identity boundary (032, §56 / §10).
 *
 * AUTHORITATIVE SHAPE: docs/specs/032-personalization-cohorts/contracts/visitor-class.ts. The
 * `VisitorClass` type itself lives in @ever-zero/runtime's types.ts (extended with region/stage); the
 * `CohortPolicy`, `ProfileClaims`, and `AuthProvider` session contract belong in @ever-zero/core. The
 * runtime owns the DERIVATION + the cache-key contribution + the per-class namespace enforcement.
 * The auth/cache providers it reads are swappable (consumed as typed providers); the policy that
 * PII never keys a shared entry is a CORE INVARIANT, not a plugin's choice (§55, §56).
 *
 * The coarse-bucket invariant is load-bearing (§56): the whole privacy + cache story collapses if
 * any identity-bearing field leaks into the class or key. A single chokepoint (derive-class →
 * bucket) emits ONLY values from the declared bucket set.
 */

import type { VisitorClass } from '../types.js';

/**
 * The claims an OAuth/OIDC provider returns this request — request-scoped, IDENTITY-BEARING, NEVER
 * cached/keyed/shared (§56, research brief, Appendix F). Free-scope claims are thin; rich claims
 * appear only with partner approval.
 */
export interface ProfileClaims {
  // identity-bearing — REQUEST-SCOPED, never keyed, never shared (FR-008, FR-017):
  sub: string;
  name?: string;
  email?: string;
  email_verified?: boolean;
  picture?: string;
  // non-identifying signal available on the free scope:
  locale?: string;
  // partner-approved enrichment (ONLY if the deployer holds approval — FR-005):
  headline?: string;
  industry?: string;
  company?: string;
}

/** A consented coarse self-declaration; mapped to a bounded bucket, never carried verbatim (FR-006). */
export interface OneTapRoleAnswer {
  raw: string; // the user's tap/answer (bounded UI, but treated as untrusted)
  intent: 'hiring' | 'applying'; // which side of the jobs market
}

/** The only data that flows into deriveVisitorClass — identity already STRIPPED (§56, FR-008). */
export interface CohortSignals {
  locale: string; // from claim, Accept-Language, or route prefix
  referrer?: string; // request referrer → referrerCohort
  oneTapRole?: OneTapRoleAnswer; // optional, consented self-declaration
  device?: 'mobile' | 'desktop';
  /** present ONLY when the deployer holds partner approval (bucketed, not raw) — FR-005 */
  enriched?: { roleHint?: string; interestHint?: string };
}

/** The deployer-declared finite bucket set + coarseness floor (declarative; ever.yml, §56). */
export interface CohortPolicy {
  cohorts: {
    roles: string[]; // finite, closed; e.g. ["backend-eng", "frontend-eng", "unknown-role"]
    regions: string[]; // e.g. ["EU", "NA", "APAC", "other"]
    stages: string[]; // e.g. ["junior", "mid", "senior", "unknown-stage"]
  };
  coarseness: {
    /** collapse to the parent bucket below this many visitors [NEEDS CLARIFICATION: the floor N]. */
    minClassSize: number;
    /** the fallback when a class is too small: drop to anon or locale-only [NEEDS CLARIFICATION]. */
    fallback: 'anon' | 'locale-only';
  };
  enrichment: {
    /** true ONLY with partner/Graph approval (FR-005); defaults to false. */
    enabled: boolean;
  };
}

/** The normalized session/RBAC object from the swappable AuthProvider (consumed, not implemented). */
export interface AuthSession {
  authenticated: boolean;
  claims?: ProfileClaims; // present when authenticated (request-scoped)
  roles?: string[]; // RBAC roles for field-level authorization (§37) — NOT the cohort
}

/** The cache-key input (mirrors §10 Listing 3); the runtime's CacheKey carries the same fields. */
export type { VisitorClass };

/** The render routing for the crawler/anon canonical rule + the per-class namespace (FR-009/010). */
export interface RenderRouting {
  /** crawler + default anon → the shared, indexable canonical render (FR-010, Principle 11). */
  isCanonical(audience: string, hasSession: boolean): boolean;
  /** personalized renders live under a per-class namespace; PII never in the shared layer. */
  namespace(visitorClass: VisitorClass, hasSession: boolean): 'shared' | `class:${string}`;
}
