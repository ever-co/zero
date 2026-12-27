/**
 * @ever-zero/plugin-logs — the `ObservabilityPoint` SINK (050 FR-006/FR-008/FR-016; NFR-004/NFR-005).
 *
 * The `{ name, emit }` `ObservabilityContribution` this plugin registers on `ObservabilityPoint`
 * (`ever.observability`). The runtime ALREADY fires structured step events through this seam
 * (`makeEmit`/`emitStep` in @ever-zero/runtime materialize); the sink:
 *
 *   1. NARROWS the open `Event` to a typed `LogEvent` via `isLogEvent` (`kind: 'log'` + valid
 *      level/source/at) — a non-log `Event` (a raw materialize step, a host bag) is IGNORED,
 *      never mis-persisted (FR-006).
 *   2. NORMALISES the recognised event to a canonical `LogEntry` (`logEntryFromEvent`, FR-008).
 *   3. PERSISTS via the store's `append`, which MASKS token-shaped values first (FR-016 shipped
 *      default — best-effort mask; secrets are by-name only, Principle 9/NFR-004).
 *
 * The `observe` phase is PARALLEL + NON-GATING: `emit` never throws (any failure is contained),
 * so a broken sink can never fail a render/materialization (NFR-005 — absence/failure never
 * breaks render; mirrors `makeEmit`'s containment).
 */

import { isLogEvent, logEntryFromEvent } from '@ever-zero/core';
import type { ObservabilityContribution } from '@ever-zero/plugin';
import type { LocalJsonlLogStore } from './store/local-store.js';

/** The sink's contribution name (attribution on the observability point). */
export const LOGS_SINK_NAME = '@ever-zero/plugin-logs';

/** Build the observability contribution that feeds the log store from runtime step events. */
export function createLogsSink(store: LocalJsonlLogStore): ObservabilityContribution {
  return {
    name: LOGS_SINK_NAME,
    emit(event: Record<string, unknown>): void {
      try {
        if (!isLogEvent(event)) return; // a non-log Event is ignored, not mis-persisted (FR-006)
        store.append(logEntryFromEvent(event)); // append validates + masks (FR-008/FR-016)
      } catch {
        /* the observe phase is non-gating — a sink failure never breaks the producer (NFR-005). */
      }
    },
  };
}
