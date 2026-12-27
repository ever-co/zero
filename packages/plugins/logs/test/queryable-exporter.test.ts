/**
 * 050 FR-014/FR-024/FR-026 (invariant I3): the local JSONL store is a `QueryableSpanExporter` —
 * `export(trace)` flattens a structural trace to entries; `query` answers newest-first filtered
 * over the persisted index (write → query ROUNDTRIP, including across a fresh instance over the
 * same file); an `InMemorySpanExporter`-shaped object stays assignable to `SpanExporter`
 * (additive); token selection resolves `otel:log-store`, DEFAULTS-ON with no token, and honours
 * the explicit `none` opt-out + any other explicit token (FR-026 precedence).
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LocalJsonlLogStore, LOGS_JSONL_FILE } from '../src/store/local-store.js';
import { logEntriesFromTrace } from '../src/store/queryable-exporter.js';
import type { QueryableSpanExporter, SpanExporter } from '../src/store/queryable-exporter.js';
import { selectLogsStore, LOG_STORE_EXPORTER_TOKEN } from '../src/store/select.js';
import { at, fixtureEntries } from './fixtures.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ever-logs-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A structural GenerationTrace-shaped value (read structurally — no @ever-zero/e2e import). */
const structuralTrace = {
  traceId: 'trace_1',
  spans: [
    {
      name: 'agent.generate',
      durationMs: 12,
      provenance: {
        intent: { name: 'render-page' },
        groundingSnapshot: 'sha:abc',
        dataVersion: 'v5',
        modelVersion: 'offline-dev',
        kitVersion: 'kit-1',
        seed: '42',
        tier: 1,
        cache: 'hit-exact',
      },
      attributes: { 'ever.route': '/jobs', 'ever.tier': 1 },
    },
    { name: 'decode.project', durationMs: 3, provenance: null, attributes: { nested: { drop: true } } },
  ],
};

describe('export(trace) flattens a structural trace (FR-008/FR-014)', () => {
  it('one entry per span; provenance rides as the replay recipe; attrs primitive-only', () => {
    const entries = logEntriesFromTrace(structuralTrace, () => at(9));
    expect(entries).toHaveLength(2);
    const [gen, dec] = entries;
    expect(gen!.requestId).toBe('trace_1');
    expect(gen!.route).toBe('/jobs');
    expect(gen!.tier).toBe('cached'); // numeric tier 1 → 'cached'
    expect(gen!.cacheHit).toBe(true); // 'hit-exact' ≠ 'miss'
    expect(gen!.provenance).toEqual({ model: 'offline-dev', version: 'v5', seed: 42 });
    expect(gen!.level).toBe('info');
    expect(gen!.source).toBe('runtime');
    expect(gen!.message).toBe('agent.generate');
    expect(gen!.replay?.kitVersion).toBe('kit-1');
    // The malformed-provenance span degrades conservatively, never throws.
    expect(dec!.replay).toBeUndefined();
    expect(dec!.tier).toBe('static');
    expect(dec!.attributes).toBeUndefined(); // nested value dropped ⇒ no primitive attrs at all
  });

  it('a malformed trace yields [] (total — the observe path never throws)', () => {
    expect(logEntriesFromTrace(null)).toEqual([]);
    expect(logEntriesFromTrace('garbage')).toEqual([]);
    expect(logEntriesFromTrace({ spans: 'not-an-array' })).toEqual([]);
  });
});

describe('the local store: write → query roundtrip (FR-014/FR-021/FR-024)', () => {
  it('appends, persists JSONL, and answers newest-first filtered', async () => {
    const store = new LocalJsonlLogStore({ dir });
    for (const e of fixtureEntries()) expect(store.append(e)).toBe(true);

    // Newest-first, unfiltered.
    const all = await store.query({});
    expect(all).toHaveLength(6);
    expect(all[0]!.timestamp).toBe(at(5));
    expect(all[5]!.timestamp).toBe(at(0));

    // level is a MINIMUM (warn ⇒ warn + error).
    const warnUp = await store.query({ level: 'warn' });
    expect(warnUp.map((e) => e.level)).toEqual(['error', 'warn']);

    // source + deployment + window compose (AND semantics).
    expect(await store.query({ source: 'console' })).toHaveLength(3);
    expect((await store.query({ deployment: 'dpl_2' }))[0]!.source).toBe('build');
    const windowed = await store.query({ since: at(1), until: at(3) });
    expect(windowed.map((e) => e.timestamp)).toEqual([at(3), at(2), at(1)]);
    expect(await store.query({ limit: 2 })).toHaveLength(2);

    // [] for no matches — a usable empty state, never a throw (FR-013).
    expect(await store.query({ deployment: 'dpl_none' })).toEqual([]);

    // The persisted index survives a fresh instance over the same file (the ROUNDTRIP).
    const reopened = new LocalJsonlLogStore({ dir });
    expect((await reopened.query({})).length).toBe(6);
    expect(readFileSync(join(dir, LOGS_JSONL_FILE), 'utf8').trim().split('\n')).toHaveLength(6);
  });

  it('an inverted since>until window WIDENS (drops both bounds), never throws (FR-025/FR-009)', async () => {
    const store = new LocalJsonlLogStore({ dir });
    for (const e of fixtureEntries()) store.append(e);
    expect((await store.query({ since: at(4), until: at(1) })).length).toBe(6);
    // An unparseable bound is dropped too.
    expect((await store.query({ since: 'not-a-date' })).length).toBe(6);
  });

  it('bounds rows drop-OLDEST (the documented retention default) and drops malformed lines', async () => {
    const store = new LocalJsonlLogStore({ dir, maxRows: 3 });
    for (const e of fixtureEntries()) store.append(e);
    const rows = await store.query({});
    expect(rows).toHaveLength(3);
    expect(rows.map((e) => e.timestamp)).toEqual([at(5), at(4), at(3)]); // the oldest 3 dropped
    // A malformed entry is rejected honestly (validated, not persisted).
    expect(store.append({ nonsense: true } as never)).toBe(false);
  });

  it('the exporter seam feeds the same index (write side = read side, FR-014)', async () => {
    const store = new LocalJsonlLogStore({ dir, now: () => at(9) });
    store.export(structuralTrace);
    const rows = await store.query({ source: 'runtime' });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.requestId).toBe('trace_1');
  });
});

describe('additive SpanExporter widening (I3) + token selection (FR-014/FR-026)', () => {
  it('an export-only exporter stays a valid SpanExporter; the store satisfies both', () => {
    // The e2e InMemorySpanExporter shape (export-only) — assignable UNCHANGED (additive).
    const legacy: SpanExporter = { export(_trace: unknown): void {} };
    expect(typeof legacy.export).toBe('function');
    const store: QueryableSpanExporter = new LocalJsonlLogStore({ dir });
    const asNarrow: SpanExporter = store; // the widened store is still a SpanExporter
    expect(typeof asNarrow.export).toBe('function');
    expect(typeof store.query).toBe('function');
  });

  it("selectLogsStore('otel:log-store') resolves the local store (FR-014)", () => {
    const store = selectLogsStore(LOG_STORE_EXPORTER_TOKEN, { dir });
    expect(store).toBeInstanceOf(LocalJsonlLogStore);
  });

  it('DEFAULT-ON: no token ⇒ the local store, NOT none (FR-026)', () => {
    expect(selectLogsStore(undefined, { dir })).toBeInstanceOf(LocalJsonlLogStore);
  });

  it("explicit 'none' opts out; any other explicit token wins over the default (FR-026)", () => {
    expect(selectLogsStore('none', { dir })).toBeUndefined();
    expect(selectLogsStore('off', { dir })).toBeUndefined();
    // An explicit host exporter token leaves the queryable store un-selected (the host resolves it).
    expect(selectLogsStore('otel:in-memory', { dir })).toBeUndefined();
    expect(selectLogsStore('otel:otlp', { dir })).toBeUndefined();
  });

  it('an injected store instance always wins (exactly one store — the Edge Case rule)', () => {
    const injected = new LocalJsonlLogStore({ dir });
    expect(selectLogsStore('none', { dir, store: injected })).toBe(injected);
    expect(selectLogsStore(undefined, { dir, store: injected })).toBe(injected);
  });
});
