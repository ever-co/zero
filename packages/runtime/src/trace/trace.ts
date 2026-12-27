/**
 * The replayable generation trace (§15.2; FR-024, NFR-002).
 *
 * A trace is written for EVERY response (hit or miss) so that (intent, dataVersion, seed) replays
 * the projected output EXACTLY (NFR-002, Constitution P3). It captures the full input set: intent,
 * grounding snapshot, the three versions (data/model/kit), the seed, the tier, the cache-hit layer,
 * and the audience.
 *
 * Grounding: §15.2, FR-024, NFR-002, Constitution P3. Nothing invented.
 */

import type {
  Audience,
  CacheHit,
  GenerationTrace,
  GroundingSnapshot,
  Intent,
  RenderTier,
} from "../types.js";

/** The inputs the conductor has by Persist; assembled into the immutable trace. */
export interface TraceInputs {
  intent: Intent;
  groundingSnapshot: GroundingSnapshot;
  modelVersion: string;
  kitVersion: string;
  seed: number;
  tier: RenderTier;
  cacheHit: CacheHit;
  audience: Audience;
  /** Override the timestamp (tests/replay); defaults to now. */
  timestamp?: string;
}

/**
 * Build the generation trace from the conductor's inputs. The `dataVersion` is taken from the
 * grounding snapshot so the trace and the cache key agree by construction (§13.1).
 */
export function buildTrace(inputs: TraceInputs): GenerationTrace {
  return {
    intent: inputs.intent,
    groundingSnapshot: inputs.groundingSnapshot,
    dataVersion: inputs.groundingSnapshot.dataVersion,
    modelVersion: inputs.modelVersion,
    kitVersion: inputs.kitVersion,
    seed: inputs.seed,
    tier: inputs.tier,
    cacheHit: inputs.cacheHit,
    audience: inputs.audience,
    timestamp: inputs.timestamp ?? new Date().toISOString(),
  };
}

/** The default ring-buffer capacity when none is supplied (§15.2). */
export const DEFAULT_TRACE_CAPACITY = 1000;

/**
 * A pluggable trace sink. The default keeps the last N traces in memory (for replay + tests); a
 * deployment swaps in a durable sink. Writing a trace MUST NOT fail the response (§15.2).
 */
export interface TraceSink {
  write(trace: GenerationTrace): void | Promise<void>;
}

/** An in-memory ring-buffer trace sink — the default, swappable for a durable one. */
export class InMemoryTraceSink implements TraceSink {
  private readonly buffer: GenerationTrace[] = [];
  private readonly capacity: number;

  /**
   * @param capacity the ring-buffer size (most-recent-N retained). A non-positive / non-integer
   *   value falls back to {@link DEFAULT_TRACE_CAPACITY} so the sink can never be misconfigured into
   *   dropping every trace or growing unbounded.
   */
  constructor(capacity: number = DEFAULT_TRACE_CAPACITY) {
    this.capacity = Number.isInteger(capacity) && capacity > 0 ? capacity : DEFAULT_TRACE_CAPACITY;
  }

  write(trace: GenerationTrace): void {
    this.buffer.push(trace);
    if (this.buffer.length > this.capacity) this.buffer.shift();
  }

  /** All retained traces (most recent last). */
  all(): readonly GenerationTrace[] {
    return this.buffer;
  }

  /** The most recent trace, if any — convenient for tests/quickstart. */
  last(): GenerationTrace | undefined {
    return this.buffer[this.buffer.length - 1];
  }

  /** Number of traces currently retained (≤ capacity) — for telemetry/tests. */
  size(): number {
    return this.buffer.length;
  }

  /** The configured ring-buffer capacity (post-normalization). */
  maxCapacity(): number {
    return this.capacity;
  }

  /** Retained traces for one audience (most recent last) — a convenience filter for tests/analytics. */
  byAudience(audience: Audience): GenerationTrace[] {
    return this.buffer.filter((t) => t.audience === audience);
  }

  /** Drop all retained traces — for test teardown / a retention rollover. */
  clear(): void {
    this.buffer.length = 0;
  }
}
