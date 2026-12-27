/**
 * 050 contract: `LogEntry` is a `RenderTrace` extension (FR-001 — the six fields verbatim, the
 * RenderTrace-prefix invariant I1), the lift adapters lose nothing (FR-008), `LogEvent` rides the
 * open `Event` (FR-006, invariant I2), the level ladder is closed + ascending (FR-002, I3), and
 * `isLogEntry` validates honestly.
 */

import { describe, expect, it } from 'vitest';
import type { Event, ObservabilityContribution } from '@ever-zero/core';
import {
  LOG_LEVELS,
  LOG_SOURCES,
  isLogEntry,
  isLogEvent,
  logEntryFromEvent,
  logEntryFromRenderTrace,
  logLevelAtLeast,
  maskLogEntry,
  maskTokenShapedValues,
  MASKED_LOG_VALUE,
} from '../src/log-entry.js';
import type { LogEntry, LogEvent, RenderTraceLike } from '../src/log-entry.js';

/** A legacy RenderTrace-shaped value (the vendored 034 contract shape, verbatim fields). */
const trace: RenderTraceLike = {
  requestId: 'req_42',
  route: '/jobs/1',
  tier: 'synthesis',
  cacheHit: false,
  provenance: { model: 'gpt-x', version: 'v3', seed: 7 },
  timestamp: '2026-01-02T03:04:05.000Z',
};

describe('LogEntry extends RenderTrace (FR-001, I1)', () => {
  it('a lifted RenderTrace preserves the six fields verbatim and stamps info/request (FR-008)', () => {
    const entry = logEntryFromRenderTrace(trace);
    // The RenderTrace prefix is byte-identical.
    expect(entry.requestId).toBe(trace.requestId);
    expect(entry.route).toBe(trace.route);
    expect(entry.tier).toBe(trace.tier);
    expect(entry.cacheHit).toBe(trace.cacheHit);
    expect(entry.provenance).toEqual(trace.provenance);
    expect(entry.timestamp).toBe(trace.timestamp);
    // The stamped defaults.
    expect(entry.level).toBe('info');
    expect(entry.source).toBe('request');
    expect(entry.deploymentId).toBeUndefined();
    // The lift is pure — the input was not mutated.
    expect(trace).toEqual({
      requestId: 'req_42',
      route: '/jobs/1',
      tier: 'synthesis',
      cacheHit: false,
      provenance: { model: 'gpt-x', version: 'v3', seed: 7 },
      timestamp: '2026-01-02T03:04:05.000Z',
    });
  });

  it('carries deploymentId/env/level through the lift when supplied (FR-004)', () => {
    const entry = logEntryFromRenderTrace(trace, { deploymentId: 'dpl_9', env: 'preview', level: 'warn' });
    expect(entry.deploymentId).toBe('dpl_9');
    expect(entry.env).toBe('preview');
    expect(entry.level).toBe('warn');
  });

  it('a lifted entry validates as a LogEntry; a RenderTrace alone does not (missing dimensions)', () => {
    expect(isLogEntry(logEntryFromRenderTrace(trace))).toBe(true);
    expect(isLogEntry(trace)).toBe(false); // no level/source yet — the widened dimensions matter
    expect(isLogEntry(null)).toBe(false);
    expect(isLogEntry({})).toBe(false);
  });
});

describe('closed ordered LOG_LEVELS / LOG_SOURCES (FR-002/FR-003, I3)', () => {
  it('the ladder is exactly debug<info<warn<error, ascending', () => {
    expect(LOG_LEVELS).toEqual(['debug', 'info', 'warn', 'error']);
    expect(logLevelAtLeast('error', 'warn')).toBe(true);
    expect(logLevelAtLeast('warn', 'warn')).toBe(true);
    expect(logLevelAtLeast('info', 'warn')).toBe(false);
  });

  it('the source set is exactly the four producers', () => {
    expect(LOG_SOURCES).toEqual(['request', 'build', 'runtime', 'console']);
  });
});

describe('LogEvent tightens the open Event without narrowing it (FR-006, I2)', () => {
  const logEvent: LogEvent = {
    kind: 'log',
    level: 'warn',
    source: 'runtime',
    at: '2026-01-02T03:04:05.000Z',
    ns: 'materialize',
    requestId: 'req_7',
    message: 'gather: 3 sources',
    attributes: { step: 'gather', sources: 3 },
  };

  it('a LogEvent IS assignable to the open Event (the emit signature is unchanged)', () => {
    // Compile-time assignability, exercised at runtime through a real contribution shape.
    const sink: ObservabilityContribution = { name: 't', emit: (_e: Event) => {} };
    const open: Event = logEvent; // LogEvent → Event assignability (I2)
    expect(() => sink.emit(open)).not.toThrow();
  });

  it('isLogEvent accepts a kind:log event and rejects a bare materialize step', () => {
    expect(isLogEvent(logEvent)).toBe(true);
    // The runtime's existing bare step event (no kind) is IGNORED, not mis-persisted.
    expect(isLogEvent({ ns: 'materialize', step: 'gather', target: 'page', at: 'now' })).toBe(false);
    expect(isLogEvent({ kind: 'log', level: 'loud', source: 'runtime', at: 'x' })).toBe(false);
    expect(isLogEvent({ kind: 'log', level: 'info', source: 'elsewhere', at: 'x' })).toBe(false);
    expect(isLogEvent({ kind: 'log', level: 'info', source: 'runtime' })).toBe(false); // no at
  });

  it('logEntryFromEvent normalises to a valid LogEntry with no field loss (FR-008)', () => {
    const entry = logEntryFromEvent(logEvent);
    expect(isLogEntry(entry)).toBe(true);
    expect(entry.timestamp).toBe(logEvent.at);
    expect(entry.level).toBe('warn');
    expect(entry.source).toBe('runtime');
    expect(entry.requestId).toBe('req_7');
    expect(entry.message).toBe('gather: 3 sources');
    expect(entry.attributes).toEqual({ step: 'gather', sources: 3 });
  });

  it('non-primitive attribute values are dropped (FR-009, I7)', () => {
    const entry = logEntryFromEvent({
      ...logEvent,
      attributes: { ok: true, nested: { a: 1 }, fn: (() => {}) as never, n: 2 } as never,
    });
    expect(entry.attributes).toEqual({ ok: true, n: 2 });
  });
});

describe('secret masking (FR-016 shipped default, NFR-004)', () => {
  it('masks token-shaped values, keeps ordinary text', () => {
    expect(maskTokenShapedValues('pushed with ghp_abcdefghijklmnop1234 done')).toBe(
      `pushed with ${MASKED_LOG_VALUE} done`,
    );
    expect(maskTokenShapedValues('Authorization: Bearer abcdefghijklmnopqrstuvwx')).toContain(
      `Bearer ${MASKED_LOG_VALUE}`,
    );
    expect(maskTokenShapedValues('GITHUB_TOKEN=supersecretvalue')).toBe(`GITHUB_TOKEN=${MASKED_LOG_VALUE}`);
    expect(maskTokenShapedValues('a perfectly ordinary log line')).toBe('a perfectly ordinary log line');
  });

  it('maskLogEntry masks message + string attributes and returns the same object when clean', () => {
    const dirty: LogEntry = {
      requestId: '',
      route: '',
      tier: 'static',
      cacheHit: false,
      provenance: { model: '', version: '', seed: 0 },
      timestamp: '2026-01-01T00:00:00.000Z',
      level: 'info',
      source: 'console',
      message: 'token glpat-abcdefghij123456 used',
      attributes: { note: 'xoxb-1234567890-abcdef', count: 2 },
    };
    const masked = maskLogEntry(dirty);
    expect(masked.message).toBe(`token ${MASKED_LOG_VALUE} used`);
    expect(masked.attributes).toEqual({ note: MASKED_LOG_VALUE, count: 2 });

    const clean: LogEntry = { ...dirty, message: 'plain', attributes: { count: 2 } };
    expect(maskLogEntry(clean)).toBe(clean); // no gratuitous copy
  });
});
