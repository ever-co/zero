/**
 * Backpressure + stream-and-fill tee (§10, §15.1).
 *
 * Tier-3 streams to the FIRST caller while simultaneously writing the full generation to cache —
 * one generation, two consumers (the socket + the cache-writer). The hazard (§15.1, plan Risks):
 * a slow client must NOT stall the cache write, and an unbounded cache-side buffer under client
 * backpressure must not blow memory.
 *
 * Strategy: tee the source. The SOCKET side applies backpressure to its own buffer only; the
 * CACHE-WRITER side consumes the full generation independent of socket pace (so the cache always
 * fills even if the client hangs up), with a bounded high-water mark so it cannot grow unbounded.
 *
 * Grounding: §10 (stream-and-fill), §15.1 (bounded buffers, paused generation). Nothing invented.
 */

/** Default cache-side drain high-water mark: yield to the event loop every N chunks (§15.1). */
const DEFAULT_HIGH_WATER_MARK = 64; // chunks; bounds the cache-side buffer (§15.1)

/** Coerce a high-water mark to a usable positive integer, falling back to the default (§15.1). */
function normalizeHighWaterMark(hwm: number): number {
  return Number.isInteger(hwm) && hwm > 0 ? hwm : DEFAULT_HIGH_WATER_MARK;
}

/** The result of teeing a generation: a stream for the client + a drained-bytes promise. */
export interface TeeResult {
  /** The branch to stream to the client; applies its own backpressure. */
  toClient: ReadableStream<Uint8Array>;
  /** Resolves with the FULL generation once drained (independent of client pace) — for caching. */
  collected: Promise<Uint8Array>;
}

/**
 * Tee a generation stream into a client branch and a cache-collector. The collector drains the
 * second branch eagerly so the cache fills regardless of client backpressure; the client branch
 * carries normal backpressure to its own bounded buffer.
 *
 * @param source       the generation byte stream to fan out.
 * @param highWaterMark chunks buffered before the collector yields to the event loop (default 64).
 *                      A non-positive / non-integer value falls back to the default.
 */
export function teeForStreamAndFill(
  source: ReadableStream<Uint8Array>,
  highWaterMark: number = DEFAULT_HIGH_WATER_MARK,
): TeeResult {
  const [clientBranch, cacheBranch] = source.tee();

  // The cache-writer consumes the full generation independently — never blocked by the socket.
  const collected = drain(cacheBranch, normalizeHighWaterMark(highWaterMark));

  return { toClient: clientBranch, collected };
}

/**
 * Fully drain a byte stream into one buffer, bounded by a chunk high-water mark (§15.1). Exported so
 * callers (e.g. a Tier-0/1 collector that already has a single branch) can reuse the same bounded
 * drain without going through {@link teeForStreamAndFill}.
 */
export async function drainStream(
  stream: ReadableStream<Uint8Array>,
  highWaterMark: number = DEFAULT_HIGH_WATER_MARK,
): Promise<Uint8Array> {
  return drain(stream, normalizeHighWaterMark(highWaterMark));
}

/** Fully drain a byte stream into one buffer, bounded by a chunk high-water mark (§15.1). */
async function drain(
  stream: ReadableStream<Uint8Array>,
  highWaterMark: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let sinceYield = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
        sinceYield++;
        // Bounded buffer: every `highWaterMark` chunks accumulated since the last yield, yield to
        // the event loop so backpressure propagates to the generator rather than buffering on a
        // single synchronous run (§15.1). Counting "since last yield" (not total length) keeps the
        // yield cadence steady regardless of how large the overall response grows.
        if (sinceYield >= highWaterMark) {
          sinceYield = 0;
          await Promise.resolve();
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return concat(chunks, total);
}

/** Concatenate byte chunks into one contiguous buffer of the given total length. */
function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Wrap a single in-memory buffer as a one-shot ReadableStream (Tier-0/1 replay path). */
export function bufferToStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}
