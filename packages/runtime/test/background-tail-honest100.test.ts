/**
 * Branch coverage for the background-tail family (030, FR-005/FR-011/FR-014).
 *
 * Covers the last real-logic gaps the existing background-tail suites left open:
 *   - build-step.ts `stepKeyString` — the string form of a step's idempotency key.
 *   - idempotency.ts `BuildSingleFlight.size()` — the in-flight count for the no-double-build assert.
 *   - durable-job.ts `realSleep` DEFAULT backoff timer — exercised by a real (un-injected) sleep on a
 *     retry, so the genuine `setTimeout` path runs (not the injected fake the other tests use).
 *   - local-durable-driver.ts `realSleep` DEFAULT backoff timer, the `existing?.attempts ?? 0` no-prior
 *     record arm, the `mark` race guard (record deleted underneath), and `stepIntent`'s route fallback.
 *
 * Every external is in-process; no platform SDK, no secret, no network. The "real timer" cases use a
 * 0/1ms backoff so they are deterministic and fast.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  WaitUntilDriver,
  LocalDurableDriver,
  InMemoryStepStore,
  BuildSingleFlight,
  makeBuildStep,
  stepKeyString,
  persistedStepId,
} from '../src/index.js';
import type {
  AfterResponseHook,
  BuildKey,
  BuildOutcome,
  BuildStep,
  RenderPipeline,
  StepStore,
} from '../src/index.js';

const KEY: BuildKey = { route: '/jobs', kitVersion: 'k1', dataVersion: 'dv1' };

function liveStep(render: () => Promise<BuildOutcome>, key: BuildKey = KEY, intent = 'jobs'): BuildStep {
  const pipeline: RenderPipeline = { render };
  return makeBuildStep({ route: key.route, intent, key, pipeline, singleFlight: new BuildSingleFlight() });
}

// ── build-step.ts stepKeyString ───────────────────────────────────────────────

describe('stepKeyString — the string idempotency key of a build step', () => {
  it('is the order-independent route::kit::data key string', () => {
    const step = liveStep(async () => ({ state: 'live', tier: 1 }));
    expect(stepKeyString(step)).toBe('/jobs::k1::dv1');
    // it matches persistedStepId (both derive from buildKeyString on the same key)
    expect(stepKeyString(step)).toBe(persistedStepId(step));
  });
});

// ── idempotency.ts BuildSingleFlight.size() ───────────────────────────────────

describe('BuildSingleFlight.size() — the in-flight count for the no-double-build assertion', () => {
  it('is 0 when idle, 1 while a build is in flight, and back to 0 after it settles', async () => {
    const sf = new BuildSingleFlight();
    expect(sf.size()).toBe(0);

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const run = sf.run(KEY, async () => {
      await gate;
      return { state: 'live', tier: 1 } as BuildOutcome;
    });
    // exactly one build is in flight for the key
    expect(sf.size()).toBe(1);
    release();
    await run;
    expect(sf.size()).toBe(0);
  });
});

// ── durable-job.ts realSleep DEFAULT backoff (the un-injected timer path) ──────

describe('WaitUntilDriver — DEFAULT realSleep backoff fires on a retry (no injected sleep)', () => {
  it('uses the real setTimeout backoff between attempts, then succeeds', async () => {
    // capture the post-response work so the test can await it (immediateAfterResponseHook fire-and-forgets).
    let captured!: Promise<void>;
    const after: AfterResponseHook = (work) => {
      captured = work();
    };
    let calls = 0;
    const render = async (): Promise<BuildOutcome> => {
      calls++;
      if (calls < 2) throw new Error('transient');
      return { state: 'live', tier: 1 };
    };
    const onComplete = vi.fn();
    // NO `sleep` dep => the DEFAULT realSleep (real timer) is used; backoffMs:1 keeps it fast.
    const driver = new WaitUntilDriver({ after, retry: { maxAttempts: 2, backoffMs: 1 }, observer: { onComplete } });

    await driver.submit(liveStep(render));
    await captured;

    expect(calls).toBe(2); // it retried after a REAL backoff sleep
    expect(onComplete).toHaveBeenCalledWith(expect.anything(), { state: 'live', tier: 1 }, 2);
  });
});

// ── local-durable-driver.ts realSleep DEFAULT + edge arms ─────────────────────

describe('LocalDurableDriver — DEFAULT realSleep + record edge arms', () => {
  it('uses the DEFAULT realSleep backoff on a retry (no injected sleep)', async () => {
    let calls = 0;
    const render = async (): Promise<BuildOutcome> => {
      calls++;
      if (calls < 2) throw new Error('transient');
      return { state: 'live', tier: 1 };
    };
    const onComplete = vi.fn();
    // NO `sleep` dep => DEFAULT realSleep; backoffMs:1 keeps it deterministic+fast.
    const driver = new LocalDurableDriver({ retry: { maxAttempts: 2, backoffMs: 1 }, observer: { onComplete } });

    await driver.submit(liveStep(render));
    await driver.whenIdle();

    expect(calls).toBe(2); // retried after a REAL backoff sleep
    expect(onComplete).toHaveBeenCalledWith(expect.anything(), { state: 'live', tier: 1 }, 2);
  });

  it('falls back to the route as the persisted intent when the step omits one (stepIntent arm)', async () => {
    // a hand-built step (not via makeBuildStep) with NO `intent` field — intent ?? route fallback.
    const writes: string[] = [];
    const inner = new InMemoryStepStore();
    const store: StepStore = {
      async put(s) {
        writes.push(s.intent);
        await inner.put(s);
      },
      get: (id) => inner.get(id),
      unfinished: () => inner.unfinished(),
      delete: (id) => inner.delete(id),
      all: () => inner.all(),
    };
    const bareStep: BuildStep = {
      route: '/bare',
      key: { route: '/bare', kitVersion: 'k1', dataVersion: 'dv1' },
      build: async () => ({ state: 'live', tier: 1 }),
      // no `intent`
    };
    const driver = new LocalDurableDriver({ store });
    await driver.submit(bareStep);
    await driver.whenIdle();

    // the persisted record's intent fell back to the route
    expect(writes).toContain('/bare');
  });

  it('mark() is a no-op when the record was deleted underneath it (the !record race guard)', async () => {
    // A store whose get() returns undefined for the running-mark lookup simulates the record being
    // pruned by a concurrent finish between enqueue and the lifecycle mark. drive() must not throw.
    const real = new InMemoryStepStore();
    let getCount = 0;
    const store: StepStore = {
      put: (s) => real.put(s),
      async get(id) {
        getCount++;
        // first get() inside drive() (the `existing` lookup) returns undefined too (no prior record),
        // and the subsequent mark() get() also sees nothing -> exercises the `if (!record) return` arm.
        return undefined;
      },
      unfinished: () => real.unfinished(),
      delete: (id) => real.delete(id),
      all: () => real.all(),
    };
    const driver = new LocalDurableDriver({ store });
    // build succeeds; the only point under test is that the missing-record mark path is safe.
    await expect(
      driver.submit(liveStep(async () => ({ state: 'live', tier: 1 }))),
    ).resolves.toBeUndefined();
    await driver.whenIdle();
    expect(getCount).toBeGreaterThan(0);
  });
});
