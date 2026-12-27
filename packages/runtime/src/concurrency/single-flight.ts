/**
 * Single-flight: coalesce N identical concurrent misses into ONE shared generation (§15.1).
 *
 * Without this, N concurrent requests for the same uncached intent each call the AgentProvider —
 * the denial-of-wallet failure mode (§76.5). With it, the first miss runs the generation and the
 * other N-1 await the same promise, then all share the result.
 *
 * INVARIANT: for a given flight key, the wrapped `fn` runs at most once while in flight.
 *
 * Grounding: §15.1 (single-flight), §76.5 (denial-of-wallet). Nothing invented.
 */

/** Coalesces concurrent calls sharing a key onto a single in-flight promise. */
export class SingleFlight<T> {
  private readonly inflight = new Map<string, Promise<T>>();

  /**
   * Run `fn` for `key`, or join the in-flight call if one already exists. The promise is removed
   * from the table once it settles, so a later request re-runs `fn` (cache will usually catch it).
   *
   * The first caller's `fn` runs at most once while in flight; a SYNCHRONOUS throw inside `fn` is
   * captured into the shared rejected promise (so every joiner sees the same error) and the key is
   * still cleared in `finally`, never leaking an entry on failure.
   */
  async run(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const promise = (async () => {
      try {
        return await fn();
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, promise);
    return promise;
  }

  /** Is a generation currently in flight for `key`? — for telemetry/tests, never affects control. */
  has(key: string): boolean {
    return this.inflight.has(key);
  }

  /** The keys currently in flight — for telemetry/tests (a snapshot, safe to iterate). */
  keys(): string[] {
    return [...this.inflight.keys()];
  }

  /** Number of generations currently in flight — for telemetry/tests. */
  size(): number {
    return this.inflight.size;
  }

  /**
   * Forget all tracked in-flight entries WITHOUT cancelling their promises (JS promises are not
   * cancellable). Already-running generations still settle and resolve their joiners; this only
   * detaches them from the table so subsequent calls start fresh. Intended for test teardown.
   */
  clear(): void {
    this.inflight.clear();
  }
}
