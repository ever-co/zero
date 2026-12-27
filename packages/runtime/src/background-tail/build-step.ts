/**
 * The per-route build step — idempotent, single-flighted, through the request tiers (030, FR-010/14/15).
 *
 * A background route is built EXACTLY as a foreground request: through the ordinary request/render
 * tiers (cache-first, §8) + the §9.3 self-healing compile loop where Tier-3 is reached — the
 * "background" part is SCHEDULING only, NOT a second renderer (FR-010). Each build is idempotent per
 * its §8/§10 cache key (FR-014); the background tail and any concurrent on-demand request single-
 * flight on that key (FR-015). On heal-budget exhaustion / ungroundable data it returns
 * `{ state: 'fell-back' }` rather than shipping broken code or blocking the rest of the tail (FR-011).
 *
 * Grounding: §8 (tiers), §9.3 (heal loop), §8.1 (stream-and-fill), FR-010/011/012/014/015.
 */

import { buildKeyString } from './idempotency.js';
import type {
  BuildKey,
  BuildOutcome,
  BuildStep,
  RenderPipeline,
  SingleFlightRegistry,
} from './contracts.js';

/**
 * Build one route through the request tiers + the §9.3 heal loop, single-flighted on its cache key.
 * The returned `build()`:
 *   - is idempotent per `key` (a completed key re-run is a no-op cache hit — FR-014);
 *   - single-flights vs. a concurrent on-demand request (exactly one build runs — FR-015);
 *   - on heal-budget exhaustion / ungroundable data returns `{ state: 'fell-back' }` (FR-011);
 *   - produces output recovered to determinism, grounded, and policy-gated EXACTLY as a foreground
 *     render — off-critical-path relaxes nothing (FR-012, Principles 3/5/6).
 */
export function makeBuildStep(args: {
  route: string;
  intent: string;
  key: BuildKey;
  pipeline: RenderPipeline;
  singleFlight: SingleFlightRegistry;
}): BuildStep {
  const { route, intent, key, pipeline, singleFlight } = args;
  return {
    route,
    key,
    // carried so a durable driver can rehydrate this build from data after a crash/redeploy (FR-005).
    intent,
    build(): Promise<BuildOutcome> {
      // single-flight on the §8/§10 cache key — exactly one build per key (FR-014/15).
      return singleFlight.run(key, () => pipeline.render({ route, intent, key }));
    },
  };
}

/** Build the cache/idempotency key for a route at the active kit + data version. */
export function buildKeyFor(route: string, kitVersion: string, dataVersion: string): BuildKey {
  return { route, kitVersion, dataVersion };
}

/** The string form of a step's key — for the no-double-build assertion / dedup. */
export function stepKeyString(step: BuildStep): string {
  return buildKeyString(step.key);
}
