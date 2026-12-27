/**
 * 050 FR-028 — `LogEntry.degradation`: how a request was served below its normal path. Proves the
 * field is additive (a clean entry carries none), the normaliser is total and bounded, the header
 * reader classifies both the `x-ever-degraded` list and the older single-purpose signals, the lift
 * adapters + `isLogEntry` + the `degraded` query filter carry it, the sink's mask covers `detail`,
 * and a JSON record with the field round-trips (the shape Ever One's logs column reads).
 */

import { describe, expect, it } from 'vitest';
import {
  DEGRADED_HEADER,
  LOG_DEGRADATION_KINDS,
  filterLogEntries,
  isLogEntry,
  logDegradationFromHeaders,
  logEntryFromEvent,
  logEntryFromRenderTrace,
  maskLogEntry,
  MASKED_LOG_VALUE,
  MAX_DEGRADATION_DETAIL,
  normalizeLogDegradation,
  withNormalizedDegradation,
} from '../src/log-entry.js';
import { logEntriesFromTrace } from '../src/store/queryable-exporter.js';
import { LocalJsonlLogStore } from '../src/store/local-store.js';
import { decodeLogFrame, encodeLogFrame } from '../src/relay/log-frame.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LogEntry, RenderTraceLike } from '../src/log-entry.js';

const trace: RenderTraceLike = {
  requestId: 'req_7',
  route: '/jobs',
  tier: 'template-fill',
  cacheHit: false,
  provenance: { model: 'm', version: 'v1', seed: 1 },
  timestamp: '2026-10-22T10:00:00.000Z',
};

describe('normalizeLogDegradation (total, bounded)', () => {
  it('accepts objects and bare kinds, lower-cases + de-duplicates, drops malformed items', () => {
    expect(
      normalizeLogDegradation([
        { kind: 'safe-template', detail: 'schema invalid' },
        'skeleton',
        'Safe-Template',
        { kind: 'Not A Kind' },
        { nope: true },
        42,
        null,
      ]),
    ).toEqual([{ kind: 'safe-template', detail: 'schema invalid' }, { kind: 'skeleton' }]);
  });

  it('keeps an unknown well-formed kind verbatim (open for additive growth)', () => {
    expect(normalizeLogDegradation(['partner-api-down'])).toEqual([{ kind: 'partner-api-down' }]);
  });

  it('returns undefined for nothing usable, and leaves a detail untruncated (the sink masks, then truncates)', () => {
    expect(normalizeLogDegradation([])).toBeUndefined();
    expect(normalizeLogDegradation('safe-template')).toBeUndefined();
    const [d] = normalizeLogDegradation([{ kind: 'skeleton', detail: 'x'.repeat(500) }])!;
    expect(d!.detail).toHaveLength(500);
  });

  it('names every runtime-signalled kind', () => {
    expect([...LOG_DEGRADATION_KINDS]).toEqual([
      'safe-template',
      'claims-stripped',
      'heal-fallback',
      'skeleton',
      'offline-agent',
    ]);
  });
});

describe('logDegradationFromHeaders', () => {
  it('reads the x-ever-degraded list from a fetch Headers', () => {
    const h = new Headers({ [DEGRADED_HEADER]: 'safe-template, claims-stripped' });
    expect(logDegradationFromHeaders(h)).toEqual([{ kind: 'safe-template' }, { kind: 'claims-stripped' }]);
  });

  it('classifies the older heal / build-state signals from a plain record (case-insensitively)', () => {
    expect(logDegradationFromHeaders({ 'x-ever-heal': 'Fallback', 'x-ever-build-state': 'building' })).toEqual([
      { kind: 'heal-fallback' },
      { kind: 'skeleton' },
    ]);
    expect(logDegradationFromHeaders({ 'x-ever-heal': 'healed' })).toBeUndefined();
  });

  it('does not double-count a kind present in both the list and its older header', () => {
    const h = new Headers({ [DEGRADED_HEADER]: 'heal-fallback', 'x-ever-heal': 'fallback' });
    expect(logDegradationFromHeaders(h)).toEqual([{ kind: 'heal-fallback' }]);
  });
});

describe('LogEntry carries degradation additively', () => {
  it('a clean lift carries no degradation field at all', () => {
    expect('degradation' in logEntryFromRenderTrace(trace)).toBe(false);
  });

  it('the render-trace lift stamps a normalised degradation', () => {
    const entry = logEntryFromRenderTrace(trace, { degradation: [{ kind: 'safe-template' }] });
    expect(entry.degradation).toEqual([{ kind: 'safe-template' }]);
    expect(isLogEntry(entry)).toBe(true);
  });

  it('the event lift carries degradation through the sink normaliser', () => {
    const entry = logEntryFromEvent({
      kind: 'log',
      level: 'warn',
      source: 'request',
      at: '2026-10-22T10:00:00.000Z',
      degradation: [{ kind: 'heal-fallback', detail: 'budget' }],
    });
    expect(entry.degradation).toEqual([{ kind: 'heal-fallback', detail: 'budget' }]);
  });

  it('a bad optional degradation never drops the record — it is normalised away', () => {
    const base = logEntryFromRenderTrace(trace);
    for (const bad of [[], null, 'skeleton', [{ kind: 7 }], [{ kind: 'skeleton', detail: null }]]) {
      const rec = { ...base, degradation: bad } as unknown as LogEntry;
      expect(isLogEntry(rec), JSON.stringify(bad)).toBe(true);
    }
    expect('degradation' in withNormalizedDegradation({ ...base, degradation: null } as unknown as LogEntry)).toBe(false);
    expect(withNormalizedDegradation({ ...base, degradation: [{ kind: 'skeleton', detail: null }] } as unknown as LogEntry).degradation).toEqual([
      { kind: 'skeleton' },
    ]);
    expect(withNormalizedDegradation({ ...base, degradation: ['Heal-Fallback'] } as unknown as LogEntry).degradation).toEqual([
      { kind: 'heal-fallback' },
    ]);
    const clean = logEntryFromRenderTrace(trace, { degradation: [{ kind: 'skeleton' }] });
    expect(withNormalizedDegradation(clean)).toBe(clean); // unchanged ⇒ the same object
  });

  it('the local store and the relay frame keep a record whose degradation was malformed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ever-logs-deg-'));
    try {
      const store = new LocalJsonlLogStore({ dir });
      const rec = { ...logEntryFromRenderTrace(trace), degradation: null } as unknown as LogEntry;
      expect(store.append(rec)).toBe(true);
      expect('degradation' in (await store.query({}))[0]!).toBe(false);
      const frame = encodeLogFrame({ ...logEntryFromRenderTrace(trace), degradation: [] } as unknown as LogEntry);
      const decoded = decodeLogFrame(frame.data);
      expect(decoded).not.toBeNull();
      expect('degradation' in decoded!).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a CUSTOM store mask (one that predates `degradation`) still never stores a token or an unbounded detail', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ever-logs-deg-'));
    try {
      const store = new LocalJsonlLogStore({ dir, mask: (e) => e }); // an identity mask
      const token = 'ghp_' + 'b'.repeat(30);
      const detail = 'y'.repeat(480) + ' ' + token;
      expect(store.append(logEntryFromRenderTrace(trace, { degradation: [{ kind: 'safe-template', detail }] }))).toBe(true);
      const stored = (await store.query({}))[0]!.degradation![0]!.detail!;
      expect(stored.length).toBeLessThanOrEqual(MAX_DEGRADATION_DETAIL);
      expect(stored).not.toContain('ghp_');
      // a short detail with a token is masked too
      expect(store.append(logEntryFromRenderTrace(trace, { degradation: [{ kind: 'skeleton', detail: `t ${token}` }] }))).toBe(true);
      expect((await store.query({}))[1]!.degradation![0]!.detail).not.toContain('ghp_');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a JSON record with degradation round-trips (the shape a platform logs column reads)', () => {
    const entry = logEntryFromRenderTrace(trace, {
      deploymentId: 'dpl_1',
      degradation: [{ kind: 'skeleton' }, { kind: 'offline-agent' }],
    });
    const parsed: unknown = JSON.parse(JSON.stringify(entry));
    expect(isLogEntry(parsed)).toBe(true);
    expect((parsed as LogEntry).degradation?.map((d) => d.kind)).toEqual(['skeleton', 'offline-agent']);
  });
});

describe('the degraded query filter', () => {
  const clean = logEntryFromRenderTrace({ ...trace, timestamp: '2026-10-22T10:00:00.000Z' });
  const degraded = logEntryFromRenderTrace(
    { ...trace, requestId: 'req_8', timestamp: '2026-10-22T10:01:00.000Z' },
    { degradation: [{ kind: 'skeleton' }] },
  );

  it('degraded:true keeps only degraded entries, degraded:false only clean ones, absent keeps both', () => {
    expect(filterLogEntries([clean, degraded], { degraded: true }).map((e) => e.requestId)).toEqual(['req_8']);
    expect(filterLogEntries([clean, degraded], { degraded: false }).map((e) => e.requestId)).toEqual(['req_7']);
    expect(filterLogEntries([clean, degraded], {})).toHaveLength(2);
  });
});

describe('the structural-trace lift reads `ever.degraded`', () => {
  it('stamps degradation on every span entry, and nothing on a clean trace', () => {
    const span = (attributes: Record<string, string | number>) => ({ name: 'agent.generate', durationMs: 1, attributes });
    const degraded = logEntriesFromTrace({ traceId: 't1', spans: [span({ 'ever.route': '/jobs', 'ever.degraded': 'offline-agent,heal-fallback' })] });
    expect(degraded[0]!.degradation).toEqual([{ kind: 'offline-agent' }, { kind: 'heal-fallback' }]);
    const clean = logEntriesFromTrace({ traceId: 't2', spans: [span({ 'ever.route': '/jobs' })] });
    expect('degradation' in clean[0]!).toBe(false);
  });
});

describe('the sink mask covers a degradation detail (Principle 9)', () => {
  it('masks a token-shaped detail and leaves a clean one untouched', () => {
    const entry = logEntryFromRenderTrace(trace, {
      degradation: [
        { kind: 'safe-template', detail: 'upstream said ghp_abcdefghijklmnop1234' },
        { kind: 'skeleton', detail: 'still building' },
      ],
    });
    const masked = maskLogEntry(entry);
    expect(masked.degradation).toEqual([
      { kind: 'safe-template', detail: `upstream said ${MASKED_LOG_VALUE}` },
      { kind: 'skeleton', detail: 'still building' },
    ]);
    // A long detail is masked FIRST, then truncated — a token straddling the cut is never partly kept.
    const token = 'ghp_' + 'a'.repeat(30);
    const straddle = logEntryFromRenderTrace(trace, {
      degradation: [{ kind: 'safe-template', detail: 'x'.repeat(MAX_DEGRADATION_DETAIL - 10) + ' ' + token }],
    });
    const cut = maskLogEntry(straddle).degradation![0]!.detail!;
    expect(cut.length).toBeLessThanOrEqual(MAX_DEGRADATION_DETAIL);
    expect(cut).not.toContain('ghp_');
    // A clean entry is returned as the same object (no gratuitous copy).
    const plain = logEntryFromRenderTrace(trace, { degradation: [{ kind: 'skeleton' }] });
    expect(maskLogEntry(plain)).toBe(plain);
  });
});
