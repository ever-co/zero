/**
 * RENDERING shape proposer (§14, FR-012): tier assignment / prebake set / cache policy driven by
 * the TRAFFIC ROLLUP — the creds-free dimension of the {@link ShapeProposer} surface (re-audit #6).
 *
 * These assert REAL behavior, not paper:
 *  - the traffic rollup folds the `resolved-hit` supply side by route, drops the unmet signals (they
 *    feed the demand ledger), and aggregates request count / tier-hit distribution / cost (§8.1);
 *  - the rendering proposer reads that rollup + the current manifest and yields GATED ShapeChanges
 *    that move HOT routes to Tier-0 Prebaked and WARM routes to Tier-1 CachedGen — "always cheaper"
 *    (§8 Fig.5) — leaving COLD routes and re-rendering no RETIRED/unknown route;
 *  - every yielded change carries its preview + admit decision (gated, reversible, FR-012/013) and
 *    asserts NO facts (the route's grounding query is unchanged — shape, not truth, FR-013);
 *  - a gate REJECT (preview/eval failure) drops the tweak (FR-009), never ships it;
 *  - {@link createShapeProposer} wires `rendering` plus ia/composition/island REAL (creds-free
 *    heuristics); only the optional MODEL backend behind ia/composition/island stays a creds-gated
 *    seam (CON-001).
 *
 * No model, no network, no DB, no git: only the traffic rollup, the manifest, the numeric floors,
 * and the injected preview/eval seams (CON-001, NFR-006).
 */

import { describe, expect, it } from 'vitest';
import { RenderTier } from '@ever-zero/runtime';
import { DEFAULT_CONFIG } from '../src/config.js';
import {
  createShapeProposer,
  proposeRendering,
  currentTierOf,
  targetTierFor,
  foldTraffic,
  type RenderingProposal,
  type TrafficRollup,
} from '../src/index.js';
import type { GateDeps } from '../src/gate/gate.js';
import type { DemandEvent, RouteManifest, RouteManifestEntry } from '../src/contracts.js';
import { mockEvals, mockPreview, passingEvals } from './helpers.js';

function entry(url: string, over: Partial<RouteManifestEntry> = {}): RouteManifestEntry {
  return {
    url,
    intent: `intent for ${url}`,
    groundingQuery: `grounding ${url}`,
    layout: { kit: 'html', islands: ['directory-index'] },
    origin: 'synthesis',
    status: 'active',
    ...over,
  };
}

/** A resolved-hit traffic event carrying the §8.1 supply meta (count / tier / cacheHit / cost). */
function hit(
  route: string,
  meta: Record<string, unknown> = {},
  at = '2026-06-06T10:00:00.000Z',
): DemandEvent {
  return { kind: 'resolved-hit', intent: route, at, meta };
}

/** A passing gate: a stable preview URL + four-dimension pass at/above the rendering floor (0.7). */
function passingGate(): GateDeps {
  return { preview: mockPreview(), evals: mockEvals({ faithfulness: 0.95 }), config: DEFAULT_CONFIG };
}

const MANIFEST: RouteManifest = {
  version: 'v1',
  routes: [
    entry('/jobs'), // will be HOT  → Prebaked
    entry('/teams'), // will be WARM → CachedGen
    entry('/blog'), // will be COLD → no change
    entry('/legacy', { status: 'retired' }), // retired → never re-rendered even with traffic
  ],
};

describe('traffic rollup: fold the resolved-hit supply side by route (§8.1)', () => {
  it('aggregates request count, tier-hit distribution, cache layers, and cost per route', () => {
    const rollup = foldTraffic(
      [
        hit('/jobs', { count: 3, tier: RenderTier.Synthesis, cacheHit: 'miss', cost: 1.5 }),
        hit('/jobs', { count: 2, tier: RenderTier.Synthesis, cacheHit: 'miss', cost: 1.0 }),
        hit('/jobs', { count: 1, tier: RenderTier.CachedGen, cacheHit: 'l1' }),
        // an unmet signal in the SAME batch must NOT pollute the traffic rollup (it feeds the ledger).
        { kind: 'route-miss', intent: '/jobs', at: '2026-06-06T10:00:00.000Z' },
      ],
      { version: 'tr-1' },
    );
    expect(rollup.version).toBe('tr-1');
    expect(rollup.routes).toHaveLength(1);
    const jobs = rollup.routes[0]!;
    expect(jobs.route).toBe('/jobs');
    expect(jobs.requests).toBe(6); // 3 + 2 + 1 — the route-miss contributed nothing.
    expect(jobs.tierHits[RenderTier.Synthesis]).toBe(5);
    expect(jobs.tierHits[RenderTier.CachedGen]).toBe(1);
    expect(jobs.cacheHits).toEqual({ l1: 1, l2: 0, miss: 5 });
    expect(jobs.totalCost).toBeCloseTo(2.5);
  });

  it('accumulates onto a prior rollup and sorts hottest-first', () => {
    const first = foldTraffic([hit('/a', { count: 5 })], { version: 't1' });
    const second = foldTraffic([hit('/a', { count: 3 }), hit('/b', { count: 10 })], {
      previous: first,
      version: 't2',
    });
    expect(second.routes.map((r) => r.route)).toEqual(['/b', '/a']); // /b (10) hotter than /a (8)
    expect(second.routes.find((r) => r.route === '/a')!.requests).toBe(8); // 5 prior + 3 new
    // the prior rollup is immutable — the fold never mutated it.
    expect(first.routes.find((r) => r.route === '/a')!.requests).toBe(5);
  });

  it('a partial/malformed meta still contributes its request count without poisoning aggregates', () => {
    const rollup = foldTraffic([
      hit('/x', { count: 4 }), // no tier/cost
      hit('/x', { tier: 99, cost: -5, cacheHit: 'nope' }), // all malformed → count defaults to 1
    ]);
    const x = rollup.routes[0]!;
    expect(x.requests).toBe(5); // 4 + 1 (default)
    expect(x.tierHits).toEqual({}); // tier 99 is out of band → skipped
    expect(x.totalCost).toBe(0); // negative cost rejected
    expect(x.cacheHits).toEqual({ l1: 0, l2: 0, miss: 0 }); // bad cacheHit skipped
  });
});

describe('currentTier / targetTier: deterministic, always-cheaper tier moves (§8 Fig.5)', () => {
  it('infers the current tier as the plurality-served band (cheapest on a tie)', () => {
    const stat = foldTraffic([
      hit('/r', { count: 3, tier: RenderTier.Synthesis }),
      hit('/r', { count: 3, tier: RenderTier.CachedGen }), // tie → keep the CHEAPER (CachedGen)
    ]).routes[0]!;
    expect(currentTierOf(stat)).toBe(RenderTier.CachedGen);
  });

  it('with no tier signal at all, assumes the most expensive band (Synthesis) — most room to promote', () => {
    const stat = foldTraffic([hit('/r', { count: 50 })]).routes[0]!;
    expect(currentTierOf(stat)).toBe(RenderTier.Synthesis);
  });

  it('targetTier earns Prebaked when hot, CachedGen when warm, and nothing when cold', () => {
    const floors = { prebake: 100, cache: 20 };
    const hot = foldTraffic([hit('/h', { count: 150 })]).routes[0]!;
    const warm = foldTraffic([hit('/w', { count: 50 })]).routes[0]!;
    const cold = foldTraffic([hit('/c', { count: 5 })]).routes[0]!;
    expect(targetTierFor(hot, RenderTier.Synthesis, floors)).toBe(RenderTier.Prebaked);
    expect(targetTierFor(warm, RenderTier.Synthesis, floors)).toBe(RenderTier.CachedGen);
    expect(targetTierFor(cold, RenderTier.Synthesis, floors)).toBeUndefined();
  });

  it('never downgrades — a route already at/under the earned tier yields no move', () => {
    const floors = { prebake: 100, cache: 20 };
    const warm = foldTraffic([hit('/w', { count: 50 })]).routes[0]!;
    // earns CachedGen but is already served Prebaked (cheaper) → no proposal.
    expect(targetTierFor(warm, RenderTier.Prebaked, floors)).toBeUndefined();
  });
});

describe('proposeRendering: real, gated tier proposals from a traffic rollup (FR-012)', () => {
  const rollup: TrafficRollup = foldTraffic(
    [
      hit('/jobs', { count: 120, tier: RenderTier.Synthesis }), // HOT  → Prebaked
      hit('/teams', { count: 40, tier: RenderTier.Synthesis }), // WARM → CachedGen
      hit('/blog', { count: 3, tier: RenderTier.Synthesis }), // COLD → nothing
      hit('/legacy', { count: 500, tier: RenderTier.Synthesis }), // retired → ignored despite traffic
    ],
    { version: 'tr-1' },
  );

  it('yields one gated ShapeChange per promotable ACTIVE route, hottest-first', async () => {
    const changes = await proposeRendering(rollup, MANIFEST, passingGate());
    // /jobs (Prebaked) and /teams (CachedGen) only — /blog too cold, /legacy retired.
    expect(changes).toHaveLength(2);
    expect(changes.map((c) => (c.proposal as RenderingProposal).url)).toEqual(['/jobs', '/teams']);
    for (const change of changes) {
      expect(change.dimension).toBe('rendering');
      expect(change.gate.decision).toBe('admit');
      expect(change.gate.previewUrl).toContain('preview.ever.test'); // really preview-rendered
      // rendering of an existing route is autonomous-eligible by default policy.
      expect(change.gate.reviewMode).toBe('autonomous');
    }
  });

  it('the hottest route is proposed to Tier-0 Prebaked with an edge-static cache policy + prebake flag', async () => {
    const [jobs] = await proposeRendering(rollup, MANIFEST, passingGate());
    const p = jobs!.proposal as RenderingProposal;
    expect(p.url).toBe('/jobs');
    expect(p.fromTier).toBe(RenderTier.Synthesis);
    expect(p.toTier).toBe(RenderTier.Prebaked);
    expect(p.prebake).toBe(true);
    expect(p.cachePolicy).toBe('edge-static');
    expect(p.evidence.requests).toBe(120); // carries the traffic that justified it (provenance)
  });

  it('the warm route is proposed to Tier-1 CachedGen with a revalidate policy and no prebake', async () => {
    const changes = await proposeRendering(rollup, MANIFEST, passingGate());
    const teams = changes.find((c) => (c.proposal as RenderingProposal).url === '/teams')!
      .proposal as RenderingProposal;
    expect(teams.toTier).toBe(RenderTier.CachedGen);
    expect(teams.prebake).toBe(false);
    expect(teams.cachePolicy).toBe('revalidate');
  });

  it('asserts NO facts — the gated RouteProposal reuses the existing routes grounding query verbatim', async () => {
    const evals = mockEvals({ faithfulness: 0.95 });
    const deps: GateDeps = { preview: mockPreview(), evals, config: DEFAULT_CONFIG };
    await proposeRendering(rollup, MANIFEST, deps);
    // the gate scored the EXISTING route's grounding query — no new URL, no new fact (FR-013).
    const jobsScored = evals.scored.find((p) => p.url === '/jobs')!;
    expect(jobsScored.groundingQuery).toBe('grounding /jobs');
    expect(jobsScored.intent).toBe('intent for /jobs');
  });

  it('a gate REJECT (failing eval) drops the rendering tweak — never ships it (FR-009)', async () => {
    const failing: GateDeps = {
      preview: mockPreview(),
      // below the 0.7 rendering floor → the gate rejects.
      evals: mockEvals({ faithfulness: 0.4, score: passingEvals(0.4) }),
      config: DEFAULT_CONFIG,
    };
    const changes = await proposeRendering(rollup, MANIFEST, failing);
    expect(changes).toHaveLength(0);
  });

  it('an unrenderable preview rejects every tweak (fail-closed, FR-009)', async () => {
    const brokenPreview = { render: async () => '' }; // empty URL ⇒ unrenderable
    const deps: GateDeps = {
      preview: brokenPreview,
      evals: mockEvals({ faithfulness: 0.95 }),
      config: DEFAULT_CONFIG,
    };
    const changes = await proposeRendering(rollup, MANIFEST, deps);
    expect(changes).toHaveLength(0);
  });

  it('respects custom request floors (lower floors promote more routes)', async () => {
    const changes = await proposeRendering(rollup, MANIFEST, passingGate(), {
      threshold: { minPrebakeRequests: 30, minCacheRequests: 1 },
    });
    // now /jobs(120) and /teams(40) both clear prebake, /blog(3) clears cache → all 3 active promote.
    const byUrl = Object.fromEntries(
      changes.map((c) => {
        const p = c.proposal as RenderingProposal;
        return [p.url, p.toTier];
      }),
    );
    expect(byUrl['/jobs']).toBe(RenderTier.Prebaked);
    expect(byUrl['/teams']).toBe(RenderTier.Prebaked);
    expect(byUrl['/blog']).toBe(RenderTier.CachedGen);
    expect(changes).toHaveLength(3);
  });

  it('an empty rollup yields no proposals (a well-formed no-op turn)', async () => {
    const changes = await proposeRendering(foldTraffic([]), MANIFEST, passingGate());
    expect(changes).toEqual([]);
  });
});

describe('createShapeProposer: all four dimensions REALIZED creds-free (no model)', () => {
  const rollup = foldTraffic([hit('/jobs', { count: 120 })], { version: 'tr-1' });

  it('proposeRendering drives real gated changes from the traffic rollup', async () => {
    const proposer = createShapeProposer({ traffic: rollup, manifest: MANIFEST, gate: passingGate() });
    const changes = await proposer.proposeRendering();
    expect(changes).toHaveLength(1);
    expect((changes[0]!.proposal as RenderingProposal).url).toBe('/jobs');
    expect(changes[0]!.dimension).toBe('rendering');
  });

  it('proposeIsland promotes interactivity onto the engaged, static-only hot route (real, gated)', async () => {
    const proposer = createShapeProposer({ traffic: rollup, manifest: MANIFEST, gate: passingGate() });
    const changes = await proposer.proposeIsland();
    // /jobs has 120 requests (>= the 25 engagement floor) and only the static `directory-index` island.
    expect(changes).toHaveLength(1);
    expect(changes[0]!.dimension).toBe('island');
    expect(changes[0]!.gate.decision).toBe('admit');
    expect((changes[0]!.proposal as { url: string }).url).toBe('/jobs');
  });

  it('proposeIaLinking is a well-formed no-op without a demand ledger (co-demand needs demand)', async () => {
    const proposer = createShapeProposer({ traffic: rollup, manifest: MANIFEST, gate: passingGate() });
    // no `ledger` ⇒ no accrued demand ⇒ no co-demanded pairs (a safe empty turn, not a throw/stub).
    expect(await proposer.proposeIaLinking()).toEqual([]);
  });

  it('proposeComposition is a well-formed no-op when every kit route already shares its section', async () => {
    const proposer = createShapeProposer({ traffic: rollup, manifest: MANIFEST, gate: passingGate() });
    // all active html routes already carry `directory-index` (100% reuse) ⇒ nothing to propagate.
    expect(await proposer.proposeComposition()).toEqual([]);
  });
});
