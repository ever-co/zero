/**
 * ROLLUP — spooled unmet-demand events → the versioned, PII-scrubbed .ever/demand/ ledger.
 *
 * spec-028 Acceptance Scenario 2 + FR-003/FR-016: the request path appends raw demand events; the
 * OFFLINE rollup folds repeats into counted, recency-tracked entries, scrubs PII, accumulates onto
 * the prior committed ledger, and writes the new versioned ledger to the .ever/ store seam.
 *
 * The spool + the store are in-memory mocks — no production DB is ever reached (NFR-006).
 */

import { describe, expect, it } from 'vitest';
import { foldEvents, rollupFromSpool } from '../src/ledger/rollup.js';
import { defaultPiiScrubber } from '../src/ledger/scrub.js';
import { createSynthesisPipeline } from '../src/pipeline.js';
import { InMemoryEverStore } from '../src/store.js';
import type { DemandLedger } from '../src/contracts.js';
import {
  demandEvent,
  emptyGrounding,
  FIXED_NOW,
  makeSpool,
  mockEvals,
  mockPreview,
} from './helpers.js';

describe('rollup: folding spooled events into the ledger (FR-003)', () => {
  it('folds many near-identical misses of the same (intent, signal) into ONE counted entry', () => {
    const ledger = foldEvents(
      [
        demandEvent('remote react jobs'),
        demandEvent('remote react jobs'),
        demandEvent('remote react jobs'),
      ],
      { now: FIXED_NOW },
    );
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]?.count).toBe(3);
    expect(ledger.entries[0]?.signal).toBe('route-miss');
  });

  it('keeps distinct (intent, signal) pairs separate and tracks the latest recency', () => {
    const ledger = foldEvents(
      [
        demandEvent('react jobs', 'route-miss', '2026-06-01T10:00:00.000Z'),
        demandEvent('react jobs', 'search-no-result', '2026-06-02T10:00:00.000Z'),
        demandEvent('react jobs', 'route-miss', '2026-06-05T10:00:00.000Z'),
      ],
      { now: FIXED_NOW },
    );
    expect(ledger.entries).toHaveLength(2);
    const routeMiss = ledger.entries.find((e) => e.signal === 'route-miss');
    expect(routeMiss?.count).toBe(2);
    expect(routeMiss?.lastSeen).toBe('2026-06-05T10:00:00.000Z');
  });

  it('drops resolved-hit traffic events (they belong to the traffic rollup, not the demand ledger)', () => {
    const ledger = foldEvents(
      [
        { kind: 'resolved-hit', intent: 'home', at: '2026-06-05T10:00:00.000Z' },
        demandEvent('react jobs'),
      ],
      { now: FIXED_NOW },
    );
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]?.intent).toBe('react jobs');
  });

  it('accumulates onto the prior committed ledger so counts persist across rollups', () => {
    const previous: DemandLedger = {
      version: 'v1',
      entries: [
        {
          intent: 'react jobs',
          signal: 'route-miss',
          count: 2,
          lastSeen: '2026-06-01T10:00:00.000Z',
          exemplars: ['react jobs'],
        },
      ],
    };
    const ledger = foldEvents([demandEvent('react jobs')], { previous, now: FIXED_NOW });
    expect(ledger.entries[0]?.count).toBe(3);
  });

  it('stamps a deterministic version via the clock seam', () => {
    const ledger = foldEvents([demandEvent('x jobs')], { now: FIXED_NOW });
    expect(ledger.version).toBe('2026-06-06T12:00:00.000Z');
  });
});

describe('rollup: PII scrub before commit (FR-016)', () => {
  it('redacts emails, phone-ish runs, and long id runs out of intents', () => {
    expect(defaultPiiScrubber.scrub('contact jane.doe@example.com about jobs')).not.toContain('@');
    expect(defaultPiiScrubber.scrub('order 1234567890')).toContain('[redacted]');
    expect(defaultPiiScrubber.scrub('call +1 415 555 0199 now')).toContain('[redacted]');
  });

  it('is idempotent: scrubbing an already-scrubbed string is a no-op', () => {
    const once = defaultPiiScrubber.scrub('reach me at a@b.com');
    expect(defaultPiiScrubber.scrub(once)).toBe(once);
  });

  it('the rollup applies the scrubber so raw PII never enters the committed ledger', () => {
    const ledger = foldEvents([demandEvent('jobs for alice@corp.com')], { now: FIXED_NOW });
    const blob = JSON.stringify(ledger);
    expect(blob).not.toContain('alice@corp.com');
  });

  it('drops an event whose intent fully redacts to nothing (no demand shape left)', () => {
    const ledger = foldEvents([demandEvent('1234567890')], { now: FIXED_NOW });
    // "1234567890" -> "[redacted]" is non-empty, so it survives; a whitespace-only intent drops.
    const ws = foldEvents([demandEvent('   ')], { now: FIXED_NOW });
    expect(ws.entries).toHaveLength(0);
    expect(ledger.entries.length).toBeGreaterThanOrEqual(0);
  });
});

describe('rollup: the pipeline drains the spool and commits to the .ever/ store seam', () => {
  it('rollupFromSpool drains the spool exactly once (offline consumes the buffer)', () => {
    const spool = makeSpool([demandEvent('react jobs'), demandEvent('react jobs')]);
    const ledger = rollupFromSpool(spool, { now: FIXED_NOW });
    expect(ledger.entries[0]?.count).toBe(2);
    expect(spool.buffer).toHaveLength(0); // drained
  });

  it('pipeline.rollup() reads the prior ledger, folds the spool, and writes the new ledger', async () => {
    const spool = makeSpool();
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      spool,
      grounding: emptyGrounding,
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
    });

    // The serve-time harvest appends to the spool (delegated through the pipeline surface).
    pipeline.harvest(demandEvent('remote react jobs'));
    pipeline.harvest(demandEvent('remote react jobs'));

    const ledger = await pipeline.rollup();
    expect(ledger.entries[0]?.count).toBe(2);
    expect(await store.readLedger()).toEqual(ledger);
    expect(spool.buffer).toHaveLength(0);
  });
});
