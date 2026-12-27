/**
 * Bucketing — map signals / the one-tap answer to a bounded coarse bucket (032, §56 / §12.1, FR-006).
 *
 * The single chokepoint that enforces COARSENESS: every emitted value is a member of the declared
 * `CohortPolicy` bucket set (closed; FR-006/015) — a free-text one-tap answer is mapped to a bounded
 * bucket (or `unknown-role`), NEVER carried verbatim into a cache dimension (edge case "adversarial
 * one-tap"). The cheap-tier classifier is rules here; a small/in-browser model could bucket the
 * one-tap answer, policy-gated (§12.1) — that path is a HOW left to the cheap tier.
 *
 * Grounding: §56 (coarse buckets), §12.1 (cheap-tier classification), FR-006, FR-015.
 *
 * TODO(NEEDS-CLARIFICATION, 032 plan): rules-only vs model-assisted bucketing — §56 says "maps … to
 *   a coarse bucket" but not how. Rules are the deterministic default; a model-assisted bucket would
 *   ride the §12.1 cheap tier, policy-gated. Routed to Governance.
 */

import { UNKNOWN_ROLE, isKnownRegion, isKnownRole, isKnownStage } from './cohort-policy.js';
import type { CohortPolicy, CohortSignals } from './contracts.js';

/** Map a signal hint to a role bucket from the closed policy set, else `unknown-role` (FR-006). */
export function bucketRole(policy: CohortPolicy, hint: string | undefined): string {
  if (!hint) return UNKNOWN_ROLE;
  const normalized = normalize(hint);
  // exact match on a policy bucket
  if (isKnownRole(policy, normalized)) return normalized;
  // coarse keyword mapping into the closed set (deterministic rules; never free-form)
  for (const role of policy.cohorts.roles) {
    if (role !== UNKNOWN_ROLE && normalized.includes(role.split('-')[0]!)) return role;
  }
  if (/back\s*end|backend|server|api/.test(normalized) && isKnownRole(policy, 'backend-eng')) return 'backend-eng';
  if (/front\s*end|frontend|ui|react/.test(normalized) && isKnownRole(policy, 'frontend-eng')) return 'frontend-eng';
  if (/design/.test(normalized) && isKnownRole(policy, 'designer')) return 'designer';
  if (/product|^pm$|manager/.test(normalized) && isKnownRole(policy, 'pm')) return 'pm';
  return UNKNOWN_ROLE; // bounded: an unknown answer is the catch-all, never carried verbatim
}

/** Map a hint to a region bucket from the closed policy set, else undefined (FR-006). */
export function bucketRegion(policy: CohortPolicy, hint: string | undefined): string | undefined {
  if (!hint) return undefined;
  const normalized = normalize(hint).toUpperCase();
  if (isKnownRegion(policy, normalized)) return normalized;
  return policy.cohorts.regions.includes('other') ? 'other' : undefined;
}

/** Map a hint to a stage bucket from the closed policy set, else undefined (FR-006). */
export function bucketStage(policy: CohortPolicy, hint: string | undefined): string | undefined {
  if (!hint) return undefined;
  const normalized = normalize(hint);
  if (isKnownStage(policy, normalized)) return normalized;
  if (/senior|staff|principal|lead/.test(normalized) && isKnownStage(policy, 'senior')) return 'senior';
  if (/junior|entry|grad|intern/.test(normalized) && isKnownStage(policy, 'junior')) return 'junior';
  if (/mid/.test(normalized) && isKnownStage(policy, 'mid')) return 'mid';
  return policy.cohorts.stages.includes('unknown-stage') ? 'unknown-stage' : undefined;
}

/** Map a raw referrer to a coarse cohort — never the raw URL (NFR-009). */
export function bucketReferrer(referrer: string | undefined): string | undefined {
  if (!referrer) return undefined;
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    if (/google|bing|duckduckgo|yahoo/.test(host)) return 'search';
    if (/linkedin/.test(host)) return 'linkedin';
    if (/twitter|x\.com|facebook|reddit|t\.co/.test(host)) return 'social';
    return 'referral';
  } catch {
    // a bare token (already a cohort) — keep it coarse, never a raw URL.
    return /^[a-z-]{1,20}$/.test(referrer) ? referrer : undefined;
  }
}

/**
 * Map the one-tap answer to a bounded role bucket. The free-text `raw` is treated as UNTRUSTED and
 * mapped through `bucketRole` — never carried verbatim into a cache dimension (FR-006, edge case).
 */
export function bucketOneTap(policy: CohortPolicy, signals: CohortSignals): string | undefined {
  if (!signals.oneTapRole) return undefined;
  return bucketRole(policy, signals.oneTapRole.raw);
}

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}
