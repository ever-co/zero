/**
 * @ever-zero/plugin-self-building — opt-in SEMANTIC-seam WIRING into the offline pipeline (P3, 028 §8.1).
 *
 * The embedding-cosine clustering backend and the semantic near-duplicate resolver were
 * built but not yet SELECTABLE through the pipeline's `deps.seams` seam — and even when injected they
 * would have been silently inert, because their scoring is SYNCHRONOUS while embedding is async, so the
 * pipeline must PRE-EMBED ("warm") them before its sync cluster/propose step. These tests prove BOTH
 * halves of the contract WITHOUT any credential or network (an injected deterministic fake embedder):
 *
 *   1. CREDS-FREE FLOOR IS THE DEFAULT — with NO seam override, `cluster()` clusters under the
 *      deterministic token-Jaccard floor (synonyms that share no tokens DON'T merge) and `propose()`
 *      reconciles under the exact-URL floor (a different-URL near-paraphrase mints a novel route).
 *      The offline behavior is unchanged.
 *   2. THE OPT-IN UPGRADE IS WIRED — selecting the embedding-cosine backend via `seams.similarity`
 *      makes the SAME `cluster()` MERGE the synonyms (the pipeline warmed the seam, so the sync score
 *      reads real vectors), and selecting the semantic resolver via `seams.nearDuplicate` makes the
 *      SAME `propose()` MERGE the near-paraphrase to the existing route (a gap) instead of a thin page.
 *
 * The LIVE/real-API confirmation of the SAME seams (against OpenAI) lives in
 * test/live/seams-live.live.test.ts (gated on `hasCred`); these are the creds-free unit proofs that
 * the WIRING (selection + warming) is correct (CON-001, NFR-006).
 */

import { describe, expect, it } from 'vitest';

import { createSynthesisPipeline } from '../src/pipeline.js';
import {
  createEmbeddingCosineBackend,
  createSemanticNearDuplicateResolver,
  isWarmable,
  warmSeam,
  exactUrlResolver,
  tokenJaccardBackend,
  DEFAULT_COSINE_CLUSTER_THRESHOLD,
  type IntentEmbedder,
  type DemandLedger,
  type RouteManifest,
} from '../src/index.js';
import { proposeOrGap, proposeOrGapAsync } from '../src/synthesis/propose.js';
import { InMemoryEverStore } from '../src/store.js';
import {
  cluster,
  emptyGrounding,
  FIXED_NOW,
  ledgerEntry,
  makeSpool,
  mockEvals,
  mockPreview,
} from './helpers.js';

/**
 * A deterministic fake embedder (NO network): job/career synonyms map to a near-identical vector,
 * unrelated intents to far ones. Mirrors the fake in embedding-judge.test.ts so the wiring is proven
 * with exactly the seam contract the live embedder satisfies.
 */
function fakeEmbedder(): IntentEmbedder & { warmedBatches: string[][] } {
  const warmedBatches: string[][] = [];
  const vec = (intent: string): number[] => {
    const i = intent.toLowerCase();
    if (i.includes('job') || i.includes('career')) return [1, 0.02, 0];
    if (i.includes('pasta') || i.includes('recipe')) return [0, 0, 1];
    if (i.includes('react') && i.includes('remote')) return [0.9, 0.4, 0];
    return [0.1, 0.9, 0.1];
  };
  return {
    id: 'fake',
    warmedBatches,
    async embed(intent) {
      return vec(intent);
    },
    async embedMany(intents) {
      warmedBatches.push([...intents]);
      return intents.map(vec);
    },
  };
}

/** The two-synonym ledger: "jobs" and "careers" share NO tokens, so token-Jaccard scores them 0. */
function synonymLedger(): DemandLedger {
  return {
    version: 'v1',
    entries: [
      ledgerEntry({ intent: 'jobs', count: 5, exemplars: ['a'] }),
      ledgerEntry({ intent: 'careers', count: 4, exemplars: ['b'] }),
    ],
  };
}

/**
 * A permissive anomaly config: these tests isolate the SIMILARITY/RESOLVER seam selection + warming,
 * not the FR-016 anomaly gate (covered in its own suite). Without this, the pipeline's anomaly gate
 * would drop the tiny single-exemplar synonym clusters as manufactured demand and mask the seam result.
 */
const PERMISSIVE_ANOMALY = {
  anomaly: { minDemand: 0, minDistinctExemplars: 0, minSourceDiversityEntropy: 0 },
} as const;

// ===========================================================================
// CLUSTER seam (pipeline.ts cluster()) — selectable via deps.seams.similarity.
// ===========================================================================

describe('pipeline.cluster — similarity seam is selectable, floor is the default (creds-free)', () => {
  it('DEFAULT (no seam) clusters under the token-Jaccard FLOOR: synonyms stay APART (2 clusters)', async () => {
    const pipeline = createSynthesisPipeline({
      store: new InMemoryEverStore(),
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
      config: PERMISSIVE_ANOMALY,
    });
    const clusters = await pipeline.cluster(synonymLedger());
    // The deterministic floor: "jobs" and "careers" share no tokens → similarity 0 → two clusters.
    expect(clusters).toHaveLength(2);
  });

  it('OPT-IN embedding-cosine backend (selected via seams.similarity) MERGES the synonyms (1 cluster)', async () => {
    const embedder = fakeEmbedder();
    const backend = createEmbeddingCosineBackend(embedder);
    const pipeline = createSynthesisPipeline({
      store: new InMemoryEverStore(),
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
      config: PERMISSIVE_ANOMALY,
      // Select the semantic upgrade + lower the join threshold to the cosine band.
      seams: { similarity: backend },
      cluster: { threshold: DEFAULT_COSINE_CLUSTER_THRESHOLD },
    });
    const clusters = await pipeline.cluster(synonymLedger());
    // The pipeline WARMED the backend before the sync clusterer ran (else score()→0 and this would be
    // 2). One cluster ⇒ the synonyms merged — exactly what token-Jaccard can never do.
    expect(clusters).toHaveLength(1);
    // And it warmed via the embedder (the wiring actually pre-embedded the ledger's intents).
    expect(embedder.warmedBatches.flat()).toEqual(expect.arrayContaining(['jobs', 'careers']));
  });

  it('an injected embedding backend left UN-warmed by the pipeline would be inert — warming is what makes the opt-in real', async () => {
    // Sanity anchor for the claim above: the SAME backend, NOT warmed, scores synonyms 0 (fail-safe).
    const backend = createEmbeddingCosineBackend(fakeEmbedder());
    expect(backend.score('jobs', 'careers')).toBe(0);
    // After warming (what pipeline.cluster does for us) the score clears the cosine threshold.
    await backend.warm(['jobs', 'careers']);
    expect(backend.score('jobs', 'careers')).toBeGreaterThan(DEFAULT_COSINE_CLUSTER_THRESHOLD);
  });
});

// ===========================================================================
// PROPOSE seam (pipeline.ts propose()) — selectable via deps.seams.nearDuplicate.
// ===========================================================================

const NEAR_DUP_MANIFEST: RouteManifest = {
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

/** A viable check whose URL differs from the existing route but whose intent is a near-paraphrase. */
const NEAR_DUP_CHECK = {
  cluster: cluster({ candidateIntent: 'remote react roles', weight: 9 }),
  canAnswerFaithfully: true as const,
  groundingQuery: 'remote react roles',
  faithfulness: 0.9,
};

describe('pipeline.propose — near-duplicate seam is selectable, floor is the default (creds-free)', () => {
  async function pipelineWith(seams?: { nearDuplicate: ReturnType<typeof createSemanticNearDuplicateResolver> }) {
    const store = new InMemoryEverStore();
    await store.writeManifest(NEAR_DUP_MANIFEST);
    return createSynthesisPipeline({
      store,
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
      ...(seams ? { seams } : {}),
    });
  }

  it('DEFAULT (no seam) reconciles under the exact-URL FLOOR: a different-URL paraphrase → a NOVEL route', async () => {
    const pipeline = await pipelineWith();
    const result = await pipeline.propose(NEAR_DUP_CHECK);
    // The deterministic floor only catches EXACT url collisions; a different URL mints a new route.
    expect(result).toHaveProperty('url');
    expect((result as { url: string }).url).toBe('/remote-react-roles');
  });

  it('OPT-IN semantic resolver (selected via seams.nearDuplicate) MERGES the paraphrase to the existing route (gap)', async () => {
    // threshold 0.9: the fake puts both "remote react" intents at the same vector → cosine ~1 ≥ 0.9.
    const resolver = createSemanticNearDuplicateResolver(fakeEmbedder(), { threshold: 0.9 });
    const pipeline = await pipelineWith({ nearDuplicate: resolver });
    const result = await pipeline.propose(NEAR_DUP_CHECK);
    // The pipeline WARMED the resolver over [candidate intent, ...active route intents] before the sync
    // resolve, so the overlap is seen and the proposal MERGES into the existing route's IA — a gap, not
    // a thin near-duplicate page (FR-006/007).
    expect(result).toHaveProperty('reason');
    expect((result as { exemplars: string[] }).exemplars[0]).toBe(
      'semantic-overlap-with:/remote-react-jobs',
    );
  });

  it('the semantic resolver still proposes a NOVEL route for a genuinely different intent (no false merge)', async () => {
    const resolver = createSemanticNearDuplicateResolver(fakeEmbedder(), { threshold: 0.9 });
    const store = new InMemoryEverStore();
    await store.writeManifest(NEAR_DUP_MANIFEST);
    const pipeline = createSynthesisPipeline({
      store,
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
      seams: { nearDuplicate: resolver },
    });
    const out = await pipeline.propose({
      ...NEAR_DUP_CHECK,
      cluster: cluster({ candidateIntent: 'italian pasta recipes', weight: 9 }),
      groundingQuery: 'italian pasta recipes',
    });
    expect(out).toHaveProperty('url');
    expect((out as { url: string }).url).toBe('/italian-pasta-recipes');
  });
});

// ===========================================================================
// proposeOrGapAsync — the direct-caller convenience that warms a warmable resolver.
// ===========================================================================

describe('proposeOrGapAsync — warms a warmable resolver; no-op for the floor', () => {
  it('warms the semantic resolver so a direct caller gets the merge (no manual warm)', async () => {
    const resolver = createSemanticNearDuplicateResolver(fakeEmbedder(), { threshold: 0.9 });
    // Direct (no pipeline) + NOT pre-warmed: the SYNC proposeOrGap would fail-safe to a novel route.
    const sync = proposeOrGap(NEAR_DUP_CHECK, { manifest: NEAR_DUP_MANIFEST, nearDuplicate: resolver });
    expect(sync).toHaveProperty('url'); // un-warmed → cosine 0 → novel (the documented fail-safe)

    // The async convenience warms it first → the overlap is seen → a merge gap.
    const fresh = createSemanticNearDuplicateResolver(fakeEmbedder(), { threshold: 0.9 });
    const async = await proposeOrGapAsync(NEAR_DUP_CHECK, {
      manifest: NEAR_DUP_MANIFEST,
      nearDuplicate: fresh,
    });
    expect(async).toHaveProperty('reason');
    expect((async as { exemplars: string[] }).exemplars[0]).toBe(
      'semantic-overlap-with:/remote-react-jobs',
    );
  });

  it('is identical to proposeOrGap for the deterministic exact-URL floor (no override)', async () => {
    const out = await proposeOrGapAsync(NEAR_DUP_CHECK, { manifest: NEAR_DUP_MANIFEST });
    expect(out).toEqual(proposeOrGap(NEAR_DUP_CHECK, { manifest: NEAR_DUP_MANIFEST }));
  });
});

// ===========================================================================
// warmSeam / isWarmable — the bridge predicate.
// ===========================================================================

describe('warmSeam / isWarmable — floor seams are NOT warmable (warm is a no-op)', () => {
  it('the token-Jaccard + exact-URL FLOOR seams are not warmable', () => {
    expect(isWarmable(tokenJaccardBackend)).toBe(false);
    expect(isWarmable(exactUrlResolver)).toBe(false);
  });

  it('the embedding-cosine + semantic resolver upgrades ARE warmable', () => {
    expect(isWarmable(createEmbeddingCosineBackend(fakeEmbedder()))).toBe(true);
    expect(isWarmable(createSemanticNearDuplicateResolver(fakeEmbedder()))).toBe(true);
  });

  it('warmSeam over a floor seam resolves without touching it (no throw, no embed)', async () => {
    // No embedder is reachable through a floor seam, so this is purely a no-op proof.
    await expect(warmSeam(tokenJaccardBackend, ['jobs', 'careers'])).resolves.toBeUndefined();
    await expect(warmSeam(exactUrlResolver, ['x'])).resolves.toBeUndefined();
  });

  it('warmSeam over a warmable backend actually pre-embeds the intents', async () => {
    const embedder = fakeEmbedder();
    const backend = createEmbeddingCosineBackend(embedder);
    await warmSeam(backend, ['jobs', 'careers']);
    // The warmed backend now scores synchronously (the whole point of the bridge).
    expect(backend.score('jobs', 'careers')).toBeGreaterThan(DEFAULT_COSINE_CLUSTER_THRESHOLD);
    expect(embedder.warmedBatches.flat()).toEqual(expect.arrayContaining(['jobs', 'careers']));
  });
});
