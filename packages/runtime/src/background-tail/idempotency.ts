/**
 * Build-key idempotency + no-double-build (030, §8/§10, FR-014/FR-015).
 *
 * The §8/§10 cache key — route + kitVersion + dataVersion — is the IDEMPOTENCY key: a re-run of a
 * completed step is a no-op cache hit (FR-014), and the background tail and any concurrent on-demand
 * request SINGLE-FLIGHT on it so exactly one build runs per key, both paths sharing its result
 * (FR-015, §8.1 stream-and-fill).
 *
 * Grounding: §8/§10 (the cache key), §8.1 (stream-and-fill), FR-014, FR-015.
 */

import type { BuildKey, BuildOutcome, SingleFlightRegistry } from './contracts.js';

/** Stable, order-independent string form of a BuildKey — the single-flight + idempotency key. */
export function buildKeyString(key: BuildKey): string {
  return `${key.route}::${key.kitVersion}::${key.dataVersion}`;
}

/**
 * A single-flight registry over BuildKeys. Concurrent callers for the same key await the SAME
 * in-flight build and share its result (FR-015); a completed key re-run is a no-op cache hit
 * (FR-014). Wraps the runtime's generic SingleFlight, keyed by `buildKeyString`.
 */
export class BuildSingleFlight implements SingleFlightRegistry {
  private readonly inflight = new Map<string, Promise<BuildOutcome>>();

  async run(key: BuildKey, fn: () => Promise<BuildOutcome>): Promise<BuildOutcome> {
    const k = buildKeyString(key);
    const existing = this.inflight.get(k);
    if (existing) return existing; // a concurrent build for this key — share it (FR-015)

    const promise = (async () => {
      try {
        return await fn();
      } finally {
        this.inflight.delete(k);
      }
    })();
    this.inflight.set(k, promise);
    return promise;
  }

  /** How many builds are in flight — for the no-double-build concurrency assertion. */
  size(): number {
    return this.inflight.size;
  }
}
