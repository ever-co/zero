/**
 * LIVE proof of the opt-in SEMANTIC-seam WIRING through the offline PIPELINE (P3, 028 §8.1).
 *
 * test/live/seams-live.live.test.ts already proves the B1/B2 seams against the REAL OpenAI API in
 * isolation. THIS file proves the higher-level claim the P3 wiring adds: that selecting those seams via
 * the pipeline's `deps.seams` makes `pipeline.cluster()` / `pipeline.propose()` ACTUALLY run the
 * semantic path — i.e. the pipeline PRE-EMBEDS ("warms") the seam before its synchronous step, so the
 * upgrade is live rather than silently inert.
 *
 * Every test is GATED on `hasCred('OPENAI_API_KEY')`: with no key present they SKIP cleanly and the
 * suite stays green + creds-free (the pipeline's deterministic floor — token-Jaccard / exact-URL — is
 * unaffected). With the key (auto-loaded from the local credentials folder) they run for REAL. Inputs are tiny
 * (two one-word intents; a one-route manifest) so token cost is negligible.
 */

import { describe, expect, it } from 'vitest';

import { createSynthesisPipeline } from '../../src/pipeline.js';
import {
  createOpenAIEmbedder,
  createEmbeddingCosineBackend,
  createSemanticNearDuplicateResolver,
  DEFAULT_COSINE_CLUSTER_THRESHOLD,
  type DemandLedger,
  type RouteManifest,
} from '../../src/index.js';
import { InMemoryEverStore } from '../../src/store.js';
import { cluster, emptyGrounding, FIXED_NOW, ledgerEntry, makeSpool, mockEvals, mockPreview } from '../helpers.js';
import { hasCred } from './live-creds.ts';

const HAS_OPENAI = hasCred('OPENAI_API_KEY');

/**
 * Permissive anomaly config: these tests isolate the SIMILARITY seam selection + warming through the
 * pipeline, not the FR-016 anomaly gate — without it the tiny single-exemplar synonym clusters would be
 * dropped as manufactured demand and mask the seam result.
 */
const PERMISSIVE_ANOMALY = {
  anomaly: { minDemand: 0, minDistinctExemplars: 0, minSourceDiversityEntropy: 0 },
} as const;

describe('P3 wiring (live): the pipeline SELECTS + WARMS the embedding-cosine backend', () => {
  const ledger: DemandLedger = {
    version: 'v1',
    entries: [
      ledgerEntry({ intent: 'jobs', count: 5, exemplars: ['a'] }),
      ledgerEntry({ intent: 'careers', count: 4, exemplars: ['b'] }),
    ],
  };

  it.skipIf(!HAS_OPENAI)(
    'pipeline.cluster() merges synonym intents ("jobs"/"careers") when the cosine backend is selected via seams',
    async () => {
      // DEFAULT pipeline (no seam): the token-Jaccard floor keeps the synonyms apart → two clusters.
      const floor = createSynthesisPipeline({
        store: new InMemoryEverStore(),
        spool: makeSpool(),
        grounding: emptyGrounding,
        evals: mockEvals({}),
        preview: mockPreview(),
        now: FIXED_NOW,
        config: PERMISSIVE_ANOMALY,
      });
      expect(await floor.cluster(ledger)).toHaveLength(2);

      // OPT-IN: select the REAL embedding-cosine backend via seams.similarity. The pipeline warms it
      // over the ledger's intents before the sync clusterer → the synonyms merge into ONE cluster.
      const backend = createEmbeddingCosineBackend(createOpenAIEmbedder());
      const semantic = createSynthesisPipeline({
        store: new InMemoryEverStore(),
        spool: makeSpool(),
        grounding: emptyGrounding,
        evals: mockEvals({}),
        preview: mockPreview(),
        now: FIXED_NOW,
        config: PERMISSIVE_ANOMALY,
        seams: { similarity: backend },
        cluster: { threshold: DEFAULT_COSINE_CLUSTER_THRESHOLD },
      });
      const clusters = await semantic.cluster(ledger);
      expect(clusters).toHaveLength(1);
      // Sanity: the live score itself separated synonyms from the cosine threshold (the backend warmed).
      expect(backend.score('jobs', 'careers')).toBeGreaterThan(DEFAULT_COSINE_CLUSTER_THRESHOLD);
    },
    40_000,
  );
});

describe('P3 wiring (live): the pipeline SELECTS + WARMS the semantic near-duplicate resolver', () => {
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
  // A viable check whose URL differs from the route but whose intent is a near-paraphrase of it.
  const nearDupCheck = {
    cluster: cluster({ candidateIntent: 'react jobs that are remote', weight: 9 }),
    canAnswerFaithfully: true as const,
    groundingQuery: 'react jobs that are remote',
    faithfulness: 0.9,
  };

  it.skipIf(!HAS_OPENAI)(
    'pipeline.propose() MERGES a near-paraphrase to the existing route (gap) when the semantic resolver is selected',
    async () => {
      // DEFAULT (exact-URL floor): a different URL → a NOVEL thin near-duplicate route (the B2 bug).
      const floorStore = new InMemoryEverStore();
      await floorStore.writeManifest(manifest);
      const floor = createSynthesisPipeline({
        store: floorStore,
        spool: makeSpool(),
        grounding: emptyGrounding,
        evals: mockEvals({}),
        preview: mockPreview(),
        now: FIXED_NOW,
      });
      expect(await floor.propose(nearDupCheck)).toHaveProperty('url');

      // OPT-IN: select the REAL semantic resolver via seams.nearDuplicate. The pipeline warms it over
      // [candidate intent, ...active route intents] before the sync resolve → the paraphrase merges.
      const semStore = new InMemoryEverStore();
      await semStore.writeManifest(manifest);
      const semantic = createSynthesisPipeline({
        store: semStore,
        spool: makeSpool(),
        grounding: emptyGrounding,
        evals: mockEvals({}),
        preview: mockPreview(),
        now: FIXED_NOW,
        seams: { nearDuplicate: createSemanticNearDuplicateResolver(createOpenAIEmbedder()) },
      });
      const result = await semantic.propose(nearDupCheck);
      expect(result).toHaveProperty('reason'); // a ContentGap merged into the IA, not a new route
      expect(
        (result as { exemplars: string[] }).exemplars.some((e) =>
          e.startsWith('semantic-overlap-with:/remote-react-jobs'),
        ),
      ).toBe(true);
      // The merge gap is persisted so the operator sees the overlap (the anti-thin-page surface).
      expect(semStore.listGaps().length).toBeGreaterThan(0);
    },
    40_000,
  );
});
