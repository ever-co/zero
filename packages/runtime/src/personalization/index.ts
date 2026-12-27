/**
 * Personalization via cohorts — claims → coarse class, the cache-key contribution (032).
 *
 * Barrel for the runtime side of §56: derive a COARSE VisitorClass (claims → buckets, identity
 * stripped at a single chokepoint), fold it into the cache key as the only personalization
 * dimension, route crawler/anon to the shared canonical render, and namespace personalized renders
 * so PII never reaches a shared key/value. The auth/cache providers it reads are swappable; the
 * VisitorClass type lives in ../types.ts (extended with region/stage).
 */

export type {
  ProfileClaims,
  OneTapRoleAnswer,
  CohortSignals,
  CohortPolicy,
  AuthSession,
  RenderRouting,
} from './contracts.js';

export {
  ANON_ROLE,
  UNKNOWN_ROLE,
  DEFAULT_COHORT_POLICY,
  isKnownRole,
  isKnownRegion,
  isKnownStage,
} from './cohort-policy.js';
export {
  IDENTITY_FIELDS,
  toCohortSignals,
  assertNoIdentity,
  enrichSignals,
  DEFAULT_ENRICH_TIMEOUT_MS,
} from './claims.js';
export type { ClaimsEnricher } from './claims.js';
export {
  bucketRole,
  bucketRegion,
  bucketStage,
  bucketReferrer,
  bucketOneTap,
} from './bucket.js';
export { anonClass, deriveVisitorClass, visitorClassId } from './derive-class.js';
export type { DeriveOptions } from './derive-class.js';
export { collapseToFloor } from './collapse.js';
export type { ClassPopulationEstimator } from './collapse.js';
export { isCanonical, namespaceFor, canonicalClass } from './anon-canonical.js';
