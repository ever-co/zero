/**
 * HealOutcome + the cache-key annotation (029, §9.3 / §8 / §10, FR-006/FR-009/FR-009a).
 *
 * Builds the loop's terminal result (`first-pass` at attempt 1 / `healed` at k>1 / `fallback` on
 * exhaustion) and the `HealedArtifact` provenance. A healed artifact is keyed IDENTICALLY to a
 * first-pass artifact at the same `(intent, dataVersion, modelVersion, seed, kitVersion)` — the
 * `healed`/`attempts` fields are provenance only, NOT cache-key fields — so a subsequent identical
 * request HITS the cache with no heal loop ("healed at most once", FR-009).
 *
 * THE ONE KEY-AFFECTING ESCALATION (opt-in, RESOLVED Governance — Clarification #5; FR-005a/FR-009a):
 *   the stronger-model bump on the LAST attempt (§9.3 "and/or model on later attempts"). It is OFF by
 *   default, so the paragraph above holds unchanged. When it is opted in AND the bump actually
 *   produced the passing artifact, the ESCALATED model-version is recorded in the artifact's
 *   `cacheKey.modelVersion` (via the optional `escalatedModelVersion` passed to {@link passOutcome}),
 *   so a later BASE-model request does NOT falsely hit the escalated-model artifact and the escalated
 *   artifact is pinned to the model that made it. Reproducibility is never silently broken — this is
 *   the documented opt-in cost. (Temperature and attempt-count never enter the key — FR-015.)
 *
 * Grounding: §9.3 (healed at most once; escalate model on later attempts), §8 (promotion loop),
 *   §10/§25 (cache key), FR-006, FR-009, FR-005a, FR-009a, Clarification #5.
 */

import type {
  CacheKey,
  ExhaustReason,
  HealedArtifact,
  HealOutcome,
  SafeFallback,
} from './contracts.js';

/**
 * Build a passing outcome: `first-pass` iff attempt 1, else `healed` (FR-006, FR-009).
 *
 * @param artifact the sandbox-loaded passing artifact (carries the §10 cache key the cache stage computed)
 * @param attempts the 1-based attempt index that passed (1 = first pass, k>1 = healed)
 * @param escalatedModelVersion OPTIONAL — the ESCALATED model-version to stamp into the artifact's
 *   `cacheKey.modelVersion` when the opt-in last-attempt model bump produced this artifact (FR-005a/
 *   FR-009a). Omitted (the default) ⇒ the key is unchanged (base-model version) and the healed
 *   artifact keys identically to a first-pass one — today's reproducible behavior, additive.
 */
export function passOutcome(
  artifact: HealedArtifact,
  attempts: number,
  escalatedModelVersion?: string,
): HealOutcome {
  if (attempts <= 1) {
    return { kind: 'first-pass', artifact: annotate(artifact, 1, escalatedModelVersion), attempts: 1 };
  }
  return { kind: 'healed', artifact: annotate(artifact, attempts, escalatedModelVersion), attempts };
}

/** Build a fallback outcome on exhaustion (FR-007). */
export function fallbackOutcome(fallback: SafeFallback, attempts: number): HealOutcome {
  return { kind: 'fallback', fallback, attempts };
}

/**
 * Annotate the artifact's provenance (`healed`, `attempts`). By default this does NOT touch the cache
 * key — the key carries no `attempts`/`healed`/temperature field, so the healed artifact keys
 * identically to a first-pass one (FR-009, FR-015).
 *
 * The SOLE key-affecting case (opt-in; RESOLVED Governance, Clarification #5 / FR-009a): when an
 * `escalatedModelVersion` is supplied — i.e. the opt-in last-attempt model bump produced this
 * artifact — it replaces `cacheKey.modelVersion`, so the artifact is pinned to the escalated model
 * and a base-model request does not falsely hit it. Absent that argument the key is untouched.
 */
function annotate(
  artifact: HealedArtifact,
  attempts: number,
  escalatedModelVersion?: string,
): HealedArtifact {
  const base: HealedArtifact = { ...artifact, healed: attempts > 1, attempts };
  if (escalatedModelVersion === undefined || escalatedModelVersion === artifact.cacheKey.modelVersion) {
    return base;
  }
  // Pin the healed artifact to the ESCALATED model-version (the opt-in cost — reproducibility under
  // the base model is intentionally NOT preserved; a base-model request must miss this entry).
  const cacheKey: CacheKey = { ...artifact.cacheKey, modelVersion: escalatedModelVersion };
  return { ...base, cacheKey };
}

/** The exhaustion reason for the fallback (mirrors the budget gate's reason). */
export type { ExhaustReason };
