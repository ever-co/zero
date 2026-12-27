/**
 * The demand spool — an append-only buffer of raw demand events (028, §8.1).
 *
 * The request path must stay cache-first (Principle 4): harvesting is a serve-time SIDE-EFFECT that
 * only APPENDS a demand event (cheap, fire-and-forget — like `observe`, §73.1). It does NO awaited
 * per-request work — no clustering, no grounding, no synthesis (those are the OFFLINE pass). The
 * spool is drained later by the offline rollup (@ever-zero/plugin-self-building) into the versioned
 * `.ever/demand/` ledger.
 *
 * INVARIANT: appending is synchronous and never throws on the request path; a failing sink is
 * swallowed so a harvest can never break a render (NFR-006).
 *
 * Grounding: §8.1 (serve-time harvest → offline rollup), §73.1 (fire-and-forget observe), Principle 4.
 */

import type { DemandEvent } from "./contracts.js";

/** A sink the spool appends to — defaults to an in-memory buffer; a plugin may back it with a file. */
export interface DemandSpoolSink {
  /** Append one raw event. MUST be cheap and non-throwing on the request path. */
  append(event: DemandEvent): void;
}

/** Construction options for {@link DemandSpool} (all optional; defaults preserve prior behavior). */
export interface DemandSpoolOptions {
  /**
   * Optional upper bound on how many events the in-memory spool retains. When the buffer is full,
   * the OLDEST event is dropped to make room for the newest (a bounded ring), so an un-drained
   * spool can never grow without limit and exhaust memory on a long-running serve process.
   *
   * Defaults to `undefined` (UNBOUNDED) — the prior behavior. A non-positive or non-finite value
   * is treated as unbounded. When set, it is truncated to a non-negative integer.
   */
  maxEvents?: number;
}

/** The in-memory demand spool — the default sink, drained by the offline rollup. */
export class DemandSpool implements DemandSpoolSink {
  private readonly events: DemandEvent[] = [];

  /** Resolved capacity: a positive integer cap, or `undefined` for unbounded (the default). */
  private readonly maxEvents: number | undefined;

  /** Count of events dropped because the bounded buffer was full (0 when unbounded). */
  private droppedCount = 0;

  /**
   * @param options optional bounds. With no options the spool is UNBOUNDED (prior behavior); supply
   *   `maxEvents` to cap retention with oldest-event eviction (see {@link DemandSpoolOptions}).
   */
  constructor(options: DemandSpoolOptions = {}) {
    const cap = options.maxEvents;
    this.maxEvents =
      typeof cap === "number" && Number.isFinite(cap) && cap > 0 ? Math.trunc(cap) : undefined;
  }

  /** Append one event (synchronous, fire-and-forget). Never throws (Principle 4, NFR-006). */
  append(event: DemandEvent): void {
    this.events.push(event);
    // Bounded mode: evict the oldest events so the buffer never exceeds its cap.
    if (this.maxEvents !== undefined && this.events.length > this.maxEvents) {
      const overflow = this.events.length - this.maxEvents;
      this.events.splice(0, overflow);
      this.droppedCount += overflow;
    }
  }

  /** Drain all buffered events (the offline rollup reads + clears the spool). */
  drain(): DemandEvent[] {
    return this.events.splice(0, this.events.length);
  }

  /**
   * Drain at most `limit` of the OLDEST buffered events, leaving the rest spooled. Useful for an
   * offline rollup that wants to process the spool in bounded batches. A non-positive, non-finite,
   * or omitted `limit` drains everything (identical to {@link drain}).
   *
   * @param limit the maximum number of events to remove this call
   */
  drainUpTo(limit?: number): DemandEvent[] {
    if (limit === undefined || !Number.isFinite(limit) || limit <= 0) return this.drain();
    return this.events.splice(0, Math.min(Math.trunc(limit), this.events.length));
  }

  /** Peek without draining — for tests / telemetry. */
  peek(): readonly DemandEvent[] {
    return this.events;
  }

  /** How many events are spooled (for the request-path-cost assertion). */
  size(): number {
    return this.events.length;
  }

  /** True when the spool holds no events — a clearer alias for `size() === 0`. */
  isEmpty(): boolean {
    return this.events.length === 0;
  }

  /**
   * The configured retention cap, or `undefined` when unbounded — for telemetry/tests so a caller
   * can introspect whether eviction can occur.
   */
  capacity(): number | undefined {
    return this.maxEvents;
  }

  /**
   * How many events have been dropped by oldest-event eviction since construction (always 0 for an
   * unbounded spool). Surfaced so an operator can detect that demand is being shed under load.
   */
  dropped(): number {
    return this.droppedCount;
  }

  /** Discard all buffered events WITHOUT returning them (resets the buffer; keeps the drop count). */
  clear(): void {
    this.events.length = 0;
  }
}
