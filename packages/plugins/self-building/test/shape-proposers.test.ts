/**
 * The three deterministic, creds-free SHAPE proposers realized in re-audit #8 (N14), driven by the
 * demand rollup + the traffic rollup + the existing IA — NO model (FR-012, §14):
 *
 *  - `ia-linking`  proposes an internal link between two ACTIVE routes that are CO-DEMANDED (their
 *    intents are token-similar AND both accrue real demand from the demand rollup). A proposed link's
 *    endpoints are always already in the live URL space (no orphan/dangling, §14 IA).
 *  - `composition` proposes SECTION REUSE: within a kit, a section carried by a strict majority of the
 *    kit's routes is propagated to the routes of that kit MISSING it (composition is additive).
 *  - `island`      proposes promoting an INTERACTIVITY island onto an ACTIVE route whose engagement
 *    (accrued requests in the traffic rollup) clears a floor AND that carries no interactive island.
 *
 * These assert REAL behavior, not paper: each proposer yields real, GATED proposals from a rollup
 * fixture, walks its candidates in a deterministic order, respects its floors, drops a gate REJECT
 * (FR-009), and asserts NO facts (the gated RouteProposal reuses the existing route's grounding query
 * verbatim — shape, not truth, FR-013).
 *
 * No model, no network, no DB, no git: only the demand/traffic rollups, the manifest, the numeric
 * floors, and the injected preview/eval seams (CON-001, NFR-006).
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config.js';
import {
  proposeIaLinking,
  proposeComposition,
  proposeIsland,
  foldTraffic,
  foldEvents,
  DEFAULT_INTERACTIVITY_ISLAND,
  type IaLinkingProposal,
  type CompositionProposal,
  type IslandProposal,
} from '../src/index.js';
import type { GateDeps } from '../src/gate/gate.js';
import type {
  DemandEvent,
  DemandLedger,
  LayoutRef,
  RouteManifest,
  RouteManifestEntry,
} from '../src/contracts.js';
import { mockEvals, mockPreview, passingEvals } from './helpers.js';

function entry(
  url: string,
  intent: string,
  layout: LayoutRef = { kit: 'html', islands: ['directory-index'] },
  over: Partial<RouteManifestEntry> = {},
): RouteManifestEntry {
  return {
    url,
    intent,
    groundingQuery: `grounding ${url}`,
    layout,
    origin: 'synthesis',
    status: 'active',
    ...over,
  };
}

/** A passing gate: a stable preview URL + four-dimension pass above every shape floor. */
function passingGate(): GateDeps {
  return { preview: mockPreview(), evals: mockEvals({ faithfulness: 0.95 }), config: DEFAULT_CONFIG };
}

/** A gate that always REJECTS (below the faithfulness floor) — every tweak is dropped (FR-009). */
function rejectingGate(): GateDeps {
  return {
    preview: mockPreview(),
    evals: mockEvals({ faithfulness: 0.2, score: passingEvals(0.2) }),
    config: DEFAULT_CONFIG,
  };
}

/** An unmet-demand event the demand rollup folds. */
function miss(intent: string, at = '2026-06-06T10:00:00.000Z'): DemandEvent {
  return { kind: 'route-miss', intent, at };
}

/** A resolved-hit traffic event the traffic rollup folds (engagement = requests). */
function hit(route: string, count: number, at = '2026-06-06T10:00:00.000Z'): DemandEvent {
  return { kind: 'resolved-hit', intent: route, at, meta: { count } };
}

// ----------------------------------------------------------------------- ia-linking proposer

describe('proposeIaLinking: links between CO-DEMANDED routes from the demand rollup (FR-012)', () => {
  const MANIFEST: RouteManifest = {
    version: 'v1',
    routes: [
      entry('/remote-jobs', 'remote jobs'),
      entry('/remote-internships', 'remote internships'),
      entry('/about', 'about us'),
      entry('/legacy', 'remote jobs archive', undefined, { status: 'retired' }),
    ],
  };

  // Demand the two "remote ..." routes accrue; nothing co-demanded for /about.
  const ledger: DemandLedger = foldEvents(
    [
      ...Array.from({ length: 6 }, () => miss('remote jobs')),
      ...Array.from({ length: 4 }, () => miss('remote internships')),
    ],
    { version: 'dl-1' },
  );

  it('yields a gated ia-linking ShapeChange between the two co-demanded routes', async () => {
    const changes = await proposeIaLinking(ledger, MANIFEST, passingGate());
    expect(changes).toHaveLength(1);
    const change = changes[0]!;
    expect(change.dimension).toBe('ia-linking');
    expect(change.gate.decision).toBe('admit');
    expect(change.gate.previewUrl).toContain('preview.ever.test'); // really preview-rendered
    const p = change.proposal as IaLinkingProposal;
    expect([p.fromUrl, p.toUrl].sort()).toEqual(['/remote-internships', '/remote-jobs']);
    // carries the co-demand provenance: both endpoints accrued real demand + a real similarity.
    expect(p.coDemand).toBeGreaterThan(0);
    expect(p.evidence.fromDemand).toBeGreaterThan(0);
    expect(p.evidence.toDemand).toBeGreaterThan(0);
    expect(p.evidence.similarity).toBeGreaterThan(0);
  });

  it('never links a RETIRED route or a route with no co-demand (no orphan/dangling, §14 IA)', async () => {
    const changes = await proposeIaLinking(ledger, MANIFEST, passingGate());
    const urls = changes.flatMap((c) => {
      const p = c.proposal as IaLinkingProposal;
      return [p.fromUrl, p.toUrl];
    });
    expect(urls).not.toContain('/legacy'); // retired — never an endpoint
    expect(urls).not.toContain('/about'); // no demand-weighted overlap with the others
  });

  it('asserts NO facts — the gated RouteProposal reuses the existing route grounding query verbatim', async () => {
    const evals = mockEvals({ faithfulness: 0.95 });
    await proposeIaLinking(ledger, MANIFEST, { preview: mockPreview(), evals, config: DEFAULT_CONFIG });
    const scored = evals.scored.find((s) => s.url.startsWith('/remote'))!;
    expect(scored.groundingQuery).toBe(`grounding ${scored.url}`); // no new fact
  });

  it('a gate REJECT drops the link — never ships it (FR-009)', async () => {
    expect(await proposeIaLinking(ledger, MANIFEST, rejectingGate())).toEqual([]);
  });

  it('an empty demand ledger yields no links (a well-formed no-op turn)', async () => {
    const empty: DemandLedger = { version: 'dl-0', entries: [] };
    expect(await proposeIaLinking(empty, MANIFEST, passingGate())).toEqual([]);
  });

  it('respects a custom similarity floor (a higher floor links fewer pairs)', async () => {
    // /remote-jobs vs /remote-internships share only "remote" of 2 tokens each ⇒ Jaccard 1/3 ≈ 0.33.
    const strict = await proposeIaLinking(ledger, MANIFEST, passingGate(), {
      threshold: { minSimilarity: 0.9 },
    });
    expect(strict).toEqual([]); // nothing clears a 0.9 similarity floor
  });
});

// --------------------------------------------------------------------- composition proposer

describe('proposeComposition: SECTION REUSE across a kit from the existing IA (FR-012)', () => {
  // Within kit `html`: `directory-index` is on all 3 routes; `cta-banner` on 2 of 3 (a strict
  // majority) but MISSING from /jobs/acme → propose adding it there.
  const MANIFEST: RouteManifest = {
    version: 'v1',
    routes: [
      entry('/jobs', 'jobs', { kit: 'html', islands: ['directory-index', 'cta-banner'] }),
      entry('/teams', 'teams', { kit: 'html', islands: ['directory-index', 'cta-banner'] }),
      entry('/jobs/acme', 'acme jobs', { kit: 'html', islands: ['directory-index'] }),
      // a different kit with a single route — too small a family to have a "common" section.
      entry('/dashboard', 'dashboard', { kit: 'react', islands: ['live-chart'] }),
    ],
  };

  it('proposes reusing a kit-common section on the route of that kit missing it (gated)', async () => {
    const changes = await proposeComposition(MANIFEST, passingGate());
    expect(changes).toHaveLength(1);
    const change = changes[0]!;
    expect(change.dimension).toBe('composition');
    expect(change.gate.decision).toBe('admit');
    const p = change.proposal as CompositionProposal;
    expect(p.url).toBe('/jobs/acme');
    expect(p.kit).toBe('html');
    expect(p.addSection).toBe('cta-banner'); // the kit-common section it was missing
    expect(p.islands).toEqual(['directory-index', 'cta-banner']); // current + the reused section
    expect(p.evidence.carriedBy).toBe(2); // carried by 2 of the 3 html routes
    expect(p.evidence.ofRoutes).toBe(3);
    expect(p.evidence.reuseRatio).toBeCloseTo(2 / 3);
  });

  it('never reuses across kits, and leaves a single-route kit alone (no "common" section)', async () => {
    const changes = await proposeComposition(MANIFEST, passingGate());
    const urls = changes.map((c) => (c.proposal as CompositionProposal).url);
    expect(urls).not.toContain('/dashboard'); // react kit has one route — nothing to propagate
  });

  it('asserts NO facts — the gated preview reuses the route grounding query verbatim', async () => {
    const evals = mockEvals({ faithfulness: 0.95 });
    await proposeComposition(MANIFEST, { preview: mockPreview(), evals, config: DEFAULT_CONFIG });
    const scored = evals.scored.find((s) => s.url === '/jobs/acme')!;
    expect(scored.groundingQuery).toBe('grounding /jobs/acme');
    // the gated layout carries the PROPOSED section set (the recomposed page is what's previewed).
    expect(scored.layout.islands).toEqual(['directory-index', 'cta-banner']);
  });

  it('a gate REJECT drops the composition change (FR-009)', async () => {
    expect(await proposeComposition(MANIFEST, rejectingGate())).toEqual([]);
  });

  it('a higher reuse floor only propagates near-universal sections', async () => {
    // 2/3 ≈ 0.67 reuse no longer clears a 0.8 floor ⇒ no proposal.
    const changes = await proposeComposition(MANIFEST, passingGate(), {
      threshold: { minReuseRatio: 0.8 },
    });
    expect(changes).toEqual([]);
  });

  it('yields nothing when every kit route already shares all sections (well-formed no-op)', async () => {
    const uniform: RouteManifest = {
      version: 'v1',
      routes: [
        entry('/a', 'a', { kit: 'html', islands: ['directory-index'] }),
        entry('/b', 'b', { kit: 'html', islands: ['directory-index'] }),
      ],
    };
    expect(await proposeComposition(uniform, passingGate())).toEqual([]);
  });
});

// ------------------------------------------------------------------------- island proposer

describe('proposeIsland: promote INTERACTIVITY where ENGAGEMENT warrants (FR-012, §9.2)', () => {
  const MANIFEST: RouteManifest = {
    version: 'v1',
    routes: [
      entry('/jobs', 'jobs', { kit: 'html', islands: ['directory-index'] }), // hot + static
      entry('/teams', 'teams', { kit: 'html', islands: ['directory-index', 'directory-filter'] }), // hot but already interactive
      entry('/blog', 'blog', { kit: 'html', islands: ['directory-index'] }), // static but cold
      entry('/legacy', 'legacy', { kit: 'html', islands: ['directory-index'] }, { status: 'retired' }),
    ],
  };

  const rollup = foldTraffic(
    [
      hit('/jobs', 120), // HOT, static-only → promote interactivity
      hit('/teams', 80), // HOT but already carries an interactive island → leave alone
      hit('/blog', 3), // static but too cold → leave alone
      hit('/legacy', 500), // retired → ignored despite engagement
    ],
    { version: 'tr-1' },
  );

  it('promotes an interactivity island onto the engaged, static-only route (gated, hottest-first)', async () => {
    const changes = await proposeIsland(rollup, MANIFEST, passingGate());
    expect(changes).toHaveLength(1);
    const change = changes[0]!;
    expect(change.dimension).toBe('island');
    expect(change.gate.decision).toBe('admit');
    const p = change.proposal as IslandProposal;
    expect(p.url).toBe('/jobs');
    expect(p.promoteIsland).toBe(DEFAULT_INTERACTIVITY_ISLAND); // the default interactivity island
    expect(p.islands).toEqual(['directory-index', DEFAULT_INTERACTIVITY_ISLAND]);
    expect(p.evidence.engagement).toBe(120); // carries the engagement that justified it (provenance)
  });

  it('leaves an already-interactive route, a cold route, and a retired route alone', async () => {
    const changes = await proposeIsland(rollup, MANIFEST, passingGate());
    const urls = changes.map((c) => (c.proposal as IslandProposal).url);
    expect(urls).not.toContain('/teams'); // already has directory-filter
    expect(urls).not.toContain('/blog'); // below the engagement floor
    expect(urls).not.toContain('/legacy'); // retired
  });

  it('asserts NO facts — the gated preview reuses the route grounding query verbatim', async () => {
    const evals = mockEvals({ faithfulness: 0.95 });
    await proposeIsland(rollup, MANIFEST, { preview: mockPreview(), evals, config: DEFAULT_CONFIG });
    const scored = evals.scored.find((s) => s.url === '/jobs')!;
    expect(scored.groundingQuery).toBe('grounding /jobs');
    expect(scored.layout.islands).toContain(DEFAULT_INTERACTIVITY_ISLAND); // recomposed preview
  });

  it('a gate REJECT drops the island promotion (FR-009)', async () => {
    expect(await proposeIsland(rollup, MANIFEST, rejectingGate())).toEqual([]);
  });

  it('respects a custom engagement floor (a lower floor promotes more routes)', async () => {
    const changes = await proposeIsland(rollup, MANIFEST, passingGate(), {
      threshold: { minEngagement: 1 },
    });
    const urls = changes.map((c) => (c.proposal as IslandProposal).url).sort();
    // now /blog (3) also clears the floor; /jobs still does; /teams already interactive; /legacy retired.
    expect(urls).toEqual(['/blog', '/jobs']);
  });

  it('honors a custom interactive vocabulary + promote choice', async () => {
    const changes = await proposeIsland(rollup, MANIFEST, passingGate(), {
      threshold: { interactiveIslands: ['map-widget'], promoteIsland: 'map-widget' },
    });
    const jobs = changes.find((c) => (c.proposal as IslandProposal).url === '/jobs')!
      .proposal as IslandProposal;
    expect(jobs.promoteIsland).toBe('map-widget');
  });

  it('an empty traffic rollup yields no promotions (a well-formed no-op turn)', async () => {
    expect(await proposeIsland(foldTraffic([]), MANIFEST, passingGate())).toEqual([]);
  });
});
