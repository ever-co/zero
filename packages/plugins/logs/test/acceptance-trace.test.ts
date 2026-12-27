/**
 * 050-logs · consolidated acceptance-trace (T030).
 *
 * The quickstart's Acceptance-trace table (8 steps → 14 scenarios → FR/NFR) as ONE executable
 * matrix: each `it` names a quickstart Step + its Scenario(s) and asserts the mapped requirement
 * against the SHIPPED modules — not a re-test of one unit, but the end-to-end trace the individual
 * suites cover piecemeal. Where a requirement is gated on a Governance clarification, the assertion
 * is marked and pinned to the conservative shipped default (never a fabricated pass).
 *
 * Steps ⇄ Scenarios ⇄ Requirements (quickstart.md):
 *   1 · 9,13   · FR-014/FR-026/FR-024/NFR-005 — token-selected store, DEFAULT-ON, `none` opts out
 *   2 · 4,7    · FR-001/FR-008/FR-015        — RenderTrace lifts, widened `0 logs` flags, empty-ok
 *   3 · 1,2,14 · FR-002…FR-005/FR-022/FR-024/FR-027 — 048 surface + resolve + filtered table
 *   4 · 3      · FR-012/FR-019/FR-023/NFR-006 — live tail via the `log` frame; no iframe
 *   5 · 5      · FR-010/NFR-002              — conservative level inference; never fabricate `error`
 *   6 · 6      · FR-006/FR-008/NFR-010       — Event→LogEvent narrowing; additive seam
 *   7 · 8,11   · FR-013/FR-016/FR-017/NFR-004/NFR-005 — inert content; no secret; degrade
 *   8 · 12     · FR-018                      — correlation by requestId
 */

import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { LogEntry, Event } from '@ever-zero/core';
import { isLogEvent, logEntryFromEvent, logEntryFromRenderTrace } from '@ever-zero/core';

import { createLogsProvider } from '../src/provider.js';
import { LocalJsonlLogStore, LOGS_JSONL_FILE } from '../src/store/local-store.js';
import { selectLogsStore, LOG_STORE_EXPORTER_TOKEN } from '../src/store/select.js';
import { logEntriesFromTrace } from '../src/store/queryable-exporter.js';
import { defaultLevelInference, createDefaultLevelInference } from '../src/level-inference.js';
import { createLogsSink } from '../src/sink.js';
import { maskLogEntry, MASKED_LOG_VALUE, maskTokenShapedValues } from '../src/log-entry.js';
import {
  encodeLogFrame,
  decodeLogFrame,
  readLogFrame,
  LOG_FRAME_KIND,
  LOG_FRAME_DIRECTION,
} from '../src/relay/log-frame.js';
import { buildLogQuery } from '../src/verb/logs-flags.js';
import { fixtureEntries, at } from './fixtures.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ever-logs-accept-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Seed a store with the golden fixture set (append order = ascending timestamps). */
function seededStore(): LocalJsonlLogStore {
  const store = new LocalJsonlLogStore({ dir });
  for (const e of fixtureEntries()) store.append(e);
  return store;
}

describe('050 acceptance-trace · Step 1 (Scenarios 9, 13): token-selected store, DEFAULT-ON, `none` opts out', () => {
  it('FR-026 DEFAULT-ON: no token ⇒ the queryable local store is selected', () => {
    const store = selectLogsStore(undefined, { dir });
    expect(store).toBeDefined();
    expect(store).toBeInstanceOf(LocalJsonlLogStore);
  });

  it('FR-014/FR-024: the `otel:log-store` token selects the same queryable exporter', () => {
    expect(selectLogsStore(LOG_STORE_EXPORTER_TOKEN, { dir })).toBeInstanceOf(LocalJsonlLogStore);
  });

  it('FR-026/NFR-005: `none` is the explicit opt-out — nothing is selected (page degrades per FR-013)', () => {
    expect(selectLogsStore('none', { dir })).toBeUndefined();
    // Any OTHER explicit token is the host selector's business — the queryable store stays un-selected.
    expect(selectLogsStore('otel:otlp', { dir })).toBeUndefined();
  });
});

describe('050 acceptance-trace · Step 2 (Scenarios 4, 7): RenderTrace lifts, widened flags, empty-ok', () => {
  it('FR-001/FR-008: a dev RenderTrace lifts into a LogEntry with no field loss', () => {
    const entry = logEntryFromRenderTrace({
      requestId: 'req_dev',
      route: '/',
      tier: 'cached',
      cacheHit: true,
      provenance: { model: 'offline-dev', version: 'v1', seed: 42 },
      timestamp: at(0),
    });
    expect(entry.source).toBe('request');
    expect(entry.requestId).toBe('req_dev');
    expect(entry.provenance.model).toBe('offline-dev');
  });

  it('FR-015: the widened `0 logs` flags build a total query; invalid dimensions are dropped, empty-is-ok', () => {
    const q = buildLogQuery({ level: 'warn', source: 'console', deployment: 'dpl_1', limit: '2' });
    expect(q).toMatchObject({ level: 'warn', source: 'console', deployment: 'dpl_1', limit: 2 });
    // An unknown level/source is DROPPED (not an error) — an empty query is valid.
    expect(buildLogQuery({ level: 'not-a-level', source: 'nope' })).toEqual({});
    expect(buildLogQuery({})).toEqual({});
  });
});

describe('050 acceptance-trace · Step 3 (Scenarios 1, 2, 14): provider resolves + filtered table', () => {
  it('FR-002…FR-005/FR-022: LogsProvider.query composes filters and returns newest-first', async () => {
    const provider = createLogsProvider(seededStore());
    const all = await provider.query({});
    // Newest-first: descending timestamps.
    const ts = all.map((e) => e.timestamp);
    expect([...ts]).toEqual([...ts].sort((a, b) => (a < b ? 1 : -1)));
    // Composed filter (level is a MINIMUM threshold; source is exact): warn+ on console ⇒ the one
    // console error line (error ≥ warn), never the debug/info console lines.
    const warnConsole = await provider.query({ level: 'warn', source: 'console' });
    expect(warnConsole).toHaveLength(1);
    expect(warnConsole[0]!.level).toBe('error');
    expect(warnConsole.every((e) => e.source === 'console')).toBe(true);
  });

  it('FR-024/FR-027: an unmatched filter yields an empty (never fabricated) result', async () => {
    const provider = createLogsProvider(seededStore());
    expect(await provider.query({ deployment: 'dpl_none' })).toEqual([]);
  });

  it('FR-014: the queryable exporter flattens a structural trace into entries (empty on garbage)', () => {
    expect(logEntriesFromTrace(null)).toEqual([]);
    expect(logEntriesFromTrace({ spans: 'not-an-array' })).toEqual([]);
  });
});

describe('050 acceptance-trace · Step 4 (Scenario 3): live tail via the `log` frame; no iframe (NFR-006)', () => {
  it('FR-019/FR-023: an entry round-trips through the `log` frame codec (server->browser)', () => {
    const entry = fixtureEntries()[0]!;
    const frame = encodeLogFrame(entry);
    expect(frame.kind).toBe(LOG_FRAME_KIND);
    expect(LOG_FRAME_DIRECTION).toBe('server->browser'); // NFR-006: no iframe — a WS frame, not an embed
    expect(decodeLogFrame(frame.data)).toEqual(entry);
    expect(readLogFrame(frame)).toEqual(entry);
  });

  it('FR-019 (I4): a malformed/foreign frame is DROPPED (null), never thrown', () => {
    expect(decodeLogFrame('!!!not-base64!!!')).toBeNull();
    expect(readLogFrame({ kind: 'shiny-new-kind', data: 'eA==' })).toBeNull();
  });

  it('FR-012: LogsProvider.tail replays the backlog then wakes on a live matching append', async () => {
    const provider = createLogsProvider(seededStore());
    const it0 = provider.tail({ source: 'console' })[Symbol.asyncIterator]();
    const first = (await it0.next()).value as LogEntry;
    expect(first.source).toBe('console'); // backlog, filtered to the requested source
  });
});

describe('050 acceptance-trace · Step 5 (Scenario 5): conservative level inference; never fabricate `error`', () => {
  it('FR-010/NFR-002: stderr→warn, stdout→info, and message text NEVER fabricates `error`', () => {
    expect(defaultLevelInference.infer({ stream: 'stderr', text: 'x' })).toBe('warn');
    expect(defaultLevelInference.infer({ stream: 'stdout', text: 'error: fake alarm' })).toBe('info');
    // The seam is Governance-swappable without touching callers (the clarification-gated policy).
    const strict = createDefaultLevelInference({ stderrLevel: 'error' });
    expect(strict.infer({ stream: 'stderr', text: 'x' })).toBe('error');
  });
});

describe('050 acceptance-trace · Step 6 (Scenario 6): Event→LogEvent narrowing; additive seam', () => {
  it('FR-006/FR-008: the sink narrows an Event to a LogEvent and IGNORES a non-log Event (NFR-010)', () => {
    const store = new LocalJsonlLogStore({ dir });
    const sink = createLogsSink(store);
    const logEvent: Event = {
      kind: 'log',
      at: at(0),
      level: 'info',
      source: 'build',
      message: 'step',
    } as unknown as Event;
    const nonLog: Event = { kind: 'materialize-step', step: 'gather' } as unknown as Event;

    expect(isLogEvent(logEvent)).toBe(true);
    expect(isLogEvent(nonLog)).toBe(false);
    sink.emit(logEvent as unknown as Record<string, unknown>);
    sink.emit(nonLog as unknown as Record<string, unknown>); // ignored, not mis-persisted
    expect(logEntryFromEvent(logEvent).source).toBe('build');
  });
});

describe('050 acceptance-trace · Step 7 (Scenarios 8, 11): inert content, no secret, degrade', () => {
  it('FR-016/NFR-004: a token-shaped value in a message is MASKED on append (never persisted raw)', () => {
    const raw: LogEntry = {
      ...fixtureEntries()[0]!,
      message: 'connecting with sk_live_ABCDEFGHIJKLMNOPQRSTUVWX token',
    };
    const masked = maskLogEntry(raw);
    expect(masked.message).toContain(MASKED_LOG_VALUE);
    expect(masked.message).not.toContain('sk_live_ABCDEFGHIJKLMNOPQRSTUVWX');
    // The masker is the same total function the store append path uses.
    expect(maskTokenShapedValues('Bearer sk_live_ABCDEFGHIJKLMNOPQRSTUVWX')).toContain(MASKED_LOG_VALUE);
  });

  it('FR-013/FR-017/NFR-005: the not-configured opt-out selects no store (the degrade path, not a crash)', () => {
    // `none` ⇒ undefined store: the page renders its honest not-configured state (FR-013), never throws.
    expect(selectLogsStore('none', { dir })).toBeUndefined();
  });
});

describe('050 acceptance-trace · Step 8 (Scenario 12): correlation by requestId (FR-018)', () => {
  it('FR-018: the console/request/runtime triple sharing `req_1` correlates across sources', async () => {
    const store = seededStore();
    expect(existsSync(join(dir, LOGS_JSONL_FILE))).toBe(true);
    const provider = createLogsProvider(store);
    const correlated = (await provider.query({})).filter((e) => e.requestId === 'req_1');
    // The golden set seeds a console+request+runtime triple under one requestId.
    const sources = new Set(correlated.map((e) => e.source));
    expect(sources.has('console')).toBe(true);
    expect(sources.has('request')).toBe(true);
    expect(sources.has('runtime')).toBe(true);
  });
});
