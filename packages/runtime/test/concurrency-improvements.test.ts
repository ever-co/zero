/**
 * Concurrency — single-flight, stream-and-fill backpressure, offload (§15.1, §76.5).
 *
 * Exercises the REAL SingleFlight (coalescing + the new introspection/clear helpers),
 * teeForStreamAndFill / drainStream / bufferToStream (bounded drain, independent cache fill), and
 * the offload boundary (default microtask yield + injectable strategy). No network, no workers.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  SingleFlight,
  teeForStreamAndFill,
  drainStream,
  bufferToStream,
  offload,
  microtaskYield,
} from '../src/index.js';
import type { YieldStrategy } from '../src/index.js';

describe('SingleFlight — coalesce identical concurrent misses (§15.1, §76.5)', () => {
  it('runs fn at most once while in flight; all joiners share the result', async () => {
    const sf = new SingleFlight<number>();
    const fn = vi.fn(async () => {
      await Promise.resolve();
      return 7;
    });
    const [a, b, c] = await Promise.all([
      sf.run('k', fn),
      sf.run('k', fn),
      sf.run('k', fn),
    ]);
    expect([a, b, c]).toEqual([7, 7, 7]);
    expect(fn).toHaveBeenCalledOnce(); // coalesced
    expect(sf.size()).toBe(0); // cleared after settle
  });

  it('exposes has()/keys()/size() while in flight', async () => {
    const sf = new SingleFlight<string>();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const p = sf.run('key-1', async () => { await gate; return 'done'; });
    expect(sf.has('key-1')).toBe(true);
    expect(sf.keys()).toEqual(['key-1']);
    expect(sf.size()).toBe(1);
    release();
    await p;
    expect(sf.has('key-1')).toBe(false);
  });

  it('a rejecting fn clears the key and propagates to every joiner (no leak)', async () => {
    const sf = new SingleFlight<number>();
    const fn = vi.fn(async () => { throw new Error('miss failed'); });
    const results = await Promise.allSettled([sf.run('k', fn), sf.run('k', fn)]);
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(fn).toHaveBeenCalledOnce();
    expect(sf.size()).toBe(0); // finally-cleared even on failure
  });

  it('clear() detaches tracked entries (already-running promises still settle)', async () => {
    const sf = new SingleFlight<number>();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const p = sf.run('k', async () => { await gate; return 1; });
    sf.clear();
    expect(sf.size()).toBe(0);
    release();
    await expect(p).resolves.toBe(1); // the in-flight promise still resolves its caller
  });
});

describe('stream-and-fill backpressure (§10, §15.1)', () => {
  function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
    let i = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (i < chunks.length) controller.enqueue(chunks[i++]!);
        else controller.close();
      },
    });
  }

  async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
    return drainStream(stream);
  }

  it('the cache branch collects the FULL generation independent of client pace', async () => {
    const chunks = [new Uint8Array([1, 2]), new Uint8Array([3]), new Uint8Array([4, 5, 6])];
    const { toClient, collected } = teeForStreamAndFill(streamOf(chunks));
    // Drain the cache side first WITHOUT reading the client — the cache must still fill.
    const cached = await collected;
    expect([...cached]).toEqual([1, 2, 3, 4, 5, 6]);
    // The client branch still carries the same bytes.
    const clientBytes = await readAll(toClient);
    expect([...clientBytes]).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('drainStream honors a small high-water mark without losing bytes', async () => {
    const chunks = Array.from({ length: 200 }, (_, n) => new Uint8Array([n % 256]));
    const out = await drainStream(streamOf(chunks), 8); // small HWM forces frequent yields
    expect(out.byteLength).toBe(200);
  });

  it('drainStream falls back to the default HWM for a bad value (never misbehaves)', async () => {
    const out = await drainStream(streamOf([new Uint8Array([9])]), 0);
    expect([...out]).toEqual([9]);
  });

  it('bufferToStream wraps a buffer as a one-shot stream', async () => {
    const bytes = new Uint8Array([10, 20, 30]);
    const round = await drainStream(bufferToStream(bytes));
    expect([...round]).toEqual([10, 20, 30]);
  });
});

describe('offload — the non-blocking boundary (§15.1)', () => {
  it('yields before running the task and returns its result', async () => {
    const order: string[] = [];
    const p = offload(async () => { order.push('task'); return 42; });
    order.push('after-call'); // runs synchronously before the yielded task
    const result = await p;
    expect(result).toBe(42);
    expect(order).toEqual(['after-call', 'task']);
  });

  it('accepts an injectable yield strategy (defaulting to microtaskYield)', async () => {
    const yielded = vi.fn(async () => {});
    const result = await offload(async () => 'ok', { yieldStrategy: yielded as YieldStrategy });
    expect(result).toBe('ok');
    expect(yielded).toHaveBeenCalledOnce();
    await expect(microtaskYield()).resolves.toBeUndefined();
  });
});
