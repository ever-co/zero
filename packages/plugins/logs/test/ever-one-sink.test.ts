/**
 * 050 FR-029 — the Ever One runtime log sink (Ever One ever-co/one#70, spec 003 §7).
 *
 * Against a fake `fetch` (and, once, a real loopback HTTP server standing in for Ever One's
 * `POST /v1/logs/ingest`): records batch at ≤ 500 per call and flush at once when a batch is full,
 * a partial batch waits for the interval, `message`/`attributes`/degradation `detail` are MASKED
 * before they leave, console/build records never ship, the bounded queue drops the OLDEST and counts
 * it, a 503 (or a network error) retries with backoff, a 401 stops shipping for good (logged once),
 * one bad record never takes a batch down (re-projection + split-on-422), and with either env var
 * unset there is no sink at all.
 */

import { createServer } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LogEntry } from '@ever-zero/core';
import { ObservabilityPoint } from '@ever-zero/plugin';
import type { ExtensionPoint, ObservabilityContribution, Registrar } from '@ever-zero/plugin';

import {
  EVER_LOGS_TOKEN_ENV,
  EVER_LOGS_URL_ENV,
  EverOneLogSink,
  everOneLogSinkFromEnv,
  toEverOneIngestRecord,
} from '../src/ever-one-sink.js';
import type { EverOneFetch, EverOneLogSinkOptions } from '../src/ever-one-sink.js';
import { MASKED_LOG_VALUE } from '../src/log-entry.js';
import { createLogsPlugin } from '../src/plugin.js';
import { at } from './fixtures.js';

const URL = 'https://one.test/v1/logs/ingest';
const TOKEN = 'tok_ingest_0123456789';

interface Call {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly entries: Array<Record<string, unknown>>;
}

/** An answer with a `Retry-After` header. */
interface Answer {
  readonly status: number;
  readonly retryAfter: string;
}

/**
 * A fake `fetch` answering each call with `answer(call, index)`: a status, a status with a
 * `Retry-After`, a thrown error, or `'hang'` (no answer until the request's signal aborts).
 */
function fakeFetch(answer: (call: Call, index: number) => number | Answer | Error | 'hang' = () => 202) {
  const calls: Call[] = [];
  const fetch: EverOneFetch = async (url, init) => {
    const call: Call = {
      url,
      headers: init.headers,
      body: init.body,
      entries: (JSON.parse(init.body) as { entries: Array<Record<string, unknown>> }).entries,
    };
    calls.push(call);
    const result = answer(call, calls.length - 1);
    if (result instanceof Error) throw result;
    if (result === 'hang') {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    }
    const { status, retryAfter } = typeof result === 'number' ? { status: result, retryAfter: null } : result;
    return {
      status,
      headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) },
      text: async () => '',
    };
  };
  return { fetch, calls };
}

/** The `beforeExit` listener a sink built by `build` registers. */
function exitHookOf(build: () => EverOneLogSink): { sink: EverOneLogSink; hook: () => void } {
  const before = new Set(process.listeners('beforeExit'));
  const s = build();
  const added = process.listeners('beforeExit').filter((l) => !before.has(l));
  expect(added).toHaveLength(1);
  return { sink: s, hook: added[0] as () => void };
}

function entry(i: number, over: Partial<LogEntry> = {}): LogEntry {
  return {
    requestId: `req_${i}`,
    route: '/jobs',
    tier: 'static',
    cacheHit: false,
    provenance: { model: '', version: '', seed: 0 },
    timestamp: at(i % 1000),
    level: 'info',
    source: 'runtime',
    message: `line ${i}`,
    ...over,
  };
}

function sink(fetch: EverOneFetch, over: Partial<EverOneLogSinkOptions> = {}): EverOneLogSink {
  return new EverOneLogSink({ url: URL, token: TOKEN, fetch, warn: () => {}, ...over });
}

/** Let every queued immediate + promise chain run (setImmediate stays real; setTimeout is faked). */
async function settle(): Promise<void> {
  for (let i = 0; i < 25; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('batching (≤ 500 per call; full batches at once, partial ones on the interval)', () => {
  it('sends 1 200 records as 500 + 500 at once, then the last 200 on the interval', async () => {
    const { fetch, calls } = fakeFetch();
    const s = sink(fetch, { flushIntervalMs: 2_000 });
    for (let i = 0; i < 1_200; i += 1) s.push(entry(i));
    // push never sends inline — request handling is never slowed by the network.
    expect(calls).toHaveLength(0);

    await settle();
    expect(calls.map((c) => c.entries.length)).toEqual([500, 500]);
    expect(calls[0]!.url).toBe(URL);
    expect(calls[0]!.headers['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]!.headers['Content-Type']).toBe('application/json');
    expect(calls[0]!.entries[0]!['requestId']).toBe('req_0');
    expect(calls[1]!.entries[0]!['requestId']).toBe('req_500');

    await vi.advanceTimersByTimeAsync(2_000);
    await settle();
    expect(calls.map((c) => c.entries.length)).toEqual([500, 500, 200]);
    expect(s.stats()).toMatchObject({ sent: 1_200, queued: 0, dropped: 0, rejected: 0 });
  });

  it('a partial batch waits for the interval, then goes out whole', async () => {
    const { fetch, calls } = fakeFetch();
    const s = sink(fetch, { flushIntervalMs: 2_000 });
    s.push(entry(1));
    s.push(entry(2, { source: 'request', tier: 'cached', cacheHit: true }));
    s.push(entry(3));
    await settle();
    await vi.advanceTimersByTimeAsync(1_999);
    await settle();
    expect(calls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.entries.map((e) => e['requestId'])).toEqual(['req_1', 'req_2', 'req_3']);
    expect(calls[0]!.entries[1]).toMatchObject({ source: 'request', tier: 'cached', cacheHit: true });
  });

  it('keeps each request body under the byte budget', async () => {
    const { fetch, calls } = fakeFetch();
    const s = sink(fetch, { maxBatchBytes: 4_096 });
    for (let i = 0; i < 10; i += 1) s.push(entry(i, { message: 'x'.repeat(1_000) }));
    await s.flush();
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) expect(Buffer.byteLength(call.body)).toBeLessThanOrEqual(4_096);
    expect(calls.flatMap((c) => c.entries)).toHaveLength(10);
  });
});

describe('what ships', () => {
  it('request + runtime records ship; console output and build lines never do', async () => {
    const { fetch, calls } = fakeFetch();
    const s = sink(fetch);
    s.push(entry(1, { source: 'console', message: 'ls -la' }));
    s.push(entry(2, { source: 'build', message: 'compiled' }));
    s.push(entry(3, { source: 'request' }));
    s.push(entry(4, { source: 'runtime' }));
    await s.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.entries.map((e) => e['source'])).toEqual(['request', 'runtime']);
  });

  it('masks message, attributes and degradation detail BEFORE sending; degradation rides along', async () => {
    const { fetch, calls } = fakeFetch();
    const s = sink(fetch);
    s.push(
      entry(1, {
        message: 'clone with ghp_abcdefghijklmnop1234 failed',
        attributes: { header: 'Bearer abcdefghijklmnopqrstuvwx', attempt: 2 },
        degradation: [
          { kind: 'safe-template', detail: 'GITHUB_TOKEN=supersecretvalue rejected' },
          { kind: 'skeleton' },
        ],
      }),
    );
    await s.flush();
    const body = calls[0]!.body;
    expect(body).not.toContain('ghp_abcdefghijklmnop1234');
    expect(body).not.toContain('abcdefghijklmnopqrstuvwx');
    expect(body).not.toContain('supersecretvalue');
    const sent = calls[0]!.entries[0]!;
    expect(sent['message']).toBe(`clone with ${MASKED_LOG_VALUE} failed`);
    expect(sent['attributes']).toEqual({ header: `Bearer ${MASKED_LOG_VALUE}`, attempt: 2 });
    expect(sent['degradation']).toEqual([
      { kind: 'safe-template', detail: `GITHUB_TOKEN=${MASKED_LOG_VALUE} rejected` },
      { kind: 'skeleton' },
    ]);
  });

  it('sends exactly the Ever One record shape (camelCase, RFC 3339, no env — Ever One stamps it)', () => {
    const record = toEverOneIngestRecord(
      entry(1, {
        timestamp: '2026-01-01T02:00:00+02:00',
        env: 'production',
        deploymentId: 'dpl_1',
        provenance: { model: 'm', version: 'v1', seed: 42 },
      }),
    );
    expect(record).toEqual({
      requestId: 'req_1',
      route: '/jobs',
      tier: 'static',
      cacheHit: false,
      provenance: { model: 'm', version: 'v1', seed: 42 },
      timestamp: '2026-01-01T00:00:00.000Z',
      level: 'info',
      source: 'runtime',
      deploymentId: 'dpl_1',
      message: 'line 1',
    });
    // An unshipped source, an unknown level, or a timestamp that is no time: not a record.
    expect(toEverOneIngestRecord(entry(1, { source: 'console' }))).toBeUndefined();
    expect(toEverOneIngestRecord(entry(1, { level: 'fatal' as LogEntry['level'] }))).toBeUndefined();
    expect(toEverOneIngestRecord(entry(1, { timestamp: 'yesterday' }))).toBeUndefined();
  });
});

describe('one bad record never drops the batch', () => {
  it('a record Ever One could not read is dropped alone (and counted)', async () => {
    const { fetch, calls } = fakeFetch();
    const s = sink(fetch);
    s.push(entry(1));
    s.push(entry(2, { timestamp: 'not a time' }));
    s.push(entry(3, { message: 'emoji cut in half \uD83D' }));
    await s.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.entries.map((e) => e['requestId'])).toEqual(['req_1', 'req_3']);
    // A lone surrogate (serde_json refuses the escape, and with it the whole batch) is replaced.
    expect(calls[0]!.entries[1]!['message']).toBe('emoji cut in half �');
    expect(s.stats()).toMatchObject({ sent: 2, rejected: 1 });
  });

  it('when Ever One refuses a whole batch (422) the sink splits it until the bad record is alone', async () => {
    const { fetch, calls } = fakeFetch((call) => (call.body.includes('poison') ? 422 : 202));
    const s = sink(fetch);
    for (let i = 0; i < 8; i += 1) s.push(entry(i, i === 5 ? { message: 'poison' } : {}));
    await s.flush();
    const delivered = calls
      .filter((c) => !c.body.includes('poison'))
      .flatMap((c) => c.entries.map((e) => e['requestId']));
    expect(delivered.sort()).toEqual(['req_0', 'req_1', 'req_2', 'req_3', 'req_4', 'req_6', 'req_7']);
    expect(s.stats()).toMatchObject({ sent: 7, rejected: 1, failed: 0 });
  });

  it('when Ever One refuses everything, the splitting stops after 16 refusals and sends wait a backoff', async () => {
    const { fetch, calls } = fakeFetch(() => 422);
    const warn = vi.fn();
    const s = sink(fetch, { backoff: () => 1_000, warn });
    for (let i = 0; i < 1_000; i += 1) s.push(entry(i));
    await s.flush();
    // Without the limit: about two requests per record (1 998 for these 1 000).
    expect(calls).toHaveLength(16);
    // One warning for the single records refused while isolating, one for the streak.
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1]![0])).toContain('in a row');

    await vi.advanceTimersByTimeAsync(999);
    await settle();
    expect(calls).toHaveLength(16);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    // One request per backoff, each dropping its batch whole.
    expect(calls).toHaveLength(17);
    expect(s.stats().sent).toBe(0);
    expect(s.stats().rejected).toBeGreaterThan(0);
  });

  it('an accepted batch ends the streak: a later bad record is isolated again', async () => {
    let refuseAll = true;
    const { fetch, calls } = fakeFetch((call) => (refuseAll || call.body.includes('poison') ? 422 : 202));
    const s = sink(fetch, { backoff: () => 0 });
    for (let i = 0; i < 40; i += 1) s.push(entry(i));
    await s.flush();
    expect(calls.length).toBeGreaterThanOrEqual(16);
    refuseAll = false;
    await vi.advanceTimersByTimeAsync(0);
    await s.flush();
    const before = s.stats().sent;
    for (let i = 0; i < 8; i += 1) s.push(entry(100 + i, i === 3 ? { message: 'poison' } : {}));
    await s.flush();
    expect(s.stats().sent - before).toBe(7);
  });
});

describe('the bounded queue', () => {
  it('drops the OLDEST record when full and counts each drop', async () => {
    const { fetch, calls } = fakeFetch();
    const s = sink(fetch, { maxQueue: 3 });
    for (let i = 0; i < 5; i += 1) s.push(entry(i));
    expect(s.stats()).toMatchObject({ queued: 3, dropped: 2 });
    await s.flush();
    expect(calls[0]!.entries.map((e) => e['requestId'])).toEqual(['req_2', 'req_3', 'req_4']);
  });
});

describe('failures', () => {
  it('retries a 503 after its backoff, then delivers the same records', async () => {
    const { fetch, calls } = fakeFetch((_call, index) => (index === 0 ? 503 : 202));
    const s = sink(fetch, { backoff: () => 1_000 });
    s.push(entry(1));
    s.push(entry(2));
    await s.flush();
    expect(calls).toHaveLength(1);
    expect(s.stats()).toMatchObject({ sent: 0, failed: 0 });

    await vi.advanceTimersByTimeAsync(999);
    await settle();
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toBe(calls[0]!.body);
    expect(s.stats()).toMatchObject({ sent: 2, failed: 0 });
  });

  it("honours a 429's Retry-After over the backoff", async () => {
    const { fetch, calls } = fakeFetch((_call, index) => (index === 0 ? { status: 429, retryAfter: '5' } : 202));
    const s = sink(fetch, { backoff: () => 1_000 });
    s.push(entry(1));
    await s.flush();
    await vi.advanceTimersByTimeAsync(4_999);
    await settle();
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(calls).toHaveLength(2);
    expect(s.stats()).toMatchObject({ sent: 1, failed: 0 });
  });

  it('retries a network error too, and gives up after the last attempt', async () => {
    const { fetch, calls } = fakeFetch(() => new TypeError('fetch failed'));
    const warn = vi.fn();
    const s = sink(fetch, { backoff: () => 10, maxAttempts: 3, warn });
    s.push(entry(1));
    await s.flush();
    await vi.advanceTimersByTimeAsync(10);
    await settle();
    await vi.advanceTimersByTimeAsync(10);
    await settle();
    expect(calls).toHaveLength(3);
    expect(s.stats()).toMatchObject({ sent: 0, failed: 1 });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stops for good on 401 (token revoked) and logs it once, never the token', async () => {
    const { fetch, calls } = fakeFetch(() => 401);
    const warn = vi.fn();
    const s = sink(fetch, { warn });
    for (let i = 0; i < 3; i += 1) s.push(entry(i));
    await s.flush();
    expect(calls).toHaveLength(1);
    expect(s.stats().stopped).toBe(true);

    for (let i = 0; i < 600; i += 1) s.push(entry(i));
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    await s.flush();
    expect(calls).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('401');
    expect(String(warn.mock.calls[0]![0])).not.toContain(TOKEN);
    expect(s.stats().queued).toBe(0);
  });
});

describe('the exit flush (`beforeExit`, once)', () => {
  it('gives each batch ONE attempt, ignores Retry-After, and removes its hook', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 503, retryAfter: '30' }));
    const warn = vi.fn();
    const { sink: s, hook } = exitHookOf(() => sink(fetch, { drainOnExit: true, warn }));
    for (let i = 0; i < 1_200; i += 1) s.push(entry(i));
    hook();
    await settle();
    expect(calls.map((c) => c.entries.length)).toEqual([500, 500, 200]);
    expect(s.stats()).toMatchObject({ sent: 0, failed: 1_200, queued: 0 });
    expect(warn).toHaveBeenCalledTimes(1);
    // `beforeExit` comes again after those requests: nothing is listening any more.
    expect(process.listeners('beforeExit')).not.toContain(hook);
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(calls).toHaveLength(3);
  });

  it('sends what it can and never runs past its budget, however slow Ever One is', async () => {
    vi.useRealTimers();
    const { fetch, calls } = fakeFetch(() => 'hang');
    const { sink: s, hook } = exitHookOf(() => sink(fetch, { drainOnExit: true, exitBudgetMs: 50 }));
    for (let i = 0; i < 1_200; i += 1) s.push(entry(i));
    const started = Date.now();
    hook();
    await vi.waitFor(() => expect(s.stats().failed).toBe(1_200), { timeout: 2_000, interval: 10 });
    expect(Date.now() - started).toBeLessThan(1_000);
    // The first request outlived the budget, so the rest were never sent.
    expect(calls).toHaveLength(1);
  });

  it('a successful exit flush delivers everything', async () => {
    const { fetch, calls } = fakeFetch();
    const { sink: s, hook } = exitHookOf(() => sink(fetch, { drainOnExit: true }));
    for (let i = 0; i < 700; i += 1) s.push(entry(i));
    hook();
    await settle();
    expect(calls.map((c) => c.entries.length)).toEqual([500, 200]);
    expect(s.stats()).toMatchObject({ sent: 700, failed: 0 });
  });
});

describe('activation — only with BOTH env vars set at server start', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ever-logs-one-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const both = { [EVER_LOGS_URL_ENV]: URL, [EVER_LOGS_TOKEN_ENV]: TOKEN };

  it('a missing (or blank) variable means no sink', () => {
    expect(everOneLogSinkFromEnv({})).toBeUndefined();
    expect(everOneLogSinkFromEnv({ [EVER_LOGS_URL_ENV]: URL })).toBeUndefined();
    expect(everOneLogSinkFromEnv({ [EVER_LOGS_TOKEN_ENV]: TOKEN })).toBeUndefined();
    expect(everOneLogSinkFromEnv({ [EVER_LOGS_URL_ENV]: ' ', [EVER_LOGS_TOKEN_ENV]: TOKEN })).toBeUndefined();
    expect(createLogsPlugin({ dir, env: {} }).everOne).toBeUndefined();
    expect(createLogsPlugin({ dir, env: { [EVER_LOGS_URL_ENV]: URL } }).everOne).toBeUndefined();
  });

  it('refuses plain http to a public host (the token would travel in clear text)', async () => {
    const warn = vi.fn();
    for (const url of [
      'http://one.test/v1/logs/ingest',
      'http://logs-api.example/v1/logs/ingest',
      'http://logs-api.example.svc.example.com/v1/logs/ingest',
    ]) {
      expect(everOneLogSinkFromEnv({ [EVER_LOGS_URL_ENV]: url, [EVER_LOGS_TOKEN_ENV]: TOKEN }, { warn })).toBeUndefined();
    }
    expect(warn).toHaveBeenCalledTimes(3);
    expect(String(warn.mock.calls[0]![0])).not.toContain(TOKEN);
  });

  it('accepts plain http to loopback and to a cluster service (Ever One `logs_ingest_url`)', async () => {
    for (const url of [
      'http://127.0.0.1:9/v1/logs/ingest',
      'http://logs-api.example.svc:8080/v1/logs/ingest',
      'http://logs-api.example.svc.cluster.local:8080/v1/logs/ingest',
    ]) {
      const s = everOneLogSinkFromEnv({ [EVER_LOGS_URL_ENV]: url, [EVER_LOGS_TOKEN_ENV]: TOKEN }, { warn: () => {} });
      expect(s).toBeInstanceOf(EverOneLogSink);
      await s!.close();
    }
  });

  it('both set: the plugin tails the local store, so what lands locally ships (console excepted)', async () => {
    const { fetch, calls } = fakeFetch();
    const build = createLogsPlugin({ dir, env: both, everOne: { fetch, warn: () => {} } });
    expect(build.everOne).toBeInstanceOf(EverOneLogSink);
    build.store!.append(entry(1, { message: 'token ghp_abcdefghijklmnop1234' }));
    build.store!.append(entry(2, { source: 'console' }));
    await build.everOne!.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.entries).toHaveLength(1);
    expect(calls[0]!.entries[0]!['message']).toBe(`token ${MASKED_LOG_VALUE}`);
    await build.everOne!.close();
  });

  it('both set with the local store opted out: the sink is its own ObservabilityPoint contribution', async () => {
    const { fetch, calls } = fakeFetch();
    const build = createLogsPlugin({ dir, exporterToken: 'none', env: both, everOne: { fetch, warn: () => {} } });
    const items = new Map<string, unknown[]>();
    const reg: Registrar = {
      get<T>(point: ExtensionPoint<T>) {
        return {
          add(item: T) {
            items.set(point.id, [...(items.get(point.id) ?? []), item]);
          },
        };
      },
    };
    build.plugin.register?.(reg);
    const contributions = items.get(ObservabilityPoint.id) as ObservabilityContribution[];
    expect(contributions).toEqual([build.everOne]);
    // The runtime calls `emit` DETACHED (makeEmit) — it must stay bound.
    const emit = contributions[0]!.emit;
    emit({ kind: 'log', level: 'warn', source: 'runtime', at: at(1), message: 'retry 2/3' });
    emit({ ns: 'materialize', step: 'gather', target: 'page', at: at(2) }); // not a LogEvent — ignored
    await build.everOne!.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.entries).toEqual([expect.objectContaining({ level: 'warn', message: 'retry 2/3' })]);
    await build.everOne!.close();
  });

  it('`everOne: false` keeps it off even with both set', () => {
    expect(createLogsPlugin({ dir, env: both, everOne: false }).everOne).toBeUndefined();
  });
});

describe('the default sender (node:http) against real servers', () => {
  it("reads a 429's Retry-After from the response and delivers on the retry", async () => {
    vi.useRealTimers();
    let calls = 0;
    const server = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        calls += 1;
        if (calls === 1) {
          res.writeHead(429, { 'Retry-After': '1' });
          res.end();
          return;
        }
        res.statusCode = 202;
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const s = new EverOneLogSink({
        url: `http://127.0.0.1:${port}/v1/logs/ingest`,
        token: TOKEN,
        warn: () => {},
        backoff: () => 60_000, // the Retry-After (1 s) must be what decides
      });
      s.push(entry(1));
      const started = Date.now();
      await s.flush();
      expect(calls).toBe(1);
      await vi.waitFor(() => expect(s.stats().sent).toBe(1), { timeout: 5_000, interval: 25 });
      expect(Date.now() - started).toBeGreaterThanOrEqual(900);
      expect(calls).toBe(2);
      await s.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('a server that never answers: the request is cut at its timeout, never left hanging', async () => {
    vi.useRealTimers();
    const sockets = new Set<import('node:net').Socket>();
    const server = createServer(() => {
      /* accepts and never answers */
    });
    server.on('connection', (socket) => sockets.add(socket));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const s = new EverOneLogSink({
        url: `http://127.0.0.1:${port}/v1/logs/ingest`,
        token: TOKEN,
        warn: () => {},
        requestTimeoutMs: 200,
        maxAttempts: 1,
      });
      s.push(entry(1));
      const started = Date.now();
      await s.flush();
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(s.stats()).toMatchObject({ sent: 0, failed: 1 });
      await s.close();
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('against a real HTTP server (a fake Ever One ingest)', () => {
  it('POSTs {entries} with the bearer token and gets 202', async () => {
    vi.useRealTimers();
    const seen: Array<{ method?: string; url?: string; headers: IncomingHttpHeaders; body: string }> = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body });
        res.statusCode = 202;
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const s = everOneLogSinkFromEnv(
        { [EVER_LOGS_URL_ENV]: `http://127.0.0.1:${port}/v1/logs/ingest`, [EVER_LOGS_TOKEN_ENV]: TOKEN },
        { warn: () => {} },
      )!;
      s.push(entry(1, { source: 'request', degradation: [{ kind: 'offline-agent' }] }));
      s.push(entry(2));
      await s.close();
      expect(seen).toHaveLength(1);
      expect(seen[0]!.method).toBe('POST');
      expect(seen[0]!.url).toBe('/v1/logs/ingest');
      expect(seen[0]!.headers['authorization']).toBe(`Bearer ${TOKEN}`);
      expect(seen[0]!.headers['content-type']).toBe('application/json');
      const parsed = JSON.parse(seen[0]!.body) as { entries: Array<Record<string, unknown>> };
      expect(parsed.entries).toHaveLength(2);
      expect(parsed.entries[0]!['degradation']).toEqual([{ kind: 'offline-agent' }]);
      expect(s.stats()).toMatchObject({ sent: 2, failed: 0 });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
