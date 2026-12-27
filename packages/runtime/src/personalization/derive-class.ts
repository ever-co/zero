/**
 * deriveVisitorClass — claims + locale + referrer + one-tap → a COARSE VisitorClass (032, §56).
 *
 * The single chokepoint (§56): identity is already stripped (claims.ts), every emitted field is a
 * value from the declared `CohortPolicy` bucket set (bucket.ts), and the result is a coarse class —
 * NEVER an individual identity (FR-006, FR-008). `anon` is the default when there is no session
 * (FR-002). Derivation works on THIN claims alone — enrichment is optional and folds into the SAME
 * coarse buckets (FR-004, FR-005). The class is then the only personalization dimension of the
 * cache key (§10, FR-007).
 *
 * Grounding: §56 (a login can set the class; coarse buckets), §10 (the key field), FR-002/004/006/008.
 */

import { ANON_ROLE } from './cohort-policy.js';
import { bucketOneTap, bucketReferrer, bucketRegion, bucketRole, bucketStage } from './bucket.js';
import { assertNoIdentity } from './claims.js';
import { collapseToFloor, type ClassPopulationEstimator } from './collapse.js';
import type { CohortPolicy, CohortSignals, VisitorClass } from './contracts.js';

/** Options for {@link deriveVisitorClass} — additive; omit for the exact prior behavior. */
export interface DeriveOptions {
  /**
   * The population-count seam that enforces the coarseness FLOOR (FR-019): a class the estimator
   * reports as below `policy.coarseness.minClassSize` is COLLAPSED to its parent bucket BEFORE it
   * keys the cache (de-anonymization defence, NFR-003). DEFAULT-PERMISSIVE: omit it (or return
   * `undefined` from it) and NO collapse happens — the exact behavior before this seam existed.
   */
  populationEstimator?: ClassPopulationEstimator;
}

/** The canonical anon class — the default for anonymous + crawler traffic (FR-002, FR-010). */
export function anonClass(locale: string, signals?: Partial<CohortSignals>): VisitorClass {
  const vc: VisitorClass = { locale, role: ANON_ROLE };
  if (signals?.device) vc.device = signals.device;
  const cohort = bucketReferrer(signals?.referrer);
  if (cohort) vc.referrerCohort = cohort;
  return vc;
}

/**
 * Derive a coarse VisitorClass from already-stripped cohort signals + the policy. Identity is
 * asserted absent (the chokepoint guard, FR-008); every emitted bucket is a member of the policy's
 * closed set (FR-006). With no role signal at all the class stays anon-ish (role `anon`), keeping
 * the shared cache hit-rate high (FR-002, NFR-001).
 */
export function deriveVisitorClass(
  signals: CohortSignals,
  policy: CohortPolicy,
  options?: DeriveOptions,
): VisitorClass {
  assertNoIdentity(signals);

  // Role: prefer the one-tap self-declaration (consented), else an enrichment hint, else anon.
  const oneTap = bucketOneTap(policy, signals);
  const enrichedRole = signals.enriched?.roleHint
    ? bucketRole(policy, signals.enriched.roleHint)
    : undefined;
  const role = oneTap ?? enrichedRole ?? ANON_ROLE;

  const vc: VisitorClass = { locale: signals.locale, role };

  if (signals.device) vc.device = signals.device;

  const referrerCohort = bucketReferrer(signals.referrer);
  if (referrerCohort) vc.referrerCohort = referrerCohort;

  // Region/stage only from enrichment hints (thin free scopes carry neither); coarse buckets only.
  const region = bucketRegion(policy, signals.enriched?.interestHint);
  if (region) vc.region = region;
  const stage = bucketStage(policy, signals.enriched?.roleHint);
  if (stage) vc.stage = stage;

  // COARSENESS FLOOR (FR-019): if the class is sparser than the policy floor, collapse it to its
  // parent bucket BEFORE it can key the cache (de-anonymization defence, NFR-003, scenario-9). This
  // is the single chokepoint — the coarser id is what the cache sees. Default-permissive: with no
  // populationEstimator wired, this is a no-op and the class is returned unchanged.
  return collapseToFloor(vc, policy, options?.populationEstimator);
}

/** A stable id for the coarse class — the per-class namespace id (derived from the class only). */
export function visitorClassId(vc: VisitorClass): string {
  // order-independent over the coarse fields — never identity (FR-008).
  return [
    `l:${vc.locale}`,
    vc.role ? `r:${vc.role}` : '',
    vc.region ? `g:${vc.region}` : '',
    vc.stage ? `s:${vc.stage}` : '',
    vc.device ? `d:${vc.device}` : '',
    vc.referrerCohort ? `c:${vc.referrerCohort}` : '',
  ]
    .filter(Boolean)
    .join('|');
}
