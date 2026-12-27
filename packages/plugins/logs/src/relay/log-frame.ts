/**
 * @ever-zero/plugin-logs — the `log` relay frame + codec (050 FR-019/FR-023; design §67).
 *
 * The live-tail TRANSPORT leg: a `LogEntry` rides the SAME token-gated attach/publish relay legs
 * the console already uses, as a new frame KIND `'log'` APPENDED to the relay frame union — the
 * existing kinds (`stdout`/`stdin`/`resize`/`exit`/`error`) are UNCHANGED (NFR-010; the relay
 * server itself is owned by the console feature/platform — this module ships only the appended
 * kind + its codec, self-contained).
 *
 * Codec (the documented swap point): `LogEntry` → JSON → base64 in `data` (matching the console's
 * byte codec so the same transport pumps both). `decode` returns `null` — NEVER throws — for a
 * malformed/garbled payload, and a consumer DROPS an unknown frame kind (forward-compatible union;
 * Principle 5 — never act on injected/garbled data). Direction: server→browser ONLY (the tail is
 * read-only; a browser never publishes a log frame upstream).
 */

import { isLogEntry, withNormalizedDegradation } from '@ever-zero/core';
import type { LogEntry } from '@ever-zero/core';

/** The appended relay frame kind (FR-019). */
export const LOG_FRAME_KIND = 'log' as const;

/** The directionality of a `log` frame: the tail is read-only (mirror of `FRAME_DIRECTION`). */
export const LOG_FRAME_DIRECTION = 'server->browser' as const;

/** The `log` relay frame — a `LogEntry` JSON (base64) in `data`. */
export interface LogFrame {
  readonly kind: typeof LOG_FRAME_KIND;
  readonly data: string;
}

/** Encode one entry into a `log` frame payload (JSON → base64 — the console byte codec's shape). */
export function encodeLogFrame(entry: LogEntry): LogFrame {
  return {
    kind: LOG_FRAME_KIND,
    data: Buffer.from(JSON.stringify(entry), 'utf8').toString('base64'),
  };
}

/**
 * Decode a `log` frame's payload back to a validated `LogEntry`. Returns `null` — NEVER throws —
 * for malformed base64/JSON or a payload that fails `isLogEntry` (the frame is DROPPED, FR-019).
 */
export function decodeLogFrame(data: string): LogEntry | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
    return isLogEntry(parsed) ? withNormalizedDegradation(parsed) : null;
  } catch {
    return null;
  }
}

/**
 * The CONSUMER's total read of an arbitrary relay frame: yields the entry for a well-formed `log`
 * frame and `null` for ANY other/unknown/malformed frame — a consumer that does not understand a
 * kind drops it, never throws (FR-019 forward-compatibility invariant I4).
 */
export function readLogFrame(frame: unknown): LogEntry | null {
  if (frame === null || typeof frame !== 'object') return null;
  const f = frame as { kind?: unknown; data?: unknown };
  if (f.kind !== LOG_FRAME_KIND || typeof f.data !== 'string') return null;
  return decodeLogFrame(f.data);
}
