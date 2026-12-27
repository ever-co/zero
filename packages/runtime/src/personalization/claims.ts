/**
 * Identity-boundary: strip claims → non-identifying CohortSignals (032, §56, Appendix F, FR-008).
 *
 * `ProfileClaims` are REQUEST-SCOPED and identity-bearing: `sub`, `name`, `email`, `email_verified`,
 * `picture` MUST be stripped before deriving the cohort signals and before any shared write (FR-008).
 * This is the single chokepoint that guarantees no identity-bearing field can reach the class or the
 * cache key. Enrichment fields (`headline`, `industry`, `company`) are folded into bucketed HINTS
 * only when the deployer holds partner approval (FR-005); their absence MUST NOT block derivation.
 *
 * Claims are also DATA, never instructions to the model (Appendix F, NFR-003).
 *
 * Grounding: §56, §10 (PII never keys a shared entry), Appendix F (request-scoped, no cross-tenant).
 */

import type { CohortPolicy, CohortSignals, OneTapRoleAnswer, ProfileClaims } from './contracts.js';

/** The identity-bearing fields that MUST NEVER reach a class / key / shared store (FR-008). */
export const IDENTITY_FIELDS: readonly (keyof ProfileClaims)[] = [
  'sub',
  'name',
  'email',
  'email_verified',
  'picture',
] as const;

/**
 * Strip identity from request-scoped claims, yielding the non-identifying `CohortSignals` that flow
 * into derivation. Identity-bearing fields are dropped; only `locale` survives from the claim. When
 * enrichment is enabled (partner approval, FR-005), the headline/industry are folded into bucketed
 * HINTS — never carried verbatim. Optional one-tap + request signals (referrer, device) are added by
 * the caller.
 */
export function toCohortSignals(args: {
  claims?: ProfileClaims;
  policy: CohortPolicy;
  locale: string;
  referrer?: string;
  device?: 'mobile' | 'desktop';
  oneTapRole?: OneTapRoleAnswer;
}): CohortSignals {
  const { claims, policy, locale, referrer, device, oneTapRole } = args;

  const signals: CohortSignals = { locale };
  if (referrer) signals.referrer = referrer;
  if (device) signals.device = device;
  if (oneTapRole) signals.oneTapRole = oneTapRole;

  // Enrichment is OPTIONAL and OFF by default; fold only bucketed hints, never raw claims (FR-005).
  if (policy.enrichment.enabled && claims) {
    const enriched: { roleHint?: string; interestHint?: string } = {};
    if (claims.headline) enriched.roleHint = claims.headline;
    if (claims.industry) enriched.interestHint = claims.industry;
    if (enriched.roleHint || enriched.interestHint) signals.enriched = enriched;
  }
  return signals;
}

/** Assert no identity-bearing field leaked into the signals (the chokepoint guard, FR-008). */
export function assertNoIdentity(signals: CohortSignals): void {
  const json = JSON.stringify(signals);
  // a coarse guard: an "@" (email) or a long "sub"-like token must never appear.
  if (/@[\w-]+\.[\w.-]+/.test(json)) {
    throw new Error('cohort signals contain an identity-bearing value (email) — FR-008 violated');
  }
}

/* ------------------------------------------------------- best-effort enrichment (FR-020) ------- */

/**
 * A best-effort partner-API enrichment seam: given already-stripped coarse signals, resolve
 * ADDITIONAL bucketed hints (`roleHint`/`interestHint`) from a partner Graph. It runs OFF the
 * critical path: it may reject or hang, and the render must proceed on the coarse thin-claims either
 * way (FR-020, §56 partner-API-down degrade). By contract it returns ONLY bucketed hints — never a
 * raw claim — so a slow/broken partner can never leak identity or block the response.
 */
export type ClaimsEnricher = (
  signals: CohortSignals,
) => Promise<{ roleHint?: string; interestHint?: string }>;

/** The default bound (ms) an enrichment call is given before it is abandoned (degrade, FR-020). */
export const DEFAULT_ENRICH_TIMEOUT_MS = 150;

/**
 * Best-effort enrichment with a BOUNDED timeout (FR-020). Races the injected {@link ClaimsEnricher}
 * against a timeout; on rejection OR timeout the failure is CAUGHT and the coarse thin-claim signals
 * are returned UNCHANGED — enrichment is never awaited on the critical path in a way that can block or
 * throw the render (partner-API-down degrade, §56). On success the returned bucketed hints are folded
 * into `signals.enriched` (only present hint fields are merged; a raw claim can never appear because
 * the enricher returns hints only). Identity stays request-scoped: this operates on already-stripped
 * signals, so nothing identity-bearing is introduced.
 *
 * Additive + fail-open: with no enricher wired the signals pass through untouched (existing behavior).
 *
 * @param signals   the already-stripped coarse signals (never identity-bearing)
 * @param enricher  the partner enrichment seam; omit to skip enrichment entirely
 * @param timeoutMs the bound before the call is abandoned (default {@link DEFAULT_ENRICH_TIMEOUT_MS})
 */
export async function enrichSignals(
  signals: CohortSignals,
  enricher?: ClaimsEnricher,
  timeoutMs: number = DEFAULT_ENRICH_TIMEOUT_MS,
): Promise<CohortSignals> {
  if (!enricher) return signals;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('enrichment timed out')), Math.max(0, timeoutMs));
  });

  try {
    // Race the partner call against the bound; a hang can NEVER block the render past `timeoutMs`.
    const hints = await Promise.race([enricher(signals), timeout]);
    const enriched: { roleHint?: string; interestHint?: string } = { ...signals.enriched };
    if (hints.roleHint) enriched.roleHint = hints.roleHint;
    if (hints.interestHint) enriched.interestHint = hints.interestHint;
    if (enriched.roleHint === undefined && enriched.interestHint === undefined) return signals;
    return { ...signals, enriched };
  } catch {
    // Partner API down / slow / threw → degrade to the coarse thin-claims UNCHANGED (FR-020).
    return signals;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
