/**
 * @ever-zero/plugin-self-building — rollup: spooled demand events → the versioned .ever/demand/ ledger.
 *
 * The OFFLINE side of the harvest (§8.1; FR-003). The runtime's serve-time path APPENDS raw
 * `DemandEvent`s to a spool (cheap, fire-and-forget); on a schedule this rollup DRAINS the spool,
 * PII-scrubs every intent/exemplar (FR-016), folds repeats of the same (intent, signal) into one
 * counted, recency-tracked ledger entry, MERGES with the prior committed ledger (so counts
 * accumulate across rollups), and writes the new versioned ledger back to `.ever/` (NFR-006).
 *
 * Only UNMET-demand events feed the ledger; `resolved-hit` events belong to the traffic rollup
 * (§8.1 traffic side, a separate artifact) and are dropped here.
 *
 * Hardening: the spool may be a file/untrusted source, so each event is structurally VALIDATED
 * (via the runtime's shared {@link isDemandEvent} guard) before it is folded — a malformed record is
 * skipped, never crashes the offline pass (NFR-006). The validation is opt-OUT (defaults on) so a
 * trusted in-process spool can disable it for speed.
 */

import { isDemandEvent } from '@ever-zero/runtime';
import type {
  DemandEvent,
  DemandLedger,
  DemandLedgerEntry,
  PiiScrubber,
  UnmetSignal,
} from '../contracts.js';
import { defaultPiiScrubber } from './scrub.js';

/** A spool the rollup can drain — the runtime's `DemandSpool` satisfies this (`drain()`). */
export interface DrainableSpool {
  /** Read AND clear all buffered events (the offline rollup consumes them once). */
  drain(): DemandEvent[];
}

/** How many scrubbed exemplars to retain per ledger entry by default (a few, for the operator — §8.1). */
export const DEFAULT_MAX_EXEMPLARS = 5;

/** A stable composite key for an entry: many near-identical misses fold into ONE (intent+signal). */
function entryKey(intent: string, signal: UnmetSignal): string {
  return `${signal} ${intent}`;
}

/** Is this an unmet-demand event (the ledger's input), as opposed to a traffic `resolved-hit`? */
function isUnmet(event: DemandEvent): event is DemandEvent & { kind: UnmetSignal } {
  return event.kind !== 'resolved-hit';
}

export interface RollupOptions {
  /** The PII scrubber applied before commit (FR-016). Defaults to the deterministic redactor. */
  scrubber?: PiiScrubber;
  /** The prior committed ledger to accumulate onto (counts persist across rollups). */
  previous?: DemandLedger;
  /** The version stamp for the new ledger (defaults to the rollup wall-clock, ISO-8601). */
  version?: string;
  /** Clock seam for deterministic tests. */
  now?: () => Date;
  /**
   * How many scrubbed exemplars to retain per entry. Default {@link DEFAULT_MAX_EXEMPLARS} (5).
   * OPTIONAL with the prior hard-coded default so existing callers are unaffected.
   */
  maxExemplars?: number;
  /**
   * Whether to structurally validate each drained event before folding it (a malformed record is
   * skipped). Default `true` — safe for an untrusted/file spool. Set `false` to trust an in-process
   * spool and skip the per-event guard. Either way a fully-redacted intent is still dropped.
   */
  validateEvents?: boolean;
}

/**
 * Fold a batch of raw demand events (optionally onto a prior ledger) into a new versioned ledger.
 * Pure over its inputs; the spool drain + the `.ever/` write are the caller's concern (see rollup).
 *
 * @param events  the drained demand events to fold (untrusted records are validated when enabled)
 * @param options scrubber, prior ledger, version/clock, exemplar cap, validation toggle
 */
export function foldEvents(
  events: readonly DemandEvent[],
  options: RollupOptions = {},
): DemandLedger {
  const scrubber = options.scrubber ?? defaultPiiScrubber;
  const now = options.now ?? (() => new Date());
  const maxExemplars = clampExemplarCap(options.maxExemplars);
  const validate = options.validateEvents ?? true;
  const byKey = new Map<string, DemandLedgerEntry>();

  // Seed the accumulator with the prior committed ledger so counts persist across rollups.
  for (const prior of options.previous?.entries ?? []) {
    byKey.set(entryKey(prior.intent, prior.signal), {
      ...prior,
      exemplars: [...prior.exemplars].slice(0, maxExemplars),
    });
  }

  for (const event of events ?? []) {
    // A file/untrusted spool can hold a malformed record — skip it rather than crash (NFR-006).
    if (validate && !isDemandEvent(event)) continue;
    if (!isUnmet(event)) continue; // resolved-hit → traffic rollup, not the demand ledger.
    const intent = scrubber.scrub(event.intent);
    if (!intent) continue; // a fully-redacted intent carries no demand shape; drop it.
    const signal = event.kind;
    const key = entryKey(intent, signal);
    const existing = byKey.get(key);
    const seenAt = event.at;
    if (existing) {
      existing.count += 1;
      if (seenAt > existing.lastSeen) existing.lastSeen = seenAt;
      addExemplar(existing.exemplars, intent, scrubber, maxExemplars);
    } else {
      byKey.set(key, {
        intent,
        signal,
        count: 1,
        lastSeen: seenAt,
        exemplars: dedupeExemplars([scrubber.scrub(intent)], maxExemplars),
      });
    }
  }

  const entries = [...byKey.values()].sort(
    (a, b) => b.count - a.count || (a.lastSeen < b.lastSeen ? 1 : -1),
  );
  return {
    version: options.version ?? now().toISOString(),
    entries,
  };
}

/** Clamp the exemplar cap to a sane non-negative integer, defaulting to {@link DEFAULT_MAX_EXEMPLARS}. */
function clampExemplarCap(cap: number | undefined): number {
  if (cap === undefined || !Number.isFinite(cap)) return DEFAULT_MAX_EXEMPLARS;
  return Math.max(0, Math.floor(cap));
}

/** Add a scrubbed exemplar if there's room and it's new (a few exemplars per entry, §8.1). */
function addExemplar(
  exemplars: string[],
  raw: string,
  scrubber: PiiScrubber,
  maxExemplars: number,
): void {
  if (exemplars.length >= maxExemplars) return;
  const ex = scrubber.scrub(raw);
  if (ex && !exemplars.includes(ex)) exemplars.push(ex);
}

function dedupeExemplars(values: string[], maxExemplars: number): string[] {
  return [...new Set(values.filter((v) => v.length > 0))].slice(0, maxExemplars);
}

/**
 * The OFFLINE rollup step: drain the runtime spool, fold onto the prior committed ledger, and
 * return the new versioned ledger (the caller commits it to `.ever/demand/`). Never reaches a
 * production DB (NFR-006); reads only the spool + the prior committed ledger.
 */
export function rollupFromSpool(
  spool: DrainableSpool,
  options: RollupOptions = {},
): DemandLedger {
  return foldEvents(spool.drain(), options);
}
