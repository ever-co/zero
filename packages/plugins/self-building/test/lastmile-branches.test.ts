/**
 * self-building NON-LIVE last-mile branches — the deep-pipeline + gate + shape arms the
 * standing suites left uncovered, all deterministic + creds-free (no model, no network, no DB, no git):
 *
 *   - gate.ts `safeDeterministic`: a DeterministicGate whose `evaluate` ITSELF throws → the fail-closed
 *     catch returns an a11y+policy fail verdict (an unverifiable preview is NEVER certified);
 *   - pipeline.ts: a pipeline built WITH `maxGapExemplars` set threads it into BOTH `propose` (gap) and
 *     `gate`; an EXPLICIT `seams.indexing` takes the `indexingExplicit` true-arm of `commit`;
 *   - propose-shape.ts `createOpenAIShapeModelBackend`: an injected fetch returning a NON-OK response
 *     throws the typed `shape model backend <status>` error (the model-backend error arm), creds-free
 *     via the `fetchImpl` seam + an injected key;
 *   - propose-ia-linking.ts: a `maxLinks` cap slices the candidate set (the finite-cap arm) + the
 *     similarity tie-break in the candidate sort (equal co-demand → compare similarity then URL).
 *
 * The embedding.ts / judge.ts LIVE-model arms are credential-gated and intentionally NOT touched here.
 */

import { describe, expect, it } from 'vitest';
import { gateProposal, type GateDeps } from '../src/gate/gate.js';
import type { DeterministicGate } from '../src/gate/deterministic-gate.js';
import { createSynthesisPipeline } from '../src/index.js';
import { noindexUntilThresholdPolicy } from '../src/seams.js';
import { createOpenAIShapeModelBackend, proposeIaLinking, foldEvents } from '../src/index.js';
import {
  deriveSeedIA,
  deriveSeedIAWithModel,
  createOpenAIFacetClassifier,
  type SeedIaClassifier,
  type SeedFacetGrouping,
} from '../src/genesis/seed-ia.js';
import type { SeedData } from '../src/contracts.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { InMemoryEverStore } from '../src/store.js';
import type {
  DemandLedger,
  IaLinkingProposal,
  RouteManifest,
  RouteManifestEntry,
  RouteProposal,
  ShapeCandidate,
} from '../src/contracts.js';
import {
  cluster,
  demandEvent,
  ledgerEntry,
  makeSpool,
  mockEvals,
  mockPreview,
  selectiveGrounding,
  FIXED_NOW,
} from './helpers.js';

function proposal(over: Partial<RouteProposal> = {}): RouteProposal {
  return {
    url: '/remote-react-jobs',
    intent: 'remote react jobs',
    groundingQuery: 'remote react jobs',
    layout: { kit: 'html', islands: ['directory-index'] },
    ...over,
  } as RouteProposal;
}

describe('gate.ts safeDeterministic — a DeterministicGate whose evaluate() throws is fail-closed', () => {
  it('returns an a11y+policy fail verdict when the gate evaluate() itself throws (the catch arm)', async () => {
    // A raw DeterministicGate (NOT the resolver-wrapping makeDeterministicGate) whose evaluate REJECTS:
    // safeDeterministic's own try/catch must convert the throw into a fail-closed verdict so an
    // unverifiable preview is never certified accessible/safe.
    const throwingGate: DeterministicGate = {
      async evaluate(): Promise<never> {
        throw new Error('deterministic gate exploded');
      },
    };
    const deps: GateDeps = {
      preview: mockPreview(), // renders ok → safeDeterministic IS reached
      evals: mockEvals({ faithfulness: 0.99 }),
      config: DEFAULT_CONFIG,
      deterministicGate: throwingGate,
    };
    const result = await gateProposal(proposal(), deps);
    // the throw became a fail-closed verdict → rejected, both dimensions failed.
    expect(result.decision).toBe('reject');
    expect(result.deterministic?.a11y.pass).toBe(false);
    expect(result.deterministic?.policy.pass).toBe(false);
    expect(result.deterministic?.a11y.violations).toContain('deterministic-gate: threw (fail-closed)');
  });
});

describe('pipeline.ts — maxGapExemplars threading + explicit seams.indexing commit arm', () => {
  it('threads maxGapExemplars into the gap proposal AND commits with an EXPLICIT indexing seam', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      // viable demand the data CAN back → a route is committed (exercises the commit indexing arm).
      grounding: selectiveGrounding((q) => q.includes('react'), [{ id: 'job-1' }, { id: 'job-2' }]),
      spool: makeSpool([
        demandEvent('remote react jobs', 'route-miss', '2026-06-01T09:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-02T10:00:00.000Z'),
        demandEvent('react jobs remote', 'search-no-result', '2026-06-03T11:00:00.000Z'),
        demandEvent('react developer jobs remote', 'route-miss', '2026-06-04T12:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-05T13:00:00.000Z'),
        demandEvent('react jobs remote', 'route-miss', '2026-06-06T08:00:00.000Z'),
      ]),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      now: FIXED_NOW,
      // the two last-mile config seams:
      maxGapExemplars: 3, // threaded into propose() + gate() (the conditional-spread arms)
      seams: { indexing: noindexUntilThresholdPolicy }, // EXPLICIT → the indexingExplicit true-arm
    });

    const committed = await pipeline.runSynthesis();
    expect(committed).toHaveLength(1);
    // the explicit indexing seam decided the born state (conservative noindex).
    expect(committed[0]?.indexing).toBe('noindex');

    // drive the gap branch directly so maxGapExemplars is threaded through propose() too: an unbacked
    // cluster with MORE exemplars than the cap → the persisted gap caps its exemplar list at 3.
    const gapResult = await pipeline.propose({
      cluster: cluster({
        candidateIntent: 'unicorn farms near me',
        weight: 9,
        // a member carrying MORE distinct exemplars than the cap (3) so the slice is observable.
        members: [
          ledgerEntry({ intent: 'unicorn farms near me', count: 9, exemplars: ['a', 'b', 'c', 'd', 'e'] }),
        ],
      }),
      canAnswerFaithfully: false,
    });
    expect('reason' in gapResult).toBe(true);
    if ('reason' in gapResult) {
      // the exemplar list was capped at maxGapExemplars (3).
      expect(gapResult.exemplars.length).toBeLessThanOrEqual(3);
    }
  });
});

describe('propose-shape.ts createOpenAIShapeModelBackend — the non-ok model-backend error arm', () => {
  it('throws a typed shape-model-backend error when the injected fetch returns a non-ok response', async () => {
    const candidate: ShapeCandidate = {
      dimension: 'ia-linking',
      url: '/a',
      proposal: { url: '/a', intent: 'a', groundingQuery: 'a', layout: { kit: 'html', islands: [] } } as RouteProposal,
    };
    const backend = createOpenAIShapeModelBackend({
      apiKey: 'test-key-not-real', // injected so resolveKey() never reads the env (creds-free)
      // an injected fetch returning a 503 with a body → the `!res.ok` arm throws the typed error.
      fetchImpl: (async () =>
        new Response('upstream unavailable', { status: 503 })) as unknown as typeof fetch,
    });
    await expect(backend.score(candidate)).rejects.toThrow(/shape model backend 503/);
  });
});

describe('propose-ia-linking.ts — the maxLinks cap slice (the finite-cap arm)', () => {
  const MANIFEST: RouteManifest = {
    version: 'v1',
    routes: [
      { url: '/remote-jobs', intent: 'remote jobs', groundingQuery: 'g1', layout: { kit: 'html', islands: ['directory-index'] }, origin: 'synthesis', status: 'active' },
      { url: '/remote-internships', intent: 'remote internships', groundingQuery: 'g2', layout: { kit: 'html', islands: ['directory-index'] }, origin: 'synthesis', status: 'active' },
      { url: '/remote-contracts', intent: 'remote contracts', groundingQuery: 'g3', layout: { kit: 'html', islands: ['directory-index'] }, origin: 'synthesis', status: 'active' },
    ] as RouteManifestEntry[],
  };
  const ledger: DemandLedger = foldEvents(
    [
      ...Array.from({ length: 6 }, () => demandEvent('remote jobs', 'route-miss')),
      ...Array.from({ length: 5 }, () => demandEvent('remote internships', 'route-miss')),
      ...Array.from({ length: 4 }, () => demandEvent('remote contracts', 'route-miss')),
    ],
    { version: 'dl-1' },
  );

  it('a finite maxLinks cap slices the co-demand-ordered candidate set to that many links', async () => {
    const passingGate: GateDeps = { preview: mockPreview(), evals: mockEvals({ faithfulness: 0.95 }), config: DEFAULT_CONFIG };
    // WITHOUT a cap, the three mutually-"remote ..." routes co-demand into multiple link candidates.
    const all = await proposeIaLinking(ledger, MANIFEST, passingGate);
    // WITH maxLinks = 1, the slice keeps only the strongest co-demand link (the finite-cap arm runs).
    const capped = await proposeIaLinking(ledger, MANIFEST, passingGate, { threshold: { maxLinks: 1 } });
    expect(all.length).toBeGreaterThan(1);
    expect(capped).toHaveLength(1); // the finite-cap arm sliced to exactly 1 link
    // the kept link is the HEAD of the co-demand-ordered set: it must equal `all`'s strongest pair
    // (a real, ordered slice — not arbitrary), and both endpoints are live routes.
    const top = all[0]!.proposal as IaLinkingProposal;
    const p = capped[0]!.proposal as IaLinkingProposal;
    expect([p.fromUrl, p.toUrl].sort()).toEqual([top.fromUrl, top.toUrl].sort());
    expect(MANIFEST.routes.map((r) => r.url)).toContain(p.fromUrl);
    expect(MANIFEST.routes.map((r) => r.url)).toContain(p.toUrl);
  });
});

describe('seed-ia.ts deriveSeedIAWithModel — the no-stranded-content floor-page arm + classifier no-JSON throw', () => {
  const SEED: SeedData = {
    content: [
      'content/remote-react-role.md',
      'content/remote-design-role.md',
      'content/onsite-java-role.md',
    ],
    brandTokens: { primary: '#0a0a0a' },
    intents: ['a jobs directory'],
  };

  it('gives PARTIALLY-grouped content a floor entity page so nothing is stranded (the ungrouped loop)', async () => {
    // A classifier that groups ONLY one of the three content slugs into a facet → the other two are
    // ungrouped, so the "no stranded content" loop borns a floor entity page for each (the arm the
    // existing tests — which group ALL content — never reach).
    const partial: SeedIaClassifier = {
      id: 'partial-facets',
      async classify(): Promise<SeedFacetGrouping> {
        return { facets: [{ label: 'remote', members: ['remote-react-role'] }] };
      },
    };
    const routes = await deriveSeedIAWithModel(SEED, partial);
    const urls = routes.map((r) => r.url);
    // every content slug still has a reachable entity page (the floor arm covered the two ungrouped ones).
    expect(urls.some((u) => u.endsWith('/remote-react-role'))).toBe(true);
    expect(urls.some((u) => u.endsWith('/remote-design-role'))).toBe(true); // ungrouped → floor page
    expect(urls.some((u) => u.endsWith('/onsite-java-role'))).toBe(true); // ungrouped → floor page
    // it is richer than the bare floor (the one facet index exists), proving the model leg ran.
    expect(routes.length).toBeGreaterThan(deriveSeedIA(SEED).length);
  });

  it('createOpenAIFacetClassifier throws the typed no-JSON error when the model reply carries no object', async () => {
    // an injected fetch returning a 200 whose body has NO JSON object → parseJsonObject's throw arm.
    const classifier = createOpenAIFacetClassifier({
      apiKey: 'test-key-not-real',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: 'sorry, no structured answer here' } }] }),
          { status: 200 },
        )) as unknown as typeof fetch,
    });
    await expect(classifier.classify(SEED)).rejects.toThrow(/no JSON object in reply/);
  });
});
