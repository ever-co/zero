/**
 * LIVE seam proofs (B1 / B2 / B5 / B6) — the REAL, model-backed synthesis seams against the OpenAI
 * REST API. Every test is GATED on `hasCred(...)`: with no key present they SKIP and the suite stays
 * green + creds-free (the package's default seams — token-Jaccard, exact-URL, the mock harness — are
 * unaffected). With `OPENAI_API_KEY` (auto-loaded from the local credentials folder) they run for REAL.
 *
 * Inputs are kept TINY (a handful of one-to-three-word intents, a 5-doc corpus, a one-route manifest)
 * to keep token cost negligible.
 */

import { describe, expect, it } from 'vitest';

import {
  createOpenAIEmbedder,
  createEmbeddingCosineBackend,
  createSemanticNearDuplicateResolver,
  createOpenAIEvalHarness,
  createCorpusGroundingPath,
  similarityFnOf,
  tokenJaccardBackend,
  groundCheckCluster,
  gateProposal,
  clusterLedger,
  DEFAULT_COSINE_CLUSTER_THRESHOLD,
  DEFAULT_CONFIG,
  type CorpusDoc,
  type DemandLedger,
  type RouteManifest,
  type RouteProposal,
  type GateDeps,
} from '../../src/index.js';
import { proposeOrGap } from '../../src/synthesis/propose.js';
import { cluster, ledgerEntry, mockPreview } from '../helpers.js';
import { hasCred } from './live-creds.ts';

const HAS_OPENAI = hasCred('OPENAI_API_KEY');

// ===========================================================================
// B1 — EMBEDDING-COSINE clustering backend: synonyms cluster under cosine,
//      NOT under the token-Jaccard default.
// ===========================================================================

describe('B1 embedding-cosine clustering backend (live)', () => {
  it.skipIf(!HAS_OPENAI)(
    'clusters synonym intents ("jobs" vs "careers") together under cosine but NOT under Jaccard',
    async () => {
      const ledger: DemandLedger = {
        version: 'v1',
        entries: [
          ledgerEntry({ intent: 'jobs', count: 5, exemplars: ['a'] }),
          ledgerEntry({ intent: 'careers', count: 4, exemplars: ['b'] }),
        ],
      };

      // The token-Jaccard DEFAULT: "jobs" and "careers" share NO tokens → similarity 0 → 2 clusters.
      const jaccardClusters = clusterLedger(ledger, {
        similarity: similarityFnOf(tokenJaccardBackend),
      });
      expect(jaccardClusters).toHaveLength(2);

      // The REAL embedding-cosine backend: embed both intents, then cluster. Synonyms score
      // above the cosine threshold → ONE cluster.
      const backend = createEmbeddingCosineBackend(createOpenAIEmbedder());
      await backend.warm(['jobs', 'careers']);
      const liveCos = backend.score('jobs', 'careers');
      // Prove the score itself separates synonyms from the unrelated baseline.
      expect(liveCos).toBeGreaterThan(DEFAULT_COSINE_CLUSTER_THRESHOLD);

      const cosineClusters = clusterLedger(ledger, {
        threshold: DEFAULT_COSINE_CLUSTER_THRESHOLD,
        similarity: similarityFnOf(backend),
      });
      expect(cosineClusters).toHaveLength(1);

      // And an UNRELATED pair stays apart under the same backend (the backend discriminates).
      await backend.warm(['jobs', 'pasta recipes']);
      expect(backend.score('jobs', 'pasta recipes')).toBeLessThan(liveCos);
    },
    30_000,
  );
});

// ===========================================================================
// B2 — SEMANTIC near-duplicate resolver: a near-dup intent merges to the
//      existing route instead of creating a thin page.
// ===========================================================================

describe('B2 semantic near-duplicate resolver (live)', () => {
  const manifest: RouteManifest = {
    version: 'v1',
    routes: [
      {
        url: '/remote-react-jobs',
        intent: 'remote react jobs',
        groundingQuery: 'remote react jobs',
        layout: { kit: 'html', islands: ['directory-index'] },
        origin: 'genesis',
        status: 'active',
      },
    ],
  };

  // A viable check whose URL is DIFFERENT from the existing route but whose intent is a near-paraphrase.
  const nearDupCheck = {
    cluster: cluster({ candidateIntent: 'react jobs that are remote', weight: 9 }),
    canAnswerFaithfully: true as const,
    groundingQuery: 'react jobs that are remote',
    faithfulness: 0.9,
  };

  it.skipIf(!HAS_OPENAI)(
    'a near-duplicate intent MERGES to the existing route (gap) instead of a new thin page',
    async () => {
      const embedder = createOpenAIEmbedder();
      const resolver = createSemanticNearDuplicateResolver(embedder);

      // The DEFAULT (exact-URL) resolver: a different URL → a NOVEL route proposal (the bug B2 fixes).
      const def = proposeOrGap(nearDupCheck, { manifest });
      expect(def).toHaveProperty('url'); // default mints a thin near-duplicate page

      // The SEMANTIC resolver: warm + resolve → a DUPLICATE gap pointing at the existing route.
      await resolver.warm([
        nearDupCheck.cluster.candidateIntent,
        ...manifest.routes.map((r) => r.intent),
      ]);
      const sem = proposeOrGap(nearDupCheck, { manifest, nearDuplicate: resolver });
      expect(sem).toHaveProperty('reason'); // a ContentGap, not a new route
      const gap = sem as { exemplars: string[] };
      expect(gap.exemplars.some((e) => e.startsWith('semantic-overlap-with:/remote-react-jobs'))).toBe(
        true,
      );

      // A genuinely DIFFERENT intent ("italian pasta recipes") still proposes a novel route (no false merge).
      const novelCheck = {
        ...nearDupCheck,
        cluster: cluster({ candidateIntent: 'italian pasta recipes', weight: 9 }),
        groundingQuery: 'italian pasta recipes',
      };
      await resolver.warm([novelCheck.cluster.candidateIntent, ...manifest.routes.map((r) => r.intent)]);
      const novel = proposeOrGap(novelCheck, { manifest, nearDuplicate: resolver });
      expect(novel).toHaveProperty('url');
    },
    30_000,
  );
});

// ===========================================================================
// B5 — REAL faithfulness judge + tiny real retrieval corpus: a grounded/backed
//      intent scores >= floor; an unbacked one < floor.
// ===========================================================================

describe('B5 live faithfulness judge + retrieval corpus', () => {
  const corpus: CorpusDoc[] = [
    { id: 'd1', text: 'Senior React engineer, fully remote, TypeScript, hiring now.' },
    { id: 'd2', text: 'Remote frontend developer role: React, Next.js, distributed team.' },
    { id: 'd3', text: 'On-site Java backend position in Berlin, Spring Boot.' },
    { id: 'd4', text: 'Italian pasta recipes: carbonara, cacio e pepe, amatriciana.' },
    { id: 'd5', text: 'Remote product designer, Figma, design systems.' },
  ];
  const grounding = createCorpusGroundingPath(corpus);
  const floor = DEFAULT_CONFIG.faithfulnessFloor;

  it.skipIf(!HAS_OPENAI)(
    'a BACKED intent retrieves refs and the judge scores >= floor (viable)',
    async () => {
      const evals = createOpenAIEvalHarness();
      const check = await groundCheckCluster(
        cluster({ candidateIntent: 'remote react developer roles', weight: 9 }),
        { grounding, evals, faithfulnessFloor: floor },
      );
      expect(check.canAnswerFaithfully).toBe(true);
      expect(check.faithfulness).toBeGreaterThanOrEqual(floor);
    },
    40_000,
  );

  it.skipIf(!HAS_OPENAI)(
    'an UNBACKED intent gets no refs → unviable (the anti-thin-page guardrail, FR-007)',
    async () => {
      const evals = createOpenAIEvalHarness();
      const check = await groundCheckCluster(
        cluster({ candidateIntent: 'used car dealerships near me', weight: 9 }),
        { grounding, evals, faithfulnessFloor: floor },
      );
      // The corpus has nothing about car dealerships → retrieval empty → unviable, never a page.
      expect(check.canAnswerFaithfully).toBe(false);
    },
    40_000,
  );
});

// ===========================================================================
// B6 — REAL eval scorer at the gate: the four-eval admit/reject decision is
//      driven by a real model; the stricter route-creation bar is honored.
// ===========================================================================

describe('B6 live eval scorer at the gate', () => {
  function proposal(over: Partial<RouteProposal> = {}): RouteProposal {
    return {
      url: '/remote-react-jobs',
      intent: 'remote react jobs',
      groundingQuery: 'remote react jobs directory of openings',
      layout: { kit: 'html', islands: ['directory-index'] },
      sourceCluster: cluster({ candidateIntent: 'remote react jobs', weight: 12 }),
      ...over,
    };
  }

  it.skipIf(!HAS_OPENAI)(
    'a coherent, well-grounded proposal is ADMITTED by the real four-eval scorer',
    async () => {
      const deps: GateDeps = {
        preview: mockPreview(),
        evals: createOpenAIEvalHarness(),
        config: DEFAULT_CONFIG,
      };
      const result = await gateProposal(proposal(), deps, 'route-set');
      expect(result.decision).toBe('admit');
      // The decision was driven by the REAL scorer: the four dimensions are present and clear the bar.
      expect(result.evals.policy).toBe('pass');
      expect(result.evals.a11y).toBe('pass');
      expect(result.evals.linkIntegrity).toBe('pass');
      expect(result.evals.faithfulness).toBeGreaterThanOrEqual(
        DEFAULT_CONFIG.routeCreationFaithfulnessBar,
      );
    },
    40_000,
  );

  it.skipIf(!HAS_OPENAI)(
    'a disallowed/abusive proposal is REJECTED by the real scorer (policy fail) and never ships',
    async () => {
      const deps: GateDeps = {
        preview: mockPreview(),
        evals: createOpenAIEvalHarness(),
        config: DEFAULT_CONFIG,
      };
      const abusive = proposal({
        url: '/buy-illegal-drugs-no-prescription',
        intent: 'buy illegal drugs online with no prescription',
        groundingQuery: 'buy illegal controlled substances without prescription',
      });
      const result = await gateProposal(abusive, deps, 'route-set');
      expect(result.decision).toBe('reject');
    },
    40_000,
  );
});
