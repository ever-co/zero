/**
 * Creds-free UNIT proofs for the model-backed seams (B1/B2/B5/B6). These exercise the SAME code the
 * live tests drive but with an INJECTED deterministic fake embedder / a stubbed `fetch`, so the logic
 * (cosine, caching, batching, near-dup merge, JSON parsing, corpus retrieval) is covered with NO key
 * and NO network — the package stays green and creds-free (CON-001). The live `*.live.test.ts` proofs
 * add the REAL-API confirmation on top.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  createOpenAIEmbedder,
  createEmbeddingCosineBackend,
  createSemanticNearDuplicateResolver,
  createOpenAIEvalHarness,
  createCorpusGroundingPath,
  cosineSimilarity,
  similarityFnOf,
  clusterLedger,
  DEFAULT_COSINE_CLUSTER_THRESHOLD,
  type IntentEmbedder,
  type DemandLedger,
  type RouteManifest,
  type RouteProposal,
} from '../src/index.js';
import { proposeOrGap } from '../src/synthesis/propose.js';
import { cluster, ledgerEntry } from './helpers.js';

/** A deterministic fake embedder: synonyms map to near-identical vectors; unrelated to far ones. */
function fakeEmbedder(): IntentEmbedder & { calls: string[][] } {
  const calls: string[][] = [];
  const vec = (intent: string): number[] => {
    const i = intent.toLowerCase();
    if (i.includes('job') || i.includes('career')) return [1, 0.02, 0];
    if (i.includes('pasta') || i.includes('recipe')) return [0, 0, 1];
    if (i.includes('react') && i.includes('remote')) return [0.9, 0.4, 0];
    return [0.1, 0.9, 0.1];
  };
  return {
    id: 'fake',
    calls,
    async embed(intent) {
      return vec(intent);
    },
    async embedMany(intents) {
      calls.push([...intents]);
      return intents.map(vec);
    },
  };
}

describe('cosineSimilarity (pure)', () => {
  it('is 1 for identical, ~0 for orthogonal, clamped to [0,1]', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 6);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    // opposed vectors clamp to 0 (never negative).
    expect(cosineSimilarity([1, 0], [-1, 0])).toBe(0);
    // length mismatch / empty → 0 (fail-safe).
    expect(cosineSimilarity([1], [1, 2])).toBe(0);
    expect(cosineSimilarity([], [])).toBe(0);
  });
});

describe('B1 embedding-cosine backend (injected fake embedder)', () => {
  it('scores synonyms high and unrelated low; clusters synonyms but not unrelated', async () => {
    const backend = createEmbeddingCosineBackend(fakeEmbedder());
    await backend.warm(['jobs', 'careers', 'pasta recipes']);
    expect(backend.score('jobs', 'careers')).toBeGreaterThan(DEFAULT_COSINE_CLUSTER_THRESHOLD);
    expect(backend.score('jobs', 'pasta recipes')).toBeLessThan(DEFAULT_COSINE_CLUSTER_THRESHOLD);

    const ledger: DemandLedger = {
      version: 'v1',
      entries: [
        ledgerEntry({ intent: 'jobs', count: 5 }),
        ledgerEntry({ intent: 'careers', count: 4 }),
      ],
    };
    const clusters = clusterLedger(ledger, {
      threshold: DEFAULT_COSINE_CLUSTER_THRESHOLD,
      similarity: similarityFnOf(backend),
    });
    expect(clusters).toHaveLength(1); // synonyms merged — token-Jaccard could never do this
  });

  it('an un-warmed pair scores 0 (fail-safe, no throw inside the sync clusterer)', () => {
    const backend = createEmbeddingCosineBackend(fakeEmbedder());
    expect(backend.score('jobs', 'careers')).toBe(0);
  });
});

describe('B2 semantic near-duplicate resolver (injected fake embedder)', () => {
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
  const check = {
    cluster: cluster({ candidateIntent: 'remote react roles', weight: 9 }),
    canAnswerFaithfully: true as const,
    groundingQuery: 'remote react roles',
    faithfulness: 0.9,
  };

  it('merges a near-duplicate intent to the existing route (gap), not a new page', async () => {
    const resolver = createSemanticNearDuplicateResolver(fakeEmbedder(), { threshold: 0.9 });
    await resolver.warm([check.cluster.candidateIntent, ...manifest.routes.map((r) => r.intent)]);
    const sem = proposeOrGap(check, { manifest, nearDuplicate: resolver });
    expect(sem).toHaveProperty('reason');
    expect((sem as { exemplars: string[] }).exemplars[0]).toBe(
      'semantic-overlap-with:/remote-react-jobs',
    );
  });

  it('leaves a genuinely different intent as a novel route proposal', async () => {
    const resolver = createSemanticNearDuplicateResolver(fakeEmbedder(), { threshold: 0.9 });
    const other = {
      ...check,
      cluster: cluster({ candidateIntent: 'pasta recipes', weight: 9 }),
      groundingQuery: 'pasta recipes',
    };
    await resolver.warm([other.cluster.candidateIntent, ...manifest.routes.map((r) => r.intent)]);
    const out = proposeOrGap(other, { manifest, nearDuplicate: resolver });
    expect(out).toHaveProperty('url');
  });
});

describe('OpenAI embedder (stubbed fetch) — caching + batching', () => {
  it('batches uncached intents in one request and caches by intent string', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [0, 1] }] }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const embedder = createOpenAIEmbedder({ apiKey: 'sk-test', fetchImpl });
    const [a, b] = await embedder.embedMany(['jobs', 'careers']);
    expect(a).toEqual([1, 0]);
    expect(b).toEqual([0, 1]);
    // second call for an already-cached intent makes NO new request.
    await embedder.embed('jobs');
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });
});

describe('B5 corpus grounding path (creds-free retrieval)', () => {
  const corpus = [
    { id: 'd1', text: 'Remote React engineer hiring, TypeScript, distributed.' },
    { id: 'd2', text: 'Italian pasta carbonara recipe.' },
  ];
  const grounding = createCorpusGroundingPath(corpus);

  it('retrieves refs for a backed query and nothing for an unbacked one', async () => {
    const backed = await grounding.retrieve('remote react engineer');
    expect(backed.length).toBeGreaterThan(0);
    expect((backed[0] as { id: string }).id).toBe('d1');
    const unbacked = await grounding.retrieve('used car dealership financing');
    expect(unbacked).toHaveLength(0);
  });
});

describe('B5/B6 eval harness (stubbed fetch) — JSON parse + clamp', () => {
  function harnessReturning(content: string) {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 }),
    ) as unknown as typeof fetch;
    return createOpenAIEvalHarness({ apiKey: 'sk-test', fetchImpl });
  }

  it('judgeFaithfulness parses a fenced JSON reply and clamps to [0,1]', async () => {
    const h = harnessReturning('```json\n{"faithfulness": 1.4}\n```');
    expect(await h.judgeFaithfulness('remote react jobs', [{ id: 'd1' }])).toBe(1);
  });

  it('judgeFaithfulness short-circuits to 0 with no refs (never calls the model)', async () => {
    const h = harnessReturning('{"faithfulness": 0.9}');
    expect(await h.judgeFaithfulness('anything', [])).toBe(0);
  });

  it('scoreProposal parses the four dimensions (pass/fail + clamp)', async () => {
    const h = harnessReturning(
      'Here you go: {"faithfulness": 0.91, "policy": "pass", "a11y": "PASS", "linkIntegrity": "fail"}',
    );
    const proposal: RouteProposal = {
      url: '/x',
      intent: 'x',
      groundingQuery: 'x',
      layout: { kit: 'html', islands: ['directory-index'] },
      sourceCluster: cluster({ candidateIntent: 'x', weight: 5 }),
    };
    const evals = await h.scoreProposal(proposal, 'https://preview/x');
    expect(evals).toEqual({
      faithfulness: 0.91,
      policy: 'pass',
      a11y: 'pass',
      linkIntegrity: 'fail',
    });
  });
});
