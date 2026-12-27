/**
 * The creds-free LOCAL durable-job driver (030, §60, FR-005/FR-006/D3).
 *
 * Exercises the REAL local-worker default: `LocalDurableDriver` persists each enqueued step to a
 * swappable `StepStore`, runs its idempotent `build()` with bounded retry off the request path, and
 * re-drives the unfinished set on `resume()` — so it honestly reports `durable:true` (and
 * `survivesDeploy` per the store). This is the credential-free counterpart to the degraded
 * `WaitUntilDriver`: it survives the request and resumes after a crash/redeploy, with NO external
 * service or secret. The per-target durable-WORKFLOW drivers stay interface-gated seams.
 *
 * Every external (the render pipeline, the step store, the clock/sleep) is an in-process fake. No
 * platform SDK, no live infra.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  LocalDurableDriver,
  InMemoryStepStore,
  createLocalDurableBackgroundBuild,
  persistedStepId,
  makeStepRehydrator,
  makeBuildStep,
  BuildSingleFlight,
  enqueueTail,
  buildSiteMap,
  bootstrapSignal,
  BackgroundBuildAdapter,
} from '../src/index.js';
import type {
  BuildKey,
  BuildOutcome,
  BuildStep,
  RenderPipeline,
  StepObserver,
  StepStore,
  PersistedStep,
  StepRehydrator,
  DeclaredRoute,
} from '../src/index.js';

const KEY: BuildKey = { route: '/jobs', kitVersion: 'k1', dataVersion: 'dv1' };

function liveStep(render: () => Promise<BuildOutcome>, key: BuildKey = KEY, intent = 'jobs'): BuildStep {
  const pipeline: RenderPipeline = { render };
  return makeBuildStep({ route: key.route, intent, key, pipeline, singleFlight: new BuildSingleFlight() });
}

/** A small spy store that wraps the in-memory store and records every write for assertions. */
function spyStore(): StepStore & { writes: PersistedStep[] } {
  const inner = new InMemoryStepStore();
  const writes: PersistedStep[] = [];
  return {
    writes,
    async put(s) {
      writes.push({ ...s });
      await inner.put(s);
    },
    get: (id) => inner.get(id),
    unfinished: () => inner.unfinished(),
    delete: (id) => inner.delete(id),
    all: () => inner.all(),
  };
}

// ── capabilities — durable, honest about cross-restart per the store (D3) ─────

describe('LocalDurableDriver — capabilities are honest (durable, survivesDeploy per store) (D3)', () => {
  it('reports durable:true and (default in-memory store) survivesDeploy:false', () => {
    const driver = new LocalDurableDriver();
    expect(driver.capabilities).toEqual({ durable: true, survivesDeploy: false });
  });

  it('a persisted store (file/KV) flips survivesDeploy:true — never overstated', () => {
    const driver = new LocalDurableDriver({ survivesDeploy: true });
    expect(driver.capabilities).toEqual({ durable: true, survivesDeploy: true });
  });

  it('the adapter surfaces the local-durable capabilities on the BackgroundBuild seam', () => {
    const bg = createLocalDurableBackgroundBuild({ survivesDeploy: true });
    expect(bg.capabilities).toEqual({ durable: true, survivesDeploy: true });
  });
});

// ── submit runs the step off the request path + persists the lifecycle (FR-005) ──

describe('LocalDurableDriver — submit runs off the request path and records the lifecycle (FR-005)', () => {
  it('submit() persists the step and resolves before the build completes; the build runs in the worker', async () => {
    const store = new InMemoryStepStore();
    let resolveBuild!: () => void;
    const gate = new Promise<void>((r) => {
      resolveBuild = r;
    });
    const render = vi.fn(async (): Promise<BuildOutcome> => {
      await gate; // hold the build open so we can observe the persisted pending/running record
      return { state: 'live', tier: 1 };
    });
    const driver = new LocalDurableDriver({ store });

    await driver.submit(liveStep(render));

    // persisted + handed off: the record exists and the build is in flight, not awaited by submit.
    const persisted = await store.get(persistedStepId(liveStep(render)));
    expect(persisted).toBeDefined();
    expect(['pending', 'running']).toContain(persisted!.status);

    resolveBuild();
    await driver.whenIdle();
  });

  it('records terminal success to the observer and prunes the ledger (no record leak)', async () => {
    const store = new InMemoryStepStore();
    const onComplete = vi.fn();
    const observer: StepObserver = { onComplete };
    const driver = new LocalDurableDriver({ store, observer });
    const outcome: BuildOutcome = { state: 'live', tier: 3 };

    await driver.submit(liveStep(async () => outcome));
    await driver.whenIdle();

    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ route: '/jobs' }), outcome, 1);
    expect(await store.all()).toEqual([]); // terminal record pruned — store stays bounded
  });

  it('persists intent so the record can be rehydrated from data later (FR-005)', async () => {
    const store = spyStore();
    const driver = new LocalDurableDriver({ store });
    await driver.submit(liveStep(async () => ({ state: 'live', tier: 1 }), KEY, 'jobs board'));
    await driver.whenIdle();
    expect(store.writes.some((w) => w.intent === 'jobs board')).toBe(true);
  });

  it('whenIdle drains the in-flight tail before resolving (graceful shutdown)', async () => {
    const driver = new LocalDurableDriver();
    let done = false;
    await driver.submit(liveStep(async () => {
      await Promise.resolve();
      done = true;
      return { state: 'live', tier: 1 };
    }));
    await driver.whenIdle();
    expect(done).toBe(true);
  });
});

// ── bounded retry (FR-005/FR-011) ─────────────────────────────────────────────

describe('LocalDurableDriver — bounded retry; failing step retried then abandoned (FR-005/FR-011)', () => {
  it('retries a failing build up to maxAttempts, then succeeds without poisoning the tail', async () => {
    let calls = 0;
    const render = vi.fn(async (): Promise<BuildOutcome> => {
      calls++;
      if (calls < 2) throw new Error('transient');
      return { state: 'live', tier: 1 };
    });
    const onComplete = vi.fn();
    const driver = new LocalDurableDriver({ retry: { maxAttempts: 3 }, observer: { onComplete } });

    await driver.submit(liveStep(render));
    await driver.whenIdle();

    expect(render).toHaveBeenCalledTimes(2);
    expect(onComplete).toHaveBeenCalledWith(expect.anything(), { state: 'live', tier: 1 }, 2);
  });

  it('abandons the step (onAbandon) when the bounded budget is exhausted — never throws into the host', async () => {
    const store = new InMemoryStepStore();
    const render = vi.fn(async (): Promise<BuildOutcome> => {
      throw new Error('permanent');
    });
    const onAbandon = vi.fn();
    const driver = new LocalDurableDriver({ store, retry: { maxAttempts: 2 }, observer: { onAbandon } });

    await driver.submit(liveStep(render));
    await driver.whenIdle();

    expect(render).toHaveBeenCalledTimes(2);
    expect(onAbandon).toHaveBeenCalledOnce();
    expect(onAbandon).toHaveBeenCalledWith(expect.anything(), expect.any(Error), 2);
    expect(await store.all()).toEqual([]); // abandoned record pruned too — bounded
  });

  it('waits the backoff between retries via the injected sleep (deterministic)', async () => {
    const sleep = vi.fn(async () => {});
    let calls = 0;
    const render = async (): Promise<BuildOutcome> => {
      calls++;
      if (calls < 2) throw new Error('transient');
      return { state: 'live', tier: 1 };
    };
    const driver = new LocalDurableDriver({ retry: { maxAttempts: 2, backoffMs: 50 }, sleep });

    await driver.submit(liveStep(render));
    await driver.whenIdle();

    expect(sleep).toHaveBeenCalledWith(50);
  });
});

// ── resume — re-drives the unfinished set (the REAL durability win, FR-005) ────

describe('LocalDurableDriver — resume re-drives unfinished steps (cross-crash/redeploy, FR-005)', () => {
  it('re-drives a step left unfinished in the store (in-process recovery via the live closure)', async () => {
    const store = new InMemoryStepStore();
    // simulate a crash: a record was persisted as `running` but never finished (no live closure run).
    const id = persistedStepId(liveStep(async () => ({ state: 'live', tier: 1 })));
    const now = new Date().toISOString();
    await store.put({
      id,
      route: KEY.route,
      intent: 'jobs',
      key: KEY,
      status: 'running',
      attempts: 1,
      enqueuedAt: now,
      updatedAt: now,
    });

    const built: string[] = [];
    const pipeline: RenderPipeline = {
      async render({ route }) {
        built.push(route);
        return { state: 'live', tier: 1 };
      },
    };
    // a rehydrator rebuilds the build from the persisted record (cross-restart, no live closure).
    const rehydrate: StepRehydrator = makeStepRehydrator({ pipeline, singleFlight: new BuildSingleFlight() });
    const driver = new LocalDurableDriver({ store, rehydrate });

    await driver.resume();

    expect(built).toEqual(['/jobs']); // the unfinished step was re-driven from data
    expect(await store.all()).toEqual([]); // and is now terminal + pruned
  });

  it('resume continues counting attempts (a step retried once before crash gets only its remaining budget)', async () => {
    const store = new InMemoryStepStore();
    const id = persistedStepId(liveStep(async () => ({ state: 'live', tier: 1 })));
    const now = new Date().toISOString();
    // one attempt already spent before the crash; budget is 2 ⇒ exactly one more on resume.
    await store.put({
      id, route: KEY.route, intent: 'jobs', key: KEY, status: 'running', attempts: 1, enqueuedAt: now, updatedAt: now,
    });
    const render = vi.fn(async (): Promise<BuildOutcome> => {
      throw new Error('still failing');
    });
    const rehydrate: StepRehydrator = () => liveStep(render);
    const onAbandon = vi.fn();
    const driver = new LocalDurableDriver({ store, rehydrate, retry: { maxAttempts: 2 }, observer: { onAbandon } });

    await driver.resume();

    expect(render).toHaveBeenCalledTimes(1); // only the remaining attempt, not a fresh budget
    expect(onAbandon).toHaveBeenCalledWith(expect.anything(), expect.any(Error), 2);
  });

  it('a record with no live closure and no rehydrator is left for the operator (not lost, not crashed)', async () => {
    const store = new InMemoryStepStore();
    const id = persistedStepId(liveStep(async () => ({ state: 'live', tier: 1 })));
    const now = new Date().toISOString();
    await store.put({
      id, route: KEY.route, intent: 'jobs', key: KEY, status: 'pending', attempts: 0, enqueuedAt: now, updatedAt: now,
    });
    const driver = new LocalDurableDriver({ store }); // no rehydrator, no prior submit

    await expect(driver.resume()).resolves.toBeUndefined();
    expect((await store.all()).map((s) => s.id)).toEqual([id]); // still there, awaiting a rehydrator
  });

  it('an empty store resume is a clean no-op', async () => {
    const driver = new LocalDurableDriver();
    await expect(driver.resume()).resolves.toBeUndefined();
  });
});

// ── idempotent replay safety (FR-014) ─────────────────────────────────────────

describe('LocalDurableDriver — replay is safe because the build is idempotent on the cache key (FR-014)', () => {
  it('a single-flight shared across submit + resume builds the route at most once per key', async () => {
    const store = new InMemoryStepStore();
    const singleFlight = new BuildSingleFlight();
    let builds = 0;
    const pipeline: RenderPipeline = {
      async render({ route }) {
        builds++;
        void route;
        return { state: 'live', tier: 1 };
      },
    };
    const step = makeBuildStep({ route: KEY.route, intent: 'jobs', key: KEY, pipeline, singleFlight });
    const driver = new LocalDurableDriver({ store });

    await driver.submit(step);
    await driver.whenIdle();
    // the first build completed and pruned; a resume now has nothing unfinished to re-run.
    await driver.resume();

    expect(builds).toBe(1);
  });
});

// ── the convenience BackgroundBuild + end-to-end with the orchestrator ─────────

describe('createLocalDurableBackgroundBuild — local-durable BackgroundBuild out of the box', () => {
  it('is a BackgroundBuildAdapter over a LocalDurableDriver (durable seam)', () => {
    const bg = createLocalDurableBackgroundBuild();
    expect(bg).toBeInstanceOf(BackgroundBuildAdapter);
    expect(bg.capabilities.durable).toBe(true);
  });

  it('drives the orchestrator tail end-to-end: enqueueTail → local durable driver → builds run + persist', async () => {
    const ROUTES: DeclaredRoute[] = [
      { path: '/', intent: 'home', nav: true },
      { path: '/jobs', intent: 'jobs board', nav: true },
      { path: '/about', intent: 'about' },
    ];
    const built: string[] = [];
    const pipeline: RenderPipeline = {
      async render({ route }) {
        built.push(route);
        return { state: 'live', tier: 1 };
      },
    };
    const map = buildSiteMap(ROUTES);
    const store = new InMemoryStepStore();
    // build the adapter over an explicit driver so the test can await it to quiescence deterministically.
    const driver = new LocalDurableDriver({ store });
    const bg = new BackgroundBuildAdapter({ driver });

    const tail = await enqueueTail({
      siteMap: map,
      signal: bootstrapSignal(map),
      bg,
      pipeline,
      singleFlight: new BuildSingleFlight(),
      versions: { kitVersion: 'k1', dataVersion: 'dv1' },
    });

    expect(tail.steps.map((s) => s.route).sort()).toEqual(['/about', '/jobs']);
    await driver.whenIdle();
    expect(built.sort()).toEqual(['/about', '/jobs']); // the durable tail ran in the worker
    expect(await store.all()).toEqual([]); // all terminal + pruned — store bounded
  });

  it('resume after the durable tail completed is a clean no-op (everything terminal)', async () => {
    const store = new InMemoryStepStore();
    const driver = new LocalDurableDriver({ store });
    const bg = new BackgroundBuildAdapter({ driver });
    await bg.enqueue(liveStep(async () => ({ state: 'live', tier: 1 })));
    await driver.whenIdle();
    await expect(bg.resume()).resolves.toBeUndefined();
  });
});

// ── InMemoryStepStore — the default persistence backend (creds-free) ──────────

describe('InMemoryStepStore — the default creds-free step ledger', () => {
  it('put/get/delete and unfinished filter the non-terminal set', async () => {
    const store = new InMemoryStepStore();
    const now = new Date().toISOString();
    const mk = (id: string, status: PersistedStep['status']): PersistedStep => ({
      id, route: '/r', intent: 'r', key: { route: '/r', kitVersion: 'k', dataVersion: 'd' }, status, attempts: 0, enqueuedAt: now, updatedAt: now,
    });
    await store.put(mk('a', 'pending'));
    await store.put(mk('b', 'running'));
    await store.put(mk('c', 'done'));

    expect((await store.unfinished()).map((s) => s.id).sort()).toEqual(['a', 'b']);
    expect((await store.get('a'))?.status).toBe('pending');
    await store.delete('a');
    expect(await store.get('a')).toBeUndefined();
    expect((await store.all()).map((s) => s.id).sort()).toEqual(['b', 'c']);
  });

  it('stores copies — external mutation of the returned record cannot corrupt the ledger', async () => {
    const store = new InMemoryStepStore();
    const now = new Date().toISOString();
    const rec: PersistedStep = {
      id: 'x', route: '/r', intent: 'r', key: { route: '/r', kitVersion: 'k', dataVersion: 'd' }, status: 'pending', attempts: 0, enqueuedAt: now, updatedAt: now,
    };
    await store.put(rec);
    rec.status = 'done'; // mutate the caller's copy
    expect((await store.get('x'))?.status).toBe('pending'); // ledger unaffected
    const got = (await store.get('x'))!;
    got.status = 'abandoned'; // mutate the returned copy
    expect((await store.get('x'))?.status).toBe('pending'); // still unaffected
  });
});

// ── helpers ──────────────────────────────────────────────────────────────────

describe('helpers', () => {
  it('persistedStepId is the §8/§10 cache key string', () => {
    expect(persistedStepId(liveStep(async () => ({ state: 'live', tier: 1 })))).toBe('/jobs::k1::dv1');
  });

  it('makeStepRehydrator rebuilds a real BuildStep from a persisted record', async () => {
    const built: string[] = [];
    const pipeline: RenderPipeline = {
      async render({ route, intent }) {
        built.push(`${route}:${intent}`);
        return { state: 'live', tier: 1 };
      },
    };
    const rehydrate = makeStepRehydrator({ pipeline, singleFlight: new BuildSingleFlight() });
    const now = new Date().toISOString();
    const step = rehydrate({
      id: '/jobs::k1::dv1', route: '/jobs', intent: 'jobs board', key: KEY, status: 'pending', attempts: 0, enqueuedAt: now, updatedAt: now,
    });
    expect(step.route).toBe('/jobs');
    expect(step.intent).toBe('jobs board');
    await step.build();
    expect(built).toEqual(['/jobs:jobs board']);
  });
});
