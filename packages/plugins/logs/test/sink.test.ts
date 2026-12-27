/**
 * 050 FR-006/FR-008/FR-016 + NFR-005: the `ObservabilityPoint` sink narrows an open `Event` to a
 * typed `LogEvent` (`kind: 'log'`), normalises + persists it; a non-log `Event` (the runtime's
 * bare materialize step) is IGNORED, never mis-persisted; a token-shaped value is MASKED before
 * persist; and `emit` NEVER throws (the observe phase is parallel + non-gating). The sink is also
 * exercised through the REAL runtime seam (`makeEmit`/`emitStep` from @ever-zero/runtime's shape) via a
 * structurally identical contained emitter.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Event } from '@ever-zero/core';
import { MASKED_LOG_VALUE } from '../src/log-entry.js';
import { createLogsSink, LOGS_SINK_NAME } from '../src/sink.js';
import { LocalJsonlLogStore, LOGS_JSONL_FILE } from '../src/store/local-store.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ever-logs-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the logs sink (FR-006/FR-008)', () => {
  it('narrows kind:log events, normalises + persists; ignores a bare step event', async () => {
    const store = new LocalJsonlLogStore({ dir });
    const sink = createLogsSink(store);
    expect(sink.name).toBe(LOGS_SINK_NAME);

    // The runtime's EXISTING bare step shape (emitStep: { ns, step, target, at }) — ignored.
    sink.emit({ ns: 'materialize', step: 'gather', target: 'page', at: new Date().toISOString() });
    // A structured LogEvent riding the same open seam — persisted.
    sink.emit({
      kind: 'log',
      level: 'warn',
      source: 'runtime',
      at: '2026-01-01T00:00:00.000Z',
      ns: 'materialize',
      requestId: 'req_1',
      message: 'retry 2/3',
      attributes: { attempt: 2 },
    } satisfies Event);

    const rows = await store.query({});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.level).toBe('warn');
    expect(rows[0]!.source).toBe('runtime');
    expect(rows[0]!.requestId).toBe('req_1');
    expect(rows[0]!.message).toBe('retry 2/3');
  });

  it('masks a token-shaped value BEFORE persist — nothing secret lands on disk (FR-016)', async () => {
    const store = new LocalJsonlLogStore({ dir });
    const sink = createLogsSink(store);
    sink.emit({
      kind: 'log',
      level: 'info',
      source: 'console',
      at: '2026-01-01T00:00:01.000Z',
      message: 'pushed with ghp_abcdefghijklmnop1234 ok',
      attributes: { token: 'xoxb-1234567890-abcdef' },
    });
    const rows = await store.query({});
    expect(rows[0]!.message).toBe(`pushed with ${MASKED_LOG_VALUE} ok`);
    expect(rows[0]!.attributes).toEqual({ token: MASKED_LOG_VALUE });
    // The RAW value never reached the JSONL file either.
    const onDisk = readFileSync(join(dir, LOGS_JSONL_FILE), 'utf8');
    expect(onDisk).not.toContain('ghp_abcdefghijklmnop1234');
    expect(onDisk).not.toContain('xoxb-1234567890-abcdef');
  });

  it('emit NEVER throws — even over a hostile bag or a broken store (NFR-005)', () => {
    const store = new LocalJsonlLogStore({ dir });
    const sink = createLogsSink(store);
    expect(() => sink.emit(null as never)).not.toThrow();
    expect(() => sink.emit({ kind: 'log' })).not.toThrow(); // invalid — ignored
    const broken = createLogsSink({
      append() {
        throw new Error('disk on fire');
      },
    } as never);
    expect(() =>
      broken.emit({ kind: 'log', level: 'info', source: 'runtime', at: 'x'.padEnd(1, 'x') }),
    ).not.toThrow();
  });

  it('rides the runtime observe seam shape: a contained emitter forwards to the sink', async () => {
    // Mirrors @ever-zero/runtime's makeEmit contract: the sink IS the `{ name, emit }` contribution the
    // ObservabilityPoint accumulates; a throwing sink is contained by the runtime — and the sink
    // itself never throws anyway (asserted above). Here: the happy forwarding path.
    const store = new LocalJsonlLogStore({ dir });
    const sink = createLogsSink(store);
    const emit = (event: Event): void => {
      try {
        sink.emit(event);
      } catch {
        /* contained (mirrors makeEmit) */
      }
    };
    emit({ kind: 'log', level: 'debug', source: 'build', at: '2026-01-01T00:00:02.000Z', message: 'step' });
    expect((await store.query({ source: 'build' }))[0]!.message).toBe('step');
  });
});
