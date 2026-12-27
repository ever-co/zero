/**
 * Contract: visitor-class derivation — claims → coarse cohort.
 *
 * Feature 032-personalization-cohorts. Authoritative TS shape of the visitor class (§56, §10),
 * the request-scoped profile claims, the non-identifying cohort signals, and the
 * `deriveVisitorClass` surface. The cohort is ALWAYS coarse; identity-bearing claims stay
 * request-scoped and never enter a shared cache key/value (§56, §10 "NEVER raw PII in shared
 * cache", Appendix F). Authentication is consumed via the swappable AuthProvider (§37, §72.7),
 * never re-implemented here.
 *
 * This file is the design contract; the implementation lives in packages/runtime/src and the
 * types in packages/core/src. The interfaces the AuthProvider session points at are owned by
 * @ever-zero/core.
 *
 * AS SHIPPED (verified — additive note, contract shape unchanged):
 *   - The TYPES below match the runtime, but they live in @ever-zero/runtime (NOT @ever-zero/core):
 *       VisitorClass            → packages/runtime/src/types.ts (device also allows "tablet")
 *       ProfileClaims / OneTapRoleAnswer / CohortSignals / CohortPolicy / AuthSession
 *                               → packages/runtime/src/personalization/contracts.ts
 *   - The FUNCTION signatures differ from the runtime helpers (TYPES match; call shapes differ):
 *       deriveVisitorClass(ctx: DeriveContext)        → runtime: deriveVisitorClass(signals, policy),
 *                                                        barrel-exported as `deriveCohortClass`
 *                                                        (the bare `deriveVisitorClass` export is the
 *                                                        header-derived (headers, role?) variant)
 *       toCohortSignals(claims, policy, request)      → runtime: toCohortSignals({ claims, policy,
 *                                                        locale, referrer, device, oneTapRole })
 *   - The identity-strip guard ships as `assertNoIdentity(signals)` (claims.ts) + the cache-layer
 *     `assertSharedSafe(key)` / `hasPii(vc)` (cache/namespace.ts).
 *   See docs/specs/032-personalization-cohorts/plan.md "Contract ↔ code signature drift".
 */

// ---------------------------------------------------------------------------
// Coarse bucket tokens — finite, drawn from the deployer's CohortPolicy (FR-006, FR-015)
// ---------------------------------------------------------------------------

/** Finite role buckets; the actual set is declared in CohortPolicy (cohort-policy.schema.json). */
export type RoleBucket = string & { readonly __coarse: 'role' };
export type RegionBucket = string & { readonly __coarse: 'region' };
export type StageBucket = string & { readonly __coarse: 'stage' };

export type Device = 'mobile' | 'desktop';

// ---------------------------------------------------------------------------
// VisitorClass — the coarse cohort; the SOLE personalization dimension (§56, §10)
// ---------------------------------------------------------------------------

/**
 * A coarse, privacy-preserving cohort bucket. NEVER an individual identity (§56, glossary).
 * The only personalization field of the cache key (§10 Listing 3).
 */
export interface VisitorClass {
  /** BCP-47 locale; always present (claim → Accept-Language → route prefix → default). */
  locale: string;
  role?: RoleBucket;
  region?: RegionBucket;
  stage?: StageBucket;
  device?: Device;
  /** Coarse referrer cohort, e.g. "linkedin" | "search" | "direct". */
  referrerCohort?: string;
}

/** The default class for anonymous + crawler traffic — the canonical, shared-cache bucket. */
export type AnonClass = Pick<VisitorClass, 'locale' | 'device' | 'referrerCohort'>;

// ---------------------------------------------------------------------------
// ProfileClaims — request-scoped, identity-bearing. NEVER cached/keyed/shared (FR-008, FR-017)
// ---------------------------------------------------------------------------

/**
 * The claims a thin free-scope OIDC id_token actually carries (research brief / LinkedIn).
 * Identity-bearing fields are request-scoped and stripped before derivation and any shared
 * write (FR-008, Appendix F). Enrichment fields appear ONLY with partner approval (FR-005).
 */
export interface ProfileClaims {
  // --- identity-bearing: REQUEST-SCOPED ONLY ---
  sub: string;
  name?: string;
  email?: string;
  email_verified?: boolean;
  picture?: string;
  // --- non-identifying free-scope signal ---
  locale?: string;
  // --- partner-approved enrichment (only if deployer holds approval) ---
  headline?: string; // → role bucket
  industry?: string; // → interest/role bucket
  company?: string;
}

/** The set of identity-bearing keys that MUST never leave the request (compile-time reminder). */
export type IdentityBearingKey =
  | 'sub'
  | 'name'
  | 'email'
  | 'email_verified'
  | 'picture';

// ---------------------------------------------------------------------------
// CohortSignals — the non-identifying input to derivation (identity already stripped)
// ---------------------------------------------------------------------------

export interface OneTapRoleAnswer {
  /** The user's tap/answer — bounded UI, but treated as untrusted; mapped to a bucket. */
  raw: string;
  /** Which side of the jobs market. */
  intent: 'hiring' | 'applying';
}

export interface CohortSignals {
  locale: string;
  referrer?: string;
  oneTapRole?: OneTapRoleAnswer;
  device?: Device;
  /** Present ONLY with partner approval; already bucketed, never raw claims (FR-005). */
  enriched?: { roleHint?: string; interestHint?: string };
}

// ---------------------------------------------------------------------------
// The AuthProvider session this feature CONSUMES (owned by @ever-zero/core; §37, §72.7)
// ---------------------------------------------------------------------------

/** Produced by the resolved AuthProviderRef provider (Better Auth / Clerk / WorkOS). */
export interface AuthSession {
  authenticated: boolean;
  /** request-scoped claims when authenticated. */
  claims?: ProfileClaims;
  /** RBAC roles for field-level authorization (§37) — DISTINCT from the cohort role bucket. */
  roles?: string[];
}

// ---------------------------------------------------------------------------
// The CohortPolicy this feature READS (declarative; validated by cohort-policy.schema.json)
// ---------------------------------------------------------------------------

export interface CohortPolicy {
  cohorts: {
    roles: string[];
    regions: string[];
    stages: string[];
  };
  coarseness: {
    /** collapse a class to its parent below this many visitors (privacy floor). */
    minClassSize: number;
    /** what a declined/unknown cohort degrades to. */
    fallback: 'anon' | 'locale-only';
  };
  enrichment: {
    /** true ONLY when the deployer holds partner/Graph approval (FR-005, NFR-007). */
    enabled: boolean;
  };
}

// ---------------------------------------------------------------------------
// deriveVisitorClass — the chokepoint. Emits ONLY coarse, policy-bounded values (FR-001..006)
// ---------------------------------------------------------------------------

export interface DeriveContext {
  /** the consumed auth session (or unauthenticated). */
  session: AuthSession;
  /** the declarative cohort policy. */
  policy: CohortPolicy;
  /** request-derived fallbacks: Accept-Language, route locale prefix, UA device, referrer. */
  request: { acceptLanguage?: string; routeLocale?: string; device?: Device; referrer?: string };
}

/**
 * Derive a COARSE visitor class. Strips identity from claims, builds CohortSignals from
 * locale + referrer + optional one-tap (+ optional enrichment), and maps to a bounded bucket.
 * For an unauthenticated request, returns the AnonClass widened to VisitorClass.
 *
 * INVARIANT: the returned VisitorClass contains no identity-bearing value, and every bucket is
 * drawn from `policy` (FR-006, FR-008). The same (signals, policy) is deterministic (NFR-006).
 */
export declare function deriveVisitorClass(ctx: DeriveContext): VisitorClass;

/** Strip identity-bearing claims → non-identifying signals (the boundary, FR-008, FR-017). */
export declare function toCohortSignals(
  claims: ProfileClaims | undefined,
  policy: CohortPolicy,
  request: DeriveContext['request'],
): CohortSignals;
