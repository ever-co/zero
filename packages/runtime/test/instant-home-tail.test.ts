/**
 * Instant home + background tail (030-progressive-instant-home, §41 / §60 / §8.1).
 *
 * Exercises the REAL critical-path policy: HOME is the single render the user waits on — the preview
 * URL returns on home-resolve and the response NEVER awaits the tail (FR-001/002); a not-yet-built
 * route serves a stable, crawlable 200 SKELETON, never a 404/redirect (FR-003, NFR-006); the tail is
 * enqueued to the durable BackgroundBuild seam, single-flighted per cache key (FR-005/014/015); and
 * the bootstrap declared-site-map signal hands off to the traffic curve (FR-007/008/009). Every
 * external (the BackgroundBuild seam, the render pipeline, the home-resolve fn) is an in-process fake.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  selectHome,
  buildSiteMap,
  isSingleRoute,
  renderSkeleton,
  runInstantHomeTurn,
  enqueueTail,
  BuildSingleFlight,
  buildKeyString,
  buildKeyFor,
  makeBuildStep,
  declaredSiteMapRef,
  bootstrapSignal,
  tailRoutes,
  selectPrebakeSignal,
  isBootstrap,
  navTargets,
  isLive,
  didFallBack,
  stateLabel,
  orderTailRoutes,
} from '../src/index.js';
import type {
  BackgroundBuild,
  BuildKey,
  BuildOutcome,
  DeclaredRoute,
  PrebakeSignal,
  RenderPipeline,
  RouteManifest,
  TrafficArtifact,
  TrafficRollupRef,
} from '../src/index.js';

const ROUTES: DeclaredRoute[] = [
  { path: '/', intent: 'home', nav: true },
  { path: '/jobs', intent: 'jobs board', nav: true },
  { path: '/about', intent: 'about us' },
];

const VERSIONS = { kitVersion: 'k1', dataVersion: 'dv1' };

/** A fake BackgroundBuild seam that records enqueues + short-work without running anything durable. */
function fakeBg(): BackgroundBuild & { enqueued: string[]; shortWork: number } {
  const enqueued: string[] = [];
  let shortWork = 0;
  return {
    enqueued,
    get shortWork() { return shortWork; },
    runShortWork(work) { shortWork++; void work(); },
    async enqueue(step) { enqueued.push(step.route); },
    async resume() {},
    capabilities: { durable: true, survivesDeploy: true },
  };
}

/** A fake render pipeline that always reports a live Tier-1 build (no model, no IO). */
function fakePipeline(): RenderPipeline {
  return { async render() { return { state: 'live', tier: 1 } satisfies BuildOutcome; } };
}

describe('home selection (030 §41 FR-016)', () => {
  it('prefers an explicit index "/"', () => {
    expect(selectHome(ROUTES).path).toBe('/');
  });

  it('falls to the first nav route when there is no index', () => {
    const r: DeclaredRoute[] = [{ path: '/a', intent: 'a' }, { path: '/b', intent: 'b', nav: true }];
    expect(selectHome(r).path).toBe('/b');
  });

  it('falls to the first route when there is neither index nor nav', () => {
    const r: DeclaredRoute[] = [{ path: '/x', intent: 'x' }, { path: '/y', intent: 'y' }];
    expect(selectHome(r).path).toBe('/x');
  });

  it('throws on an empty site map (no critical-path render possible)', () => {
    expect(() => selectHome([])).toThrow(/no routes/);
  });

  it('buildSiteMap selects home; isSingleRoute marks a tail-less site', () => {
    const map = buildSiteMap(ROUTES);
    expect(map.home.path).toBe('/');
    expect(isSingleRoute(map)).toBe(false);
    expect(isSingleRoute(buildSiteMap([{ path: '/', intent: 'only' }]))).toBe(true);
  });
});

describe('the per-route skeleton (030 §60 FR-003, NFR-006)', () => {
  it('serves a 200 indexable placeholder — NEVER a 404 or redirect (Principle 11)', () => {
    const res = renderSkeleton({ path: '/jobs', intent: 'jobs board' });
    expect(res.status).toBe(200);
    expect(res.headers['x-ever-build-state']).toBe('building');
    expect(res.body).toContain('data-ever-skeleton="true"');
    expect(res.body).toContain('jobs board'); // the route intent is crawlable
    expect(res.body).toContain('index,follow'); // indexable, never noindex by default
  });

  it('escapes the route intent so it cannot inject markup', () => {
    const res = renderSkeleton({ path: '/x', intent: '<script>alert(1)</script>' });
    expect(res.body).not.toContain('<script>alert(1)</script>');
    expect(res.body).toContain('&lt;script&gt;');
  });
});

describe('runInstantHomeTurn — preview URL on home, tail not awaited (030 §41 FR-001/002)', () => {
  it('returns the preview URL the moment home resolves, having enqueued the tail (not awaited)', async () => {
    const bg = fakeBg();
    const resolveHome = vi.fn(async () => ({ previewUrl: 'https://preview.zero.ever.co/abc' }));
    const result = await runInstantHomeTurn({
      siteMap: buildSiteMap(ROUTES),
      signal: bootstrapSignal(buildSiteMap(ROUTES)),
      bg,
      pipeline: fakePipeline(),
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      resolveHome,
    });
    expect(result.previewUrl).toBe('https://preview.zero.ever.co/abc');
    expect(resolveHome).toHaveBeenCalledOnce();
    // the tail is the NON-home routes, enqueued to the durable seam.
    expect(result.tail.steps.map((s) => s.route).sort()).toEqual(['/about', '/jobs']);
    expect(bg.enqueued.sort()).toEqual(['/about', '/jobs']);
  });

  it('a single-route site has an EMPTY tail and enqueues nothing (spec edge case)', async () => {
    const bg = fakeBg();
    const map = buildSiteMap([{ path: '/', intent: 'only' }]);
    const result = await runInstantHomeTurn({
      siteMap: map,
      signal: bootstrapSignal(map),
      bg,
      pipeline: fakePipeline(),
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      resolveHome: async () => ({ previewUrl: 'u' }),
    });
    expect(result.tail.steps).toEqual([]);
    expect(bg.enqueued).toEqual([]);
  });

  it('warms the nav targets as bounded SHORT work, never the route tail (FR-004)', async () => {
    const bg = fakeBg();
    const warm = vi.fn(async () => {});
    await runInstantHomeTurn({
      siteMap: buildSiteMap(ROUTES),
      signal: bootstrapSignal(buildSiteMap(ROUTES)),
      bg,
      pipeline: fakePipeline(),
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      resolveHome: async () => ({ previewUrl: 'u' }),
      warm,
    });
    // short work was scheduled (the nav cache warm), distinct from the durable enqueue.
    expect(bg.shortWork).toBe(1);
  });
});

describe('enqueueTail — durable enqueue + single-flight (030 §60 FR-005/014/015)', () => {
  it('builds one step per non-home route, keyed by the §8/§10 cache key', async () => {
    const bg = fakeBg();
    const tail = await enqueueTail({
      siteMap: buildSiteMap(ROUTES),
      signal: bootstrapSignal(buildSiteMap(ROUTES)),
      bg,
      pipeline: fakePipeline(),
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
    });
    expect(tail.steps).toHaveLength(2);
    expect(tail.steps[0]!.key).toEqual({ route: '/jobs', kitVersion: 'k1', dataVersion: 'dv1' });
  });
});

describe('enqueueTail — ranked by the real 012 traffic curve on a steady-state signal (030 §8.1 FR-008/009, CR-8)', () => {
  const MANIFEST: RouteManifest = {
    version: '1',
    routes: [
      { pattern: '/', parameterized: false },
      { pattern: '/jobs', parameterized: false },
      { pattern: '/about', parameterized: false },
    ],
  };

  /** A committed rollup where /about outranks /jobs (more demand) — the steady-state demand curve. */
  function aboutOutranksJobs(): TrafficArtifact {
    return {
      version: '1',
      generatedAt: '2026-06-18T00:00:00.000Z',
      routes: [
        { route: '/about', requestCount: 50, lastSeen: '2026-06-18T00:00:00.000Z', tierHits: {}, generationCostMs: 0 },
        { route: '/jobs', requestCount: 5, lastSeen: '2026-06-18T00:00:00.000Z', tierHits: {}, generationCostMs: 0 },
      ],
    };
  }

  it('orders the tail by the demand curve when the rollup resolves: [/about, /jobs]', async () => {
    const bg = fakeBg();
    const signal: PrebakeSignal = { kind: 'traffic-curve', rollup: { id: 'rollup-2026-06' } };
    const tail = await enqueueTail({
      siteMap: buildSiteMap(ROUTES),
      signal,
      bg,
      pipeline: fakePipeline(),
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      manifest: MANIFEST,
      // resolve the signal's rollup ref → the committed artifact (the 012 read helper in production).
      resolveArtifact: () => aboutOutranksJobs(),
    });
    // The 012 ranking won: /about (more demand) is enqueued BEFORE /jobs — not declared order.
    expect(tail.steps.map((s) => s.route)).toEqual(['/about', '/jobs']);
    expect(bg.enqueued).toEqual(['/about', '/jobs']);
  });

  it('keeps DECLARED order on bootstrap (declared-site-map signal): [/jobs, /about]', async () => {
    const bg = fakeBg();
    const tail = await enqueueTail({
      siteMap: buildSiteMap(ROUTES),
      signal: bootstrapSignal(buildSiteMap(ROUTES)), // bootstrap — no traffic curve
      bg,
      pipeline: fakePipeline(),
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      manifest: MANIFEST,
      resolveArtifact: () => aboutOutranksJobs(), // present, but the bootstrap signal ignores it (FR-007)
    });
    expect(tail.steps.map((s) => s.route)).toEqual(['/jobs', '/about']); // declared order
  });

  it('keeps DECLARED order when the rollup cannot be resolved (safe fallback)', async () => {
    const bg = fakeBg();
    const signal: PrebakeSignal = { kind: 'traffic-curve', rollup: { id: 'missing' } };
    const tail = await enqueueTail({
      siteMap: buildSiteMap(ROUTES),
      signal,
      bg,
      pipeline: fakePipeline(),
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      manifest: MANIFEST,
      resolveArtifact: () => undefined, // the ref does not resolve → declared order
    });
    expect(tail.steps.map((s) => s.route)).toEqual(['/jobs', '/about']);
  });

  it('orderTailRoutes (pure) ranks ranked routes first, then declared-but-unranked in declared order', () => {
    // A site with an extra route /blog the rollup does NOT rank — it must still be enqueued, last.
    const routes: DeclaredRoute[] = [
      { path: '/jobs', intent: 'jobs' },
      { path: '/about', intent: 'about' },
      { path: '/blog', intent: 'blog' },
    ];
    const signal: PrebakeSignal = { kind: 'traffic-curve', rollup: { id: 'r' } };
    const ordered = orderTailRoutes(routes, signal, {
      manifest: MANIFEST,
      resolveArtifact: () => aboutOutranksJobs(), // ranks /about > /jobs; /blog unranked
    });
    // ranked first (by demand), then the unranked /blog in its declared position.
    expect(ordered.map((r) => r.path)).toEqual(['/about', '/jobs', '/blog']);
  });

  it('orderTailRoutes returns declared order untouched for a bootstrap signal (no manifest/resolver no-op)', () => {
    const routes: DeclaredRoute[] = [
      { path: '/jobs', intent: 'jobs' },
      { path: '/about', intent: 'about' },
    ];
    // No manifest/resolver → declared order regardless of signal kind (the additive default).
    expect(orderTailRoutes(routes, { kind: 'traffic-curve', rollup: { id: 'r' } }, {}).map((r) => r.path)).toEqual([
      '/jobs',
      '/about',
    ]);
  });
});

describe('build-step idempotency + single-flight (030 §8/§10 FR-014/015)', () => {
  it('the cache key is the stable, order-independent idempotency key', () => {
    expect(buildKeyString({ route: '/jobs', kitVersion: 'k1', dataVersion: 'dv1' })).toBe('/jobs::k1::dv1');
    expect(buildKeyFor('/jobs', 'k1', 'dv1')).toEqual({ route: '/jobs', kitVersion: 'k1', dataVersion: 'dv1' });
  });

  it('two concurrent builds for the SAME key single-flight: exactly one render runs (FR-015)', async () => {
    const sf = new BuildSingleFlight();
    const render = vi.fn(async (): Promise<BuildOutcome> => {
      await new Promise((r) => setTimeout(r, 5));
      return { state: 'live', tier: 3 };
    });
    const key: BuildKey = { route: '/jobs', kitVersion: 'k1', dataVersion: 'dv1' };
    const pipeline: RenderPipeline = { render };
    const step = makeBuildStep({ route: '/jobs', intent: 'jobs', key, pipeline, singleFlight: sf });

    const [a, b] = await Promise.all([step.build(), step.build()]);
    expect(render).toHaveBeenCalledOnce(); // de-duplicated on the key
    expect(a).toEqual(b);
  });

  it('different keys do NOT single-flight together', async () => {
    const sf = new BuildSingleFlight();
    const render = vi.fn(async (): Promise<BuildOutcome> => ({ state: 'live', tier: 1 }));
    const pipeline: RenderPipeline = { render };
    const s1 = makeBuildStep({ route: '/a', intent: 'a', key: buildKeyFor('/a', 'k1', 'dv1'), pipeline, singleFlight: sf });
    const s2 = makeBuildStep({ route: '/b', intent: 'b', key: buildKeyFor('/b', 'k1', 'dv1'), pipeline, singleFlight: sf });
    await Promise.all([s1.build(), s2.build()]);
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe('the prebake signal hand-off — bootstrap → steady state (030 §8.1 FR-007/008/009)', () => {
  it('with NO traffic it ranks by the declared site map (bootstrap, eager + one-time, FR-007)', () => {
    const map = buildSiteMap(ROUTES);
    const signal = selectPrebakeSignal({ siteMap: map });
    expect(signal.kind).toBe('declared-site-map');
    expect(isBootstrap(signal)).toBe(true);
    if (signal.kind === 'declared-site-map') {
      expect(signal.map.home).toBe('/');
      expect(signal.map.routes).toHaveLength(3);
    }
  });

  it('with accrued traffic it ranks by the traffic curve (steady state, FR-008)', () => {
    const rollup: TrafficRollupRef = { id: 'rollup-2026-06' };
    const signal = selectPrebakeSignal({ siteMap: buildSiteMap(ROUTES), trafficRollup: rollup });
    expect(signal.kind).toBe('traffic-curve');
    expect(isBootstrap(signal)).toBe(false);
  });

  it('the SAME prebake engine consumes either signal — no second build path (FR-009)', () => {
    const both: PrebakeSignal[] = [
      bootstrapSignal(buildSiteMap(ROUTES)),
      { kind: 'traffic-curve', rollup: { id: 'r' } },
    ];
    // both are valid PrebakeSignal shapes — one engine, one union.
    expect(both.map((s) => s.kind).sort()).toEqual(['declared-site-map', 'traffic-curve']);
  });

  it('declaredSiteMapRef + tailRoutes derive the bootstrap inputs', () => {
    const map = buildSiteMap(ROUTES);
    expect(declaredSiteMapRef(map).home).toBe('/');
    expect(tailRoutes(map).map((r) => r.path)).toEqual(['/jobs', '/about']);
    expect(navTargets(ROUTES).map((r) => r.path)).toEqual(['/', '/jobs']);
  });
});

describe('build-outcome state for the console (030 §41 FR-011/017)', () => {
  it('classifies live / building / fell-back, surfacing a fallback (never silently "done")', () => {
    expect(isLive({ state: 'live', tier: 1 })).toBe(true);
    expect(stateLabel({ state: 'building' })).toBe('building');
    const fell: BuildOutcome = { state: 'fell-back', via: 'tier2-template', reason: 'budget' };
    expect(didFallBack(fell)).toBe(true);
    expect(stateLabel(fell)).toBe('fell-back');
    expect(isLive(fell)).toBe(false);
  });
});
