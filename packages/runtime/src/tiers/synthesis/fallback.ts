/**
 * The safe-fallback selector on heal-loop exhaustion (029, §9.3 / §9 / §26, FR-007).
 *
 * On exhaustion (N attempts OR the §25 budget) the loop degrades to the constrained DSL / Tier-2
 * distilled template — valid by construction — served INSTEAD of broken code (§9 "Validate, then
 * repair, then fall back"). The fallback is SELECTED here, BUILT by Tier-2 (§8, 003); it is NEVER
 * the last failing Tier-3 artifact (FR-007, NFR-001). If no Tier-2 template fits, the fallback is
 * the constrained DSL itself — still bounded and on-brand.
 *
 * Grounding: §9.3 (fall back to the DSL/Tier-2 template), §9, §26, FR-007, NFR-001, Principle 3.
 */

import type { ExhaustReason, FallbackSeam, SafeFallback, Tier3Intent } from './contracts.js';

/**
 * Select the safe fallback for an exhausted heal loop. Delegates to the consumed Tier-2/DSL seam
 * (003/§8), carrying the exhaustion reason. The returned fallback is valid by construction; it is
 * NEVER the last failing Tier-3 artifact (FR-007).
 */
export async function selectFallback(
  fallback: FallbackSeam,
  intent: Tier3Intent,
  reason: ExhaustReason,
): Promise<SafeFallback> {
  return fallback.select(intent, reason);
}
