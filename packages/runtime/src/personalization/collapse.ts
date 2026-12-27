/**
 * The coarseness FLOOR — collapse a sparse VisitorClass to its parent bucket (032, §56, FR-019).
 *
 * FR-019 / NFR-003 / acceptance-scenario-9: a coarse class whose real-world POPULATION is below the
 * policy floor (`coarseness.minClassSize`) must NOT key a cache entry on its own — a low-population
 * class approaches an individual identity (a de-anonymization risk). Before the class becomes a cache
 * key it is COLLAPSED to its parent bucket: the finest distinguishing field is dropped, along the
 * declared parent hierarchy, and the class is re-derived until it either clears the floor or has been
 * fully coarsened to the policy `fallback` (`anon` or `locale-only`).
 *
 * The population count is an INJECTED SEAM ({@link ClassPopulationEstimator}) — the runtime does not
 * itself count visitors; a deployer wires an estimator (analytics, a k-anonymity table, …). The seam
 * is DEFAULT-PERMISSIVE: with no estimator (or an estimate of `undefined` = "unknown") NO collapse
 * happens, so a deployment that has not configured population counting sees the EXACT prior behavior
 * (additive — existing callers are unaffected). Only a class the estimator reports as sparse collapses.
 *
 * The collapse is applied at the single chokepoint (derive-class.ts) BEFORE the class keys the cache,
 * so the coarser class id is what is written/read — never the sparse one (FR-007/019).
 *
 * Grounding: §56 (coarse buckets + coarseness floor), NFR-003 (de-anonymization), FR-019, scenario-9.
 */

import { ANON_ROLE } from './cohort-policy.js';
import type { CohortPolicy, VisitorClass } from './contracts.js';

/**
 * The population-count seam: an estimate of how many distinct visitors currently fall into `vc`.
 * Return `undefined` when the population is UNKNOWN (the default-permissive answer — no collapse).
 * A deployer wires a real estimator (analytics/k-anonymity); the runtime never counts on its own.
 * Pure/synchronous by contract so the collapse stays on the fast, no-await derivation path.
 */
export type ClassPopulationEstimator = (vc: VisitorClass) => number | undefined;

/**
 * The parent hierarchy: the finest-grained (most identifying) field FIRST. Collapsing drops fields
 * in THIS order — `stage` → `region` → `role` → `locale` → the policy fallback (anon / locale-only).
 * Dropping the finest field first widens the bucket the least at each step, so the class stays as
 * specific as the floor allows.
 */
const COLLAPSE_ORDER: readonly (keyof VisitorClass)[] = ['stage', 'region', 'role', 'device', 'referrerCohort'];

/**
 * Estimate the population of `vc` through the seam. `undefined` (unknown) is treated as "at or above
 * the floor" — the DEFAULT-PERMISSIVE reading: an unconfigured deployment never collapses (additive).
 */
function isSparse(
  vc: VisitorClass,
  minClassSize: number,
  estimate: ClassPopulationEstimator | undefined,
): boolean {
  if (!estimate) return false; // no estimator configured → never collapse (prior behavior)
  const count = estimate(vc);
  if (count === undefined) return false; // unknown population → default-permissive, no collapse
  return count < minClassSize;
}

/**
 * Drop the finest still-present distinguishing field from `vc`, returning the coarser class — or
 * `undefined` when there is nothing left to drop but `locale` (the caller then applies the policy
 * fallback). `role` collapses to the `anon` bucket rather than being removed (an anon-role class is
 * the shared baseline the namespace rule already routes to `shared`).
 */
function dropFinest(vc: VisitorClass): VisitorClass | undefined {
  for (const field of COLLAPSE_ORDER) {
    if (field === 'role') {
      // role present + not already anon → collapse it to the anon bucket (the shared baseline).
      if (vc.role !== undefined && vc.role !== ANON_ROLE) {
        return { ...vc, role: ANON_ROLE };
      }
      continue;
    }
    if (vc[field] !== undefined) {
      const next = { ...vc };
      delete next[field];
      return next;
    }
  }
  return undefined; // only locale (+ possibly an anon role) remains — fully coarsened.
}

/**
 * Collapse `vc` to its parent bucket until its estimated population clears the policy floor
 * (`coarseness.minClassSize`), or it is fully coarsened to the policy `fallback` (FR-019, scenario-9).
 * The population count comes from the injected {@link ClassPopulationEstimator} seam; with no
 * estimator (or an `undefined` estimate) NOTHING collapses — the default-permissive, back-compatible
 * behavior. Pure: never mutates `vc`; returns a NEW class (or `vc` itself when no collapse is needed).
 *
 * @param vc        the freshly-derived coarse class (identity already stripped upstream, FR-008)
 * @param policy    the cohort policy carrying `coarseness.minClassSize` + `coarseness.fallback`
 * @param estimate  the population-count seam; omit for the default (no collapse)
 */
export function collapseToFloor(
  vc: VisitorClass,
  policy: CohortPolicy,
  estimate?: ClassPopulationEstimator,
): VisitorClass {
  const minClassSize = policy.coarseness?.minClassSize;
  // No estimator, or a non-positive/absent floor → nothing to enforce (default-permissive).
  if (!estimate || typeof minClassSize !== 'number' || minClassSize <= 0) return vc;

  let current = vc;
  // Bounded by the number of droppable fields (COLLAPSE_ORDER) — always terminates.
  for (let guard = 0; guard <= COLLAPSE_ORDER.length + 1; guard += 1) {
    if (!isSparse(current, minClassSize, estimate)) return current;
    const coarser = dropFinest(current);
    if (coarser === undefined) break; // fully coarsened — apply the policy fallback below.
    current = coarser;
  }

  // Still sparse after dropping every distinguishing field → the declared fallback (FR-019).
  // `'locale-only'` keeps just the locale (+ anon role); `'anon'` is the same shared baseline.
  return { locale: current.locale, role: ANON_ROLE };
}
