/**
 * Trace/replay/telemetry — additive hardening (027 §15.2, NFR-002).
 *
 * Exercises the REAL InMemoryTraceSink (capacity normalization, filters, clear), the replay
 * precondition + drift diagnostics, the requester↔audience mapping, and the telemetry span wrappers
 * (sync + exporter-failure resilience). No vendor, no network — pure in-process.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  buildTrace,
  InMemoryTraceSink,
  DEFAULT_TRACE_CAPACITY,
  requestFromTrace,
  snapshotFromTrace,
  isReplayable,
  replayDrift,
  requesterForAudience,
  NoopTelemetry,
  withSpan,
  withSyncSpan,
  RenderTier,
} from '../src/index.js';
import type {
  Audience,
  GroundingSnapshot,
  Intent,
  Span,
  Telemetry,
  TraceInputs,
  VisitorClass,
} from '../src/index.js';

const intent: Intent = { collection: 'jobs', filters: { team: 'robotics' }, locale: 'en-US' };
const snapshot: GroundingSnapshot = {
  sources: [{ uri: 'jobs/x.md', kind: 'collection' }],
  dataVersion: 'data-v1',
};

function traceInputs(overrides: Partial<TraceInputs> = {}): TraceInputs {
  return {
    intent,
    groundingSnapshot: snapshot,
    modelVersion: 'model-v1',
    kitVersion: 'kit-v1',
    seed: 42,
    tier: RenderTier.Synthesis,
    cacheHit: 'miss',
    audience: 'human-html',
    ...overrides,
  };
}

describe('buildTrace (027 §15.2)', () => {
  it('takes dataVersion from the grounding snapshot so trace + cache key agree', () => {
    const t = buildTrace(traceInputs());
    expect(t.dataVersion).toBe('data-v1');
    expect(t.seed).toBe(42);
    expect(typeof t.timestamp).toBe('string');
  });

  it('honors an explicit timestamp override (for deterministic replay/tests)', () => {
    const t = buildTrace(traceInputs({ timestamp: '2026-01-01T00:00:00.000Z' }));
    expect(t.timestamp).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('InMemoryTraceSink — ring buffer (027 §15.2)', () => {
  it('retains the most recent N traces and exposes size/last/all', () => {
    const sink = new InMemoryTraceSink(2);
    sink.write(buildTrace(traceInputs({ seed: 1 })));
    sink.write(buildTrace(traceInputs({ seed: 2 })));
    sink.write(buildTrace(traceInputs({ seed: 3 })));
    expect(sink.size()).toBe(2);
    expect(sink.all().map((t) => t.seed)).toEqual([2, 3]);
    expect(sink.last()?.seed).toBe(3);
    expect(sink.maxCapacity()).toBe(2);
  });

  it('normalizes a bad capacity to the default (never drops every trace)', () => {
    expect(new InMemoryTraceSink(0).maxCapacity()).toBe(DEFAULT_TRACE_CAPACITY);
    expect(new InMemoryTraceSink(-5).maxCapacity()).toBe(DEFAULT_TRACE_CAPACITY);
    expect(new InMemoryTraceSink(1.5).maxCapacity()).toBe(DEFAULT_TRACE_CAPACITY);
    expect(new InMemoryTraceSink().maxCapacity()).toBe(DEFAULT_TRACE_CAPACITY);
  });

  it('byAudience filters and clear empties the buffer', () => {
    const sink = new InMemoryTraceSink();
    sink.write(buildTrace(traceInputs({ audience: 'human-html' })));
    sink.write(buildTrace(traceInputs({ audience: 'agent-md' })));
    expect(sink.byAudience('agent-md')).toHaveLength(1);
    sink.clear();
    expect(sink.size()).toBe(0);
    expect(sink.last()).toBeUndefined();
  });
});

describe('replay (027 §15.2, NFR-002)', () => {
  const vc: VisitorClass = { locale: 'en-US', role: 'anon' };

  it('requesterForAudience maps human surfaces to "human", else "agent"', () => {
    const human: Audience[] = ['human-html', 'crawler'];
    const agent: Audience[] = ['agent-md', 'agent-json', 'mcp'];
    for (const a of human) expect(requesterForAudience(a)).toBe('human');
    for (const a of agent) expect(requesterForAudience(a)).toBe('agent');
  });

  it('requestFromTrace reconstructs an exact RenderRequest', () => {
    const t = buildTrace(traceInputs({ audience: 'agent-json' }));
    const req = requestFromTrace(t, '/jobs', vc);
    expect(req.route).toBe('/jobs');
    expect(req.intent).toEqual(intent);
    expect(req.audience).toBe('agent-json');
    expect(req.requester).toBe('agent');
    expect(req.seed).toBe(42);
    expect(snapshotFromTrace(t)).toBe(t.groundingSnapshot);
  });

  it('isReplayable is true only while all three versions match; drift names the mismatch', () => {
    const t = buildTrace(traceInputs());
    const current = { dataVersion: 'data-v1', modelVersion: 'model-v1', kitVersion: 'kit-v1' };
    expect(isReplayable(t, current)).toBe(true);
    expect(replayDrift(t, current)).toEqual([]);

    const moved = { ...current, modelVersion: 'model-v2' };
    expect(isReplayable(t, moved)).toBe(false);
    expect(replayDrift(t, moved)).toEqual(['modelVersion']);

    const allMoved = { dataVersion: 'd2', modelVersion: 'm2', kitVersion: 'k2' };
    expect(replayDrift(t, allMoved)).toEqual(['dataVersion', 'modelVersion', 'kitVersion']);
  });
});

describe('telemetry — span wrappers (027 §15)', () => {
  it('NoopTelemetry is a zero-overhead default', () => {
    const span = new NoopTelemetry().startSpan('x', { a: 1 });
    expect(() => { span.setAttribute('k', 'v'); span.recordException(new Error()); span.end(); }).not.toThrow();
  });

  it('withSpan runs fn, records exceptions, always ends, and rethrows', async () => {
    const ended = vi.fn();
    const recorded = vi.fn();
    const span: Span = { setAttribute() {}, recordException: recorded, end: ended };
    const telemetry: Telemetry = { startSpan: () => span };
    await expect(withSpan(telemetry, 'op', {}, async () => { throw new Error('boom'); }))
      .rejects.toThrow('boom');
    expect(recorded).toHaveBeenCalledOnce();
    expect(ended).toHaveBeenCalledOnce();
  });

  it('withSyncSpan wraps a synchronous stage and returns its result', () => {
    const result = withSyncSpan(new NoopTelemetry(), 'op', { tier: 3 }, () => 7);
    expect(result).toBe(7);
  });

  it('a misbehaving exporter (span method throws) never affects the wrapped op (§15)', async () => {
    const span: Span = {
      setAttribute() {},
      recordException() { throw new Error('exporter down'); },
      end() { throw new Error('exporter down'); },
    };
    const telemetry: Telemetry = { startSpan: () => span };
    // success path: end() throws inside finally — must be swallowed, value returned.
    await expect(withSpan(telemetry, 'op', {}, async () => 'ok')).resolves.toBe('ok');
    // error path: recordException() AND end() throw — original error must still surface.
    await expect(withSpan(telemetry, 'op', {}, async () => { throw new Error('real'); }))
      .rejects.toThrow('real');
  });
});
