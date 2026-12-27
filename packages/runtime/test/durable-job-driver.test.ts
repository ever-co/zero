/**
 * The durable-job DRIVER seam + the default waitUntil/after-style driver (030, §60, FR-005/FR-006/D3).
 *
 * Exercises the REAL serverless default: the `WaitUntilDriver` runs each enqueued step's idempotent
 * `build()` on the injected after-response hook with bounded retry, and is HONEST about its limits via
 * the capability flags (`durable:false`, `survivesDeploy:false`) — the §60 / research-brief-07 contract
 * for a waitUntil-only host. The `BackgroundBuildAdapter` wires any `DurableJobDriver` up to the
 * `BackgroundBuild` seam the orchestrator enqueues to, and `createDefaultBackgroundBuild` is the
 * out-of-the-box serverless wiring. The per-target durable-workflow / local-worker drivers stay seams.
 *
 * Every external (the after-response hook, the render pipeline) is an in-process fake. No platform SDK.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  WaitUntilDriver,
  BackgroundBuildAdapter,
  createDefaultBackgroundBuild,
  immediateAfterResponseHook,
  stepIdempotencyKey,
  DEFAULT_RETRY_POLICY,
  makeBuildStep,
  BuildSingleFlight,
  enqueueTail,
  buildSiteMap,
  bootstrapSignal,
} from '../src/index.js';
import type {
  AfterResponseHook,
  BuildKey,
  BuildOutcome,
  BuildStep,
  DurableJobDriver,
  RenderPipeline,
  StepObserver,
  DeclaredRoute,
} from '../src/index.js';

const KEY: BuildKey = { route: '/jobs', kitVersion: 'k1', dataVersion: 'dv1' };

/** A deferred hook: capture the work so the test can flush it deterministically (no real waitUntil). */
function deferredHook(): AfterResponseHook & { flush: () => Promise<void>; size: () => number } {
  const queue: Array<() => Promise<void>> = [];
  const hook = ((work: () => Promise<void>) => {
    queue.push(work);
  }) as AfterResponseHook & { flush: () => Promise<void>; size: () => number };
  hook.flush = async () => {
    const pending = queue.splice(0);
    for (const w of pending) await w();
  };
  hook.size = () => queue.length;
  return hook;
}

function liveStep(render: () => Promise<BuildOutcome>): BuildStep {
  const pipeline: RenderPipeline = { render };
  return makeBuildStep({ route: KEY.route, intent: 'jobs', key: KEY, pipeline, singleFlight: new BuildSingleFlight() });
}

// ── capabilities — honest, never silent (D3) ─────────────────────────────────

describe('WaitUntilDriver — capabilities are honest about the degraded tail (D3)', () => {
  it('a waitUntil-only driver reports durable:false and survivesDeploy:false', () => {
    const driver = new WaitUntilDriver();
    expect(driver.capabilities).toEqual({ durable: false, survivesDeploy: false });
  });

  it('the adapter surfaces the driver capabilities on the BackgroundBuild seam (never overstated)', () => {
    const durableDriver: DurableJobDriver = {
      capabilities: { durable: true, survivesDeploy: true },
      submit: async () => {},
      resume: async () => {},
    };
    const bg = new BackgroundBuildAdapter({ driver: durableDriver });
    expect(bg.capabilities).toEqual({ durable: true, survivesDeploy: true });
  });
});

// ── submit runs the step on the after-response hook, never on the request path (FR-005) ──

describe('WaitUntilDriver — submit hands off to the after-response hook (FR-005)', () => {
  it('submit() resolves WITHOUT awaiting the build; the build runs only when the hook flushes', async () => {
    const after = deferredHook();
    const render = vi.fn(async (): Promise<BuildOutcome> => ({ state: 'live', tier: 1 }));
    const driver = new WaitUntilDriver({ after });

    await driver.submit(liveStep(render));

    // handed off — not held in the request: the build has NOT run yet.
    expect(render).not.toHaveBeenCalled();
    expect(after.size()).toBe(1);

    await after.flush(); // the platform runs the post-response work
    expect(render).toHaveBeenCalledOnce();
  });

  it('reports the terminal outcome to the observer (telemetry / console build state)', async () => {
    const after = deferredHook();
    const onComplete = vi.fn();
    const observer: StepObserver = { onComplete };
    const driver = new WaitUntilDriver({ after, observer });
    const outcome: BuildOutcome = { state: 'live', tier: 3 };

    await driver.submit(liveStep(async () => outcome));
    await after.flush();

    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ route: '/jobs' }), outcome, 1);
  });
});

// ── bounded retry (FR-005) ────────────────────────────────────────────────────

describe('WaitUntilDriver — bounded retry; a failing step is retried then abandoned (FR-005/FR-011)', () => {
  it('retries a failing build up to maxAttempts, then succeeds without poisoning the tail', async () => {
    const after = deferredHook();
    let calls = 0;
    const render = vi.fn(async (): Promise<BuildOutcome> => {
      calls++;
      if (calls < 2) throw new Error('transient');
      return { state: 'live', tier: 1 };
    });
    const onComplete = vi.fn();
    const driver = new WaitUntilDriver({ after, retry: { maxAttempts: 3 }, observer: { onComplete } });

    await driver.submit(liveStep(render));
    await after.flush();

    expect(render).toHaveBeenCalledTimes(2); // failed once, succeeded on the retry
    expect(onComplete).toHaveBeenCalledWith(expect.anything(), { state: 'live', tier: 1 }, 2);
  });

  it('abandons the step (onAbandon) when the bounded budget is exhausted — never throws into the host', async () => {
    const after = deferredHook();
    const render = vi.fn(async (): Promise<BuildOutcome> => {
      throw new Error('permanent');
    });
    const onAbandon = vi.fn();
    const driver = new WaitUntilDriver({ after, retry: { maxAttempts: 2 }, observer: { onAbandon } });

    await driver.submit(liveStep(render));
    await expect(after.flush()).resolves.toBeUndefined(); // the host hook never sees the throw

    expect(render).toHaveBeenCalledTimes(2); // exhausted the budget
    expect(onAbandon).toHaveBeenCalledOnce();
    expect(onAbandon).toHaveBeenCalledWith(expect.anything(), expect.any(Error), 2);
  });

  it('waits the backoff between retries via the injected sleep (deterministic)', async () => {
    const after = deferredHook();
    const sleep = vi.fn(async () => {});
    let calls = 0;
    const render = async (): Promise<BuildOutcome> => {
      calls++;
      if (calls < 2) throw new Error('transient');
      return { state: 'live', tier: 1 };
    };
    const driver = new WaitUntilDriver({ after, retry: { maxAttempts: 2, backoffMs: 50 }, sleep });

    await driver.submit(liveStep(render));
    await after.flush();

    expect(sleep).toHaveBeenCalledWith(50);
  });
});

// ── resume — no-op for the non-durable default (D3) ────────────────────────────

describe('WaitUntilDriver — resume is a no-op for the non-durable default (D3)', () => {
  it('resume() does nothing (nothing persisted to replay; survivesDeploy is false)', async () => {
    const driver = new WaitUntilDriver();
    await expect(driver.resume()).resolves.toBeUndefined();
  });
});

// ── the adapter realizes BackgroundBuild (FR-004/FR-005/FR-006) ────────────────

describe('BackgroundBuildAdapter — realizes the BackgroundBuild seam over a driver (FR-004/005/006)', () => {
  it('runShortWork rides the after-response hook directly (short work, FR-004)', async () => {
    const after = deferredHook();
    const bg = new BackgroundBuildAdapter({ driver: new WaitUntilDriver({ after }), after });
    const work = vi.fn(async () => {});

    bg.runShortWork(work);
    expect(work).not.toHaveBeenCalled(); // post-response, not on the request path
    expect(after.size()).toBe(1);
    await after.flush();
    expect(work).toHaveBeenCalledOnce();
  });

  it('enqueue delegates to the driver (the durable tail is handed off, FR-005)', async () => {
    const submit = vi.fn(async () => {});
    const driver: DurableJobDriver = { capabilities: { durable: true, survivesDeploy: true }, submit, resume: async () => {} };
    const bg = new BackgroundBuildAdapter({ driver });
    const step = liveStep(async () => ({ state: 'live', tier: 1 }));

    await bg.enqueue(step);
    expect(submit).toHaveBeenCalledWith(step);
  });

  it('resume delegates to the driver (durable drivers re-drive unfinished steps, FR-005)', async () => {
    const resume = vi.fn(async () => {});
    const driver: DurableJobDriver = { capabilities: { durable: true, survivesDeploy: true }, submit: async () => {}, resume };
    const bg = new BackgroundBuildAdapter({ driver });
    await bg.resume();
    expect(resume).toHaveBeenCalledOnce();
  });
});

// ── createDefaultBackgroundBuild — the serverless out-of-the-box wiring ────────

describe('createDefaultBackgroundBuild — the serverless default (FR-006)', () => {
  it('builds a non-durable BackgroundBuild whose enqueued steps run on the after-response hook', async () => {
    const after = deferredHook();
    const render = vi.fn(async (): Promise<BuildOutcome> => ({ state: 'live', tier: 1 }));
    const bg = createDefaultBackgroundBuild({ after });

    expect(bg.capabilities).toEqual({ durable: false, survivesDeploy: false });

    await bg.enqueue(liveStep(render));
    expect(render).not.toHaveBeenCalled(); // not awaited on the response path
    await after.flush();
    expect(render).toHaveBeenCalledOnce();
  });

  it('drives the orchestrator tail end-to-end: enqueueTail → default driver → builds run post-response', async () => {
    const after = deferredHook();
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
    const bg = createDefaultBackgroundBuild({ after });

    const tail = await enqueueTail({
      siteMap: map,
      signal: bootstrapSignal(map),
      bg,
      pipeline,
      singleFlight: new BuildSingleFlight(),
      versions: { kitVersion: 'k1', dataVersion: 'dv1' },
    });

    // the tail was enqueued (non-home routes) but NOT built yet — handed to the driver (FR-002/005).
    expect(tail.steps.map((s) => s.route).sort()).toEqual(['/about', '/jobs']);
    expect(built).toEqual([]);

    await after.flush(); // the post-response durable tail now runs
    expect(built.sort()).toEqual(['/about', '/jobs']);
  });
});

// ── helpers ────────────────────────────────────────────────────────────────

describe('helpers', () => {
  it('immediateAfterResponseHook runs work async and swallows rejections (never throws into response)', async () => {
    const ran = vi.fn();
    immediateAfterResponseHook(async () => {
      ran();
    });
    immediateAfterResponseHook(async () => {
      throw new Error('non-fatal post-response failure');
    });
    await Promise.resolve(); // let the microtasks settle
    await Promise.resolve();
    expect(ran).toHaveBeenCalledOnce();
  });

  it('DEFAULT_RETRY_POLICY is one retry (two attempts)', () => {
    expect(DEFAULT_RETRY_POLICY).toEqual({ maxAttempts: 2 });
  });

  it('stepIdempotencyKey is the §8/§10 cache key string', () => {
    const step = liveStep(async () => ({ state: 'live', tier: 1 }));
    expect(stepIdempotencyKey(step)).toBe('/jobs::k1::dv1');
  });
});
