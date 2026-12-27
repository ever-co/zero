/**
 * The declarative cohort policy — the finite bucket set + coarseness floor (032, §56).
 *
 * The deployer-declared mapping of signals → the finite coarse buckets, plus the minimum-coarseness
 * rule. Declarative data, Agent-editable (Principle 1) — never an ever.config.ts. The bucket sets are
 * finite + closed; derivation emits ONLY values from these sets (FR-006, FR-015). Enrichment
 * defaults to OFF (true only with partner approval — FR-005).
 *
 * Grounding: §56 (coarse buckets + coarseness), Principle 1 (declarative), FR-005/006/015.
 */

import type { CohortPolicy } from './contracts.js';

/** The anon role bucket — the default when there is no authenticated session (FR-002). */
export const ANON_ROLE = 'anon' as const;
/** The catch-all role bucket when a signal maps to no known role. */
export const UNKNOWN_ROLE = 'unknown-role' as const;

/**
 * The built-in default cohort policy — a small finite bucket set with enrichment OFF. A deployer
 * overrides this in ever.yml; the runtime validates the override against cohort-policy.schema.json.
 *
 * TODO(NEEDS-CLARIFICATION, 032 plan): the coarseness floor N (minClassSize) and the
 *   degrade-to-anon-vs-locale-class threshold — §56 sets coarseness as a principle, not a number.
 *   Routed to Governance.
 */
export const DEFAULT_COHORT_POLICY: CohortPolicy = {
  cohorts: {
    roles: ['backend-eng', 'frontend-eng', 'designer', 'pm', UNKNOWN_ROLE],
    regions: ['EU', 'NA', 'APAC', 'other'],
    stages: ['junior', 'mid', 'senior', 'unknown-stage'],
  },
  coarseness: {
    minClassSize: 50, // [NEEDS CLARIFICATION] collapse to the parent bucket below this
    fallback: 'anon', // [NEEDS CLARIFICATION] or "locale-only"
  },
  enrichment: {
    enabled: false, // true ONLY with partner/Graph approval (FR-005)
  },
};

/** Whether a candidate value is a member of the policy's role bucket set (closed; FR-006/015). */
export function isKnownRole(policy: CohortPolicy, role: string): boolean {
  return policy.cohorts.roles.includes(role);
}
export function isKnownRegion(policy: CohortPolicy, region: string): boolean {
  return policy.cohorts.regions.includes(region);
}
export function isKnownStage(policy: CohortPolicy, stage: string): boolean {
  return policy.cohorts.stages.includes(stage);
}
