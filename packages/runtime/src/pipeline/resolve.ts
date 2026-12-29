/**
 * Stage 2 · Resolve (§7 step 2, §55 step 1): classify human|agent; derive intent + visitor class.
 *
 * Resolve produces the `RenderRequest` — the unit the rest of the pipeline operates on. The
 * load-bearing invariant: a human `GET /jobs?team=robotics` and an agent `list_jobs{team:"robotics"}`
 * MUST normalize to the SAME `Intent` (FR-025) so they share the cache/grounding bit-for-bit and the
 * key differs ONLY in `audience` (the bi-modal core, Constitution P7).
 *
 * COHORT PERSONALIZATION (032, §56 / FR-037): when a request-scoped auth source yields consented
 * claims, the visitor class is derived through the cohort chokepoint — `toCohortSignals` (identity
 * STRIPPED, FR-008) → best-effort `enrichSignals` (FR-020, bounded + fail-open partner enrichment) →
 * `deriveCohortClass` under the coarseness FLOOR (FR-019, a sparse class collapses to its parent bucket
 * BEFORE it keys the cache). Every emitted field is a member of the closed `CohortPolicy` bucket set
 * (FR-006). A crawler / anonymous request (no session) collapses to the SHARED canonical class
 * (`isCanonical` → `canonicalClass`) so it never receives a personalized variant (FR-010, Principle 11).
 * With NO auth source bound — the DEFAULT — resolve falls back to the bare coarse-role-header class
 * (`deriveVisitorClass(headers, role)`), byte-identical to before (existing callers unaffected). The
 * FR-019 population estimator + FR-020 enricher are ALSO opt-in seams: unbound ⇒ no collapse / no
 * enrichment, so an unconfigured cohort deployment is byte-identical to the pre-seam behaviour.
 *
 * Grounding: §7 step 2, §55 step 1, §10 Listing 3, §56, FR-003, FR-025, FR-037, Constitution P7.
 * Nothing invented.
 */

import { classifyRequester, deriveAudience } from "../audience/classify.js";
import { deriveVisitorClass, localeFromAcceptLanguage } from "../audience/visitor-class.js";
import { asRuntimeError, RuntimeError } from "../errors.js";
import { deriveVisitorClass as deriveCohortClass } from "../personalization/derive-class.js";
import { toCohortSignals, enrichSignals, type ClaimsEnricher } from "../personalization/claims.js";
import type { ClassPopulationEstimator } from "../personalization/collapse.js";
import { isCanonical, canonicalClass } from "../personalization/anon-canonical.js";
import { DEFAULT_COHORT_POLICY } from "../personalization/cohort-policy.js";
import type { AuthSession, CohortPolicy } from "../personalization/contracts.js";
import { fnv1a32 } from "../util/hash.js";
import type { Audience, Intent, RenderRequest, VisitorClass } from "../types.js";
import type { PipelineContext } from "./context.js";

/** The header carrying the coarse role/segment bucket from the auth layer (§56). */
export const ROLE_HEADER = "x-ever-role";

/** The default role when no {@link ROLE_HEADER} is present — an anonymous visitor (§56). */
export const DEFAULT_ROLE = "anon";

/**
 * A request-scoped auth source (032 §56, FR-037): given the parsed request, yield the normalized
 * {@link AuthSession} (consented claims + RBAC roles) for THIS request. Identity-bearing claims are
 * REQUEST-SCOPED — they NEVER reach the cache key (the cohort chokepoint strips them, FR-008). The
 * source is swappable (an OIDC/OAuth adapter); the runtime consumes it, never implements it. DEFAULT
 * (when no source is bound) = an anonymous session, so resolve behaves byte-identically to before.
 */
export type AuthSource = (parsed: {
  url: URL;
  path: string;
  headers: Headers;
  method?: string;
}) => AuthSession | Promise<AuthSession>;

/** The default auth source — always anonymous (no claims), so cohort derivation is inert (FR-002). */
export const ANON_AUTH_SOURCE: AuthSource = () => ({ authenticated: false });

/**
 * Dependencies the resolve stage closes over (032 §56, FR-037). ALL optional; the empty-deps default
 * reproduces the prior behaviour exactly (no auth source → the bare coarse-role-header visitor class).
 */
export interface ResolveDeps {
  /**
   * The request-scoped auth source. DEFAULT = {@link ANON_AUTH_SOURCE} (anonymous). When it yields an
   * authenticated session with claims, the visitor class is derived through the cohort chokepoint.
   */
  authSource?: AuthSource;
  /**
   * The deployer-declared cohort policy (the finite bucket set + coarseness floor). DEFAULT =
   * {@link DEFAULT_COHORT_POLICY}. Only consulted when an auth source yields claims.
   */
  cohortPolicy?: CohortPolicy;
  /**
   * The coarseness-FLOOR population seam (032 FR-019, NFR-003). When bound, a freshly-derived cohort
   * class the estimator reports as below `policy.coarseness.minClassSize` is COLLAPSED to its parent
   * bucket BEFORE it keys the cache (de-anonymization defence). DEFAULT (unset) = default-permissive:
   * NO collapse ever happens, byte-identical to before. Only consulted when a session yields claims.
   */
  populationEstimator?: ClassPopulationEstimator;
  /**
   * The best-effort partner-API enrichment seam (032 FR-020). When bound, the already-stripped coarse
   * signals are enriched (bounded timeout + fail-open degrade) with ADDITIONAL bucketed hints between
   * identity-stripping and class derivation. A down/slow/throwing partner is CAUGHT and the render
   * proceeds on the coarse thin-claims (§56 partner-API-down degrade). DEFAULT (unset) = no enrichment
   * — the signals pass through untouched (byte-identical to before). Only consulted when claims exist.
   */
  enricher?: ClaimsEnricher;
}

/**
 * Derive a normalized Intent from a URL. The collection is the first path segment; query params
 * become sorted filters; the locale comes from the visitor class. This same normalization is what
 * an agent call must produce for the equivalence invariant to hold (FR-025).
 *
 * Duplicate query keys collapse to their FIRST value (matching `URLSearchParams.get`), and key
 * iteration is sorted so the resulting `filters` object is canonical — two URLs differing only in
 * query order normalize to the SAME intent (FR-025).
 *
 * @param url the parsed request URL
 * @param locale the visitor's locale, lifted into the intent (§56)
 */
export function intentFromUrl(url: URL, locale: string): Intent {
  const segments = url.pathname.split("/").filter(Boolean);
  const collection = segments[0];

  const filters: Record<string, string> = {};
  for (const key of [...url.searchParams.keys()].sort()) {
    const value = url.searchParams.get(key);
    if (value !== null) filters[key] = value;
  }

  const intent: Intent = { locale };
  if (collection !== undefined) intent.collection = collection;
  if (Object.keys(filters).length > 0) intent.filters = filters;
  return intent;
}

/**
 * A pinned, deterministic seed for replay (§15.2, NFR-002). Stable per (route, intent, audience):
 * the same triple ALWAYS yields the same non-negative 32-bit seed, so a golden snapshot replays
 * exactly (Principle 3). Implemented with the shared FNV-1a helper (DRY).
 */
export function deriveSeed(route: string, intent: Intent, audience: string): number {
  return fnv1a32(`${route}|${JSON.stringify(intent)}|${audience}`);
}

/**
 * Derive the visitor class for a request (032 §56, FR-037). The cohort path runs ONLY when the auth
 * source yields an authenticated session carrying claims; otherwise it falls back to the bare
 * coarse-role-header class (`deriveVisitorClass(headers, role)`) — byte-identical to the prior
 * behaviour. A crawler / anonymous request always collapses to the SHARED canonical class so it never
 * receives a personalized variant (`isCanonical` → `canonicalClass`, FR-010). Identity is stripped at
 * the cohort chokepoint (`toCohortSignals`/`deriveCohortClass`, FR-008): nothing identity-bearing can
 * reach the returned class — and therefore the cache key.
 */
async function deriveRequestVisitorClass(
  headers: Headers,
  audience: Audience,
  session: AuthSession,
  policy: CohortPolicy,
  seams: { populationEstimator?: ClassPopulationEstimator; enricher?: ClaimsEnricher },
): Promise<VisitorClass> {
  const hasSession = session.authenticated === true;

  // The crawler/anon canonical rule (FR-010, Principle 11): a crawler always — and an anonymous human
  // by default — resolves to the SHARED, indexable canonical render. Enforced BEFORE any class-keyed
  // derivation so a crawler can never trigger a personalized variant (NFR-002, crawler-leakage guard).
  if (isCanonical(audience, hasSession)) {
    return canonicalClass(localeFromAcceptLanguage(headers.get("accept-language")));
  }

  // An authenticated session WITHOUT claims keeps the coarse-role-header class (back-compat); a session
  // WITH claims derives a cohort class through the chokepoint. Identity-bearing claim fields are
  // dropped by `toCohortSignals` and never carried verbatim (FR-008/FR-005).
  if (session.claims) {
    const locale = session.claims.locale ?? localeFromAcceptLanguage(headers.get("accept-language"));
    const referrer = headers.get("referer");
    const stripped = toCohortSignals({
      claims: session.claims,
      policy,
      locale,
      ...(referrer ? { referrer } : {}),
    });
    // FR-020: best-effort partner enrichment on the ALREADY-STRIPPED signals — bounded + fail-open, so
    // a down/slow/throwing partner is caught and the render proceeds on the coarse thin-claims (§56).
    // With no enricher bound this is a pass-through (byte-identical to before). Identity stays stripped:
    // the enricher only ever folds bucketed hints, never a raw claim, so it can never re-introduce PII.
    const signals = await enrichSignals(stripped, seams.enricher);
    // FR-019: the coarseness floor collapses a sparse (de-anonymizing) class to its parent bucket BEFORE
    // it keys the cache; default-permissive when no estimator is bound (no collapse — prior behaviour).
    return deriveCohortClass(signals, policy, { populationEstimator: seams.populationEstimator });
  }

  // No claims (or no auth source bound) → the prior coarse-role-header class, byte-identical to before.
  const role = headers.get(ROLE_HEADER) ?? DEFAULT_ROLE;
  return deriveVisitorClass(headers, role);
}

/**
 * Build the resolve stage closure (§7 step 2), bound to its cohort {@link ResolveDeps}. The DEFAULT
 * (empty deps) reproduces the prior behaviour exactly — the bare {@link resolve} export below is
 * `makeResolve({})`. When an `authSource` is bound and yields consented claims, the visitor class is
 * derived through the cohort chokepoint (FR-037); otherwise the bare coarse-role-header class is used.
 */
export function makeResolve(deps: ResolveDeps = {}) {
  const authSource = deps.authSource ?? ANON_AUTH_SOURCE;
  const cohortPolicy = deps.cohortPolicy ?? DEFAULT_COHORT_POLICY;
  const seams = {
    ...(deps.populationEstimator ? { populationEstimator: deps.populationEstimator } : {}),
    ...(deps.enricher ? { enricher: deps.enricher } : {}),
  };

  return async function resolve(ctx: PipelineContext): Promise<PipelineContext> {
    if (!ctx.parsed) {
      throw new RuntimeError("resolve-failed", "Resolve ran before Ingress parsed the request", {
        stage: "resolve",
      });
    }
    try {
      const { url, path, headers } = ctx.parsed;

      const requester = ctx.web
        ? (ctx.web.audience === "human-html" ? "human" : "agent")
        : classifyRequester(headers);
      const audience = ctx.web?.audience ?? deriveAudience(headers, requester);

      // The auth source is request-scoped: it yields THIS request's session (claims never reach the
      // key — the cohort chokepoint strips identity, FR-008). DEFAULT = anonymous (no claims), so the
      // class is the bare coarse-role-header class — byte-identical to before.
      const session = await authSource(ctx.parsed);
      const visitorClass = await deriveRequestVisitorClass(
        headers,
        audience,
        session,
        cohortPolicy,
        seams,
      );

      const intent = intentFromUrl(url, visitorClass.locale);

      const request: RenderRequest = {
        route: path,
        intent,
        audience,
        visitorClass,
        requester,
        seed: deriveSeed(path, intent, audience),
      };
      // Session middleware can authenticate a caller without an HTTP cookie or bearer.
      if (ctx.web && session.authenticated) {
        return { ...ctx, request, web: { ...ctx.web, shared: false } };
      }
      return { ...ctx, request };
    } catch (err) {
      throw asRuntimeError(err, "resolve-failed", "resolve");
    }
  };
}

/**
 * The bare resolve stage (classify, normalize intent, derive visitor) — `makeResolve({})`. Preserved
 * as a named export so existing direct importers (e.g. the conductor's default) are unaffected; the
 * cohort wiring is opt-in via {@link makeResolve}'s deps.
 */
export const resolve = makeResolve();
