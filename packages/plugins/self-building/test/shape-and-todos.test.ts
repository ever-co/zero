/**
 * SHAPE (grow/retire + the shape-vs-truth boundary) + the deferred-depth markers.
 *
 * spec-028 Acceptance Scenario 9 (FR-012): the loop may grow the route set and RETIRE dead routes,
 *   each change reversible.
 * spec-028 Acceptance Scenario 10 (FR-013): a change to WHAT A PAGE ASSERTS about the data is NOT
 *   the loop acting alone — only SHAPE changes flow through `asShapeChange`.
 * spec-028 Acceptance Scenario 11 (FR-014): the manifest is .ever/ DATA — a retire is a reversible
 *   STATUS flip, not a delete; a bad batch is a revert.
 *
 * The model-assisted depth (the M1/M2 seams) is now FULLY REALIZED + tested in the final describe
 * block — every formerly-deferred marker is now a real, passing test (no deferred placeholders remain).
 * Each model leg runs creds-free against a deterministic fake (the seam under test) AND, gated on
 * `it.skipIf(!hasCred('OPENAI_API_KEY'))`, against the REAL OpenAI API when a key is present. The
 * deterministic floors stay the creds-free defaults: the model only ever ENRICHES (seed IA, cluster
 * synonyms, near-dup merge) or NARROWS (shape proposals) behind the SAME interface, never changing the
 * shape-vs-truth boundary or the output types.
 */

import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import {
  activeRoutes,
  findRoute,
  retireRoute,
  upsertRoute,
} from '../src/manifest/route-manifest.js';
import {
  asShapeChange,
  SHAPE_DIMENSIONS,
  createShapeProposer,
  filterByShapeModel,
  createOpenAIShapeModelBackend,
  DEFAULT_SHAPE_MODEL_SCORE,
  type ShapeCandidate,
  type ShapeModelBackend,
} from '../src/shape/propose-shape.js';
import {
  deriveSeedIA,
  deriveSeedIAWithModel,
  createOpenAIFacetClassifier,
  type SeedFacetGrouping,
  type SeedIaClassifier,
} from '../src/genesis/seed-ia.js';
import {
  createEmbeddingCosineBackend,
  createSemanticNearDuplicateResolver,
  createOpenAIEmbedder,
  DEFAULT_COSINE_CLUSTER_THRESHOLD,
  type IntentEmbedder,
} from '../src/synthesis/embedding.js';
import { clusterLedger, jaccardSimilarity } from '../src/synthesis/cluster.js';
import { proposeOrGap } from '../src/synthesis/propose.js';
import { gateAnomaly, sourceDiversityEntropy } from '../src/synthesis/anomaly.js';
import {
  createGitPullRequestManifestWriter,
  type ManifestSink,
} from '../src/seams.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { similarityFnOf } from '../src/seams.js';
import type { GateDeps } from '../src/gate/gate.js';
import type {
  DemandLedger,
  GateResult,
  RouteManifest,
  RouteManifestEntry,
  SeedData,
} from '../src/contracts.js';
import {
  cluster,
  ledgerEntry,
  mockEvals,
  mockPreview,
  passingEvals,
} from './helpers.js';
import { hasCred } from './live/live-creds.ts';

const HAS_OPENAI = hasCred('OPENAI_API_KEY');

function entry(url: string, over: Partial<RouteManifestEntry> = {}): RouteManifestEntry {
  return {
    url,
    intent: `intent for ${url}`,
    groundingQuery: url,
    layout: { kit: 'html', islands: ['directory-index'] },
    origin: 'synthesis',
    status: 'active',
    ...over,
  };
}

const MANIFEST: RouteManifest = {
  version: 'v1',
  routes: [entry('/jobs'), entry('/jobs/acme')],
};

describe('manifest: grow + retire as reversible .ever/ data (FR-012/014)', () => {
  it('upsertRoute adds a route without mutating the input (returns a new versioned manifest)', () => {
    const next = upsertRoute(MANIFEST, entry('/teams'), 'v2');
    expect(next.version).toBe('v2');
    expect(next.routes.map((r) => r.url)).toContain('/teams');
    expect(MANIFEST.routes.map((r) => r.url)).not.toContain('/teams'); // input untouched
  });

  it('upsertRoute REPLACES an entry at the same URL rather than duplicating it', () => {
    const next = upsertRoute(MANIFEST, entry('/jobs', { intent: 'rebuilt' }), 'v2');
    const jobs = next.routes.filter((r) => r.url === '/jobs');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.intent).toBe('rebuilt');
  });

  it('retireRoute is a reversible STATUS flip, not a delete (the URL stays auditable)', () => {
    const next = retireRoute(MANIFEST, '/jobs/acme', 'v2');
    const acme = next.routes.find((r) => r.url === '/jobs/acme');
    expect(acme).toBeDefined(); // still present in the versioned manifest
    expect(acme?.status).toBe('retired');
    expect(findRoute(next, '/jobs/acme')).toBeUndefined(); // not active any more
    expect(activeRoutes(next).map((r) => r.url)).toEqual(['/jobs']);
  });

  it('retireRoute is a no-op for an unknown URL', () => {
    const next = retireRoute(MANIFEST, '/does-not-exist', 'v2');
    expect(next.routes).toHaveLength(MANIFEST.routes.length);
    expect(activeRoutes(next)).toHaveLength(2);
  });
});

describe('shape-vs-truth boundary: only SHAPE flows through the gate (FR-013)', () => {
  const gate: GateResult = {
    proposal: {
      url: '/teams',
      intent: 'teams',
      groundingQuery: 'teams',
      layout: { kit: 'html', islands: ['directory-index'] },
      sourceCluster: cluster({ candidateIntent: 'teams' }),
    },
    previewUrl: 'https://preview.ever.test/teams',
    evals: passingEvals(0.95),
    decision: 'admit',
    reviewMode: 'reviewed-pr',
  };

  it('every shape change is, by construction, gated + preview-rendered + reversible', () => {
    const change = asShapeChange('route-set', { url: '/teams' }, gate);
    expect(change.dimension).toBe('route-set');
    expect(change.gate.previewUrl).toContain('preview.ever.test'); // carries its preview
    expect(change.gate.decision).toBe('admit');
  });

  it('the five shape dimensions are exactly the spec-028 §14 flexible dimensions (route-set strictest)', () => {
    expect([...SHAPE_DIMENSIONS]).toEqual([
      'route-set',
      'ia-linking',
      'composition',
      'island',
      'rendering',
    ]);
    // There is deliberately NO API to change a page's asserted facts — truth is a reviewed data diff.
  });
});

// ===========================================================================================
// REALIZED model-assisted depth — every former TODO(Mx) is now a REAL, TESTED seam. Each model leg
// runs creds-free with a deterministic fake (the seam under test) AND, gated on `hasCred`, against the
// REAL OpenAI API when a key is present (auto-loaded from the local credentials folder). The deterministic floors
// remain the creds-free defaults — the model only ever ENRICHES/NARROWS behind the SAME interface.
// ===========================================================================================

/** A deterministic fake embedder (mirrors test/embedding-judge.ts): synonyms near, unrelated far. */
function fakeEmbedder(): IntentEmbedder {
  const vec = (intent: string): number[] => {
    const i = intent.toLowerCase();
    if (i.includes('job') || i.includes('career') || i.includes('hiring')) return [1, 0.02, 0];
    if (i.includes('pasta') || i.includes('recipe')) return [0, 0, 1];
    if (i.includes('react') && i.includes('remote')) return [0.92, 0.36, 0];
    return [0.1, 0.9, 0.1];
  };
  return {
    id: 'fake',
    async embed(intent) {
      return vec(intent);
    },
    async embedMany(intents) {
      return intents.map(vec);
    },
  };
}

/** A passing gate: a stable preview URL + four-dimension pass above every shape floor. */
function passingGate(): GateDeps {
  return { preview: mockPreview(), evals: mockEvals({ faithfulness: 0.95 }), config: DEFAULT_CONFIG };
}

// ---------------------------------------------------------------- M1 · seed-ia model-assisted IA

describe('M1 seed-ia: model-assisted faceted/semantic IA — REALIZED behind SeedIaClassifier', () => {
  const SEED: SeedData = {
    content: [
      'content/remote-react-role.md',
      'content/remote-design-role.md',
      'content/onsite-java-role.md',
    ],
    brandTokens: { primary: '#0a0a0a' },
    intents: ['a jobs directory'],
  };

  /** A deterministic fake classifier: groups the seed content into "remote" vs "on-site" facets. */
  const fakeClassifier: SeedIaClassifier = {
    id: 'fake-facets',
    async classify(): Promise<SeedFacetGrouping> {
      return {
        facets: [
          { label: 'remote', members: ['remote-react-role', 'remote-design-role'] },
          { label: 'on-site', members: ['onsite-java-role'] },
        ],
      };
    },
  };

  it('with no classifier falls back to EXACTLY the deterministic floor (creds-free default unchanged)', async () => {
    const floor = deriveSeedIA(SEED);
    const modelled = await deriveSeedIAWithModel(SEED);
    expect(modelled).toEqual(floor);
  });

  it('with a classifier derives a faceted IA: a directory index per discovered facet, content parented under it', async () => {
    const routes = await deriveSeedIAWithModel(SEED, fakeClassifier);
    const urls = routes.map((r) => r.url);
    // The declared-intent index still exists (the model ENRICHES, never replaces — additive).
    expect(urls).toContain('/a-jobs-directory');
    // A directory index per facet, under the primary intent's space.
    expect(urls).toContain('/a-jobs-directory/remote');
    expect(urls).toContain('/a-jobs-directory/on-site');
    // Each content file is parented under its first facet's index.
    expect(urls).toContain('/a-jobs-directory/remote/remote-react-role');
    expect(urls).toContain('/a-jobs-directory/remote/remote-design-role');
    expect(urls).toContain('/a-jobs-directory/on-site/onsite-java-role');
    // Richer than the floor (the floor parents all three under one flat index).
    expect(routes.length).toBeGreaterThan(deriveSeedIA(SEED).length);
  });

  it('asserts NO facts — every faceted entry carries only shape (url/intent/groundingQuery/layout + provenance)', async () => {
    for (const r of await deriveSeedIAWithModel(SEED, fakeClassifier)) {
      expect(Object.keys(r).sort()).toEqual(
        ['groundingQuery', 'indexing', 'intent', 'layout', 'origin', 'status', 'url'].sort(),
      );
      expect(r.origin).toBe('genesis');
    }
  });

  it('drops facets that group no real content, and never strands ungrouped content (FR-001/018)', async () => {
    const bogus: SeedIaClassifier = {
      id: 'bogus',
      async classify() {
        // "invented" members the seed does not contain → that facet is dropped; the floor stands.
        return { facets: [{ label: 'imaginary', members: ['does-not-exist'] }] };
      },
    };
    const routes = await deriveSeedIAWithModel(SEED, bogus);
    expect(routes).toEqual(deriveSeedIA(SEED)); // nothing usable ⇒ exactly the floor
    expect(routes.map((r) => r.url)).not.toContain('/a-jobs-directory/imaginary');
  });

  it('a classifier that THROWS degrades to the deterministic floor (genesis never strands)', async () => {
    const throwing: SeedIaClassifier = {
      id: 'throwing',
      async classify() {
        throw new Error('model down');
      },
    };
    expect(await deriveSeedIAWithModel(SEED, throwing)).toEqual(deriveSeedIA(SEED));
  });

  it.skipIf(!HAS_OPENAI)(
    'LIVE: the real OpenAI facet classifier groups jobs content into semantic facets (richer than the floor)',
    async () => {
      const classifier = createOpenAIFacetClassifier();
      const routes = await deriveSeedIAWithModel(SEED, classifier);
      // The model produced at least one facet index beyond the floor's single declared-intent index.
      const facetIndexes = routes.filter(
        (r) =>
          r.url.startsWith('/a-jobs-directory/') &&
          r.layout.islands.includes('directory-index') &&
          r.url.split('/').length === 3, // /a-jobs-directory/<facet>
      );
      expect(facetIndexes.length).toBeGreaterThan(0);
      // Still a connected, fact-free IA: every content file has a canonical entity page.
      const entityUrls = routes.filter((r) => r.layout.islands.includes('entity-detail'));
      expect(entityUrls.length).toBe(3); // one per content file, de-duplicated
      for (const r of routes) expect(r.origin).toBe('genesis');
    },
    40_000,
  );
});

// ------------------------------------------------------------- M1 · embedding-cosine cluster backend

describe('M1 cluster: embedding-cosine backend behind SimilarityFn — REALIZED', () => {
  const ledger: DemandLedger = {
    version: 'v1',
    entries: [
      ledgerEntry({ intent: 'jobs', count: 5, exemplars: ['a'] }),
      ledgerEntry({ intent: 'careers', count: 4, exemplars: ['b'] }),
    ],
  };

  it('the token-Jaccard DEFAULT keeps synonym intents apart (the gap the embedding backend fills)', () => {
    expect(jaccardSimilarity('jobs', 'careers')).toBe(0);
    expect(clusterLedger(ledger, { similarity: similarityFnOf({ id: 'j', score: jaccardSimilarity }) })).toHaveLength(2);
  });

  it('the embedding-cosine backend (fake embedder) clusters SYNONYMS the token default cannot', async () => {
    const backend = createEmbeddingCosineBackend(fakeEmbedder());
    await backend.warm(['jobs', 'careers']);
    expect(backend.score('jobs', 'careers')).toBeGreaterThan(DEFAULT_COSINE_CLUSTER_THRESHOLD);
    const clusters = clusterLedger(ledger, {
      threshold: DEFAULT_COSINE_CLUSTER_THRESHOLD,
      similarity: similarityFnOf(backend),
    });
    expect(clusters).toHaveLength(1); // jobs + careers merged — only the embedding backend can do this
  });

  it('an un-warmed pair scores 0 (fail-safe inside the synchronous clusterer — never throws)', () => {
    const backend = createEmbeddingCosineBackend(fakeEmbedder());
    expect(backend.score('jobs', 'careers')).toBe(0);
  });

  it.skipIf(!HAS_OPENAI)(
    'LIVE: real OpenAI embeddings cluster "jobs"/"careers" under cosine but leave "pasta" apart',
    async () => {
      const backend = createEmbeddingCosineBackend(createOpenAIEmbedder());
      await backend.warm(['jobs', 'careers', 'pasta recipes']);
      const synonym = backend.score('jobs', 'careers');
      expect(synonym).toBeGreaterThan(DEFAULT_COSINE_CLUSTER_THRESHOLD);
      expect(backend.score('jobs', 'pasta recipes')).toBeLessThan(synonym);
      expect(
        clusterLedger(ledger, {
          threshold: DEFAULT_COSINE_CLUSTER_THRESHOLD,
          similarity: similarityFnOf(backend),
        }),
      ).toHaveLength(1);
    },
    30_000,
  );
});

// --------------------------------------------------------- M1 · semantic near-duplicate resolver

describe('M1 propose: semantic near-duplicate merge beyond exact-URL — REALIZED', () => {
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
  // A near-paraphrase at a DIFFERENT url — exact-URL can't catch it; the semantic resolver must.
  const nearDup = {
    cluster: cluster({ candidateIntent: 'remote react roles', weight: 9 }),
    canAnswerFaithfully: true as const,
    groundingQuery: 'remote react roles',
    faithfulness: 0.9,
  };

  it('the exact-URL DEFAULT mints a thin near-duplicate page (the bug the semantic resolver fixes)', () => {
    const def = proposeOrGap(nearDup, { manifest });
    expect(def).toHaveProperty('url'); // a NEW /remote-react-roles page — a near-duplicate
  });

  it('the semantic resolver (fake embedder) MERGES the near-duplicate to the existing route (gap, not page)', async () => {
    const resolver = createSemanticNearDuplicateResolver(fakeEmbedder(), { threshold: 0.9 });
    await resolver.warm([nearDup.cluster.candidateIntent, ...manifest.routes.map((r) => r.intent)]);
    const sem = proposeOrGap(nearDup, { manifest, nearDuplicate: resolver });
    expect(sem).toHaveProperty('reason'); // a ContentGap, never a thin new page
    expect((sem as { exemplars: string[] }).exemplars[0]).toBe(
      'semantic-overlap-with:/remote-react-jobs',
    );
  });

  it('a genuinely different intent still proposes a NOVEL route (no false merge)', async () => {
    const resolver = createSemanticNearDuplicateResolver(fakeEmbedder(), { threshold: 0.9 });
    const novel = {
      ...nearDup,
      cluster: cluster({ candidateIntent: 'italian pasta recipes', weight: 9 }),
      groundingQuery: 'italian pasta recipes',
    };
    await resolver.warm([novel.cluster.candidateIntent, ...manifest.routes.map((r) => r.intent)]);
    expect(proposeOrGap(novel, { manifest, nearDuplicate: resolver })).toHaveProperty('url');
  });

  it.skipIf(!HAS_OPENAI)(
    'LIVE: a real-embedding near-paraphrase merges to the existing route; a different domain stays novel',
    async () => {
      const resolver = createSemanticNearDuplicateResolver(createOpenAIEmbedder());
      await resolver.warm([nearDup.cluster.candidateIntent, ...manifest.routes.map((r) => r.intent)]);
      const sem = proposeOrGap(nearDup, { manifest, nearDuplicate: resolver });
      expect(sem).toHaveProperty('reason');
      expect((sem as { exemplars: string[] }).exemplars.some((e) => e.startsWith('semantic-overlap-with:/remote-react-jobs'))).toBe(true);

      const novel = {
        ...nearDup,
        cluster: cluster({ candidateIntent: 'italian pasta recipes', weight: 9 }),
        groundingQuery: 'italian pasta recipes',
      };
      await resolver.warm([novel.cluster.candidateIntent, ...manifest.routes.map((r) => r.intent)]);
      expect(proposeOrGap(novel, { manifest, nearDuplicate: resolver })).toHaveProperty('url');
    },
    30_000,
  );
});

// --------------------------------------------------------------- M2 · reviewed-PR manifest writer

// Both cases exercise a real Git origin. Use the same timeout as the Git provider tests.
describe('M2 commit: reviewed-PR opens a PR via the git data-plane; autonomous commits to branch — REALIZED', { timeout: 30_000 }, () => {
  const dirs: string[] = [];
  afterEach(async () => {
    while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

  /** A REAL local bare origin seeded with main carrying an empty manifest (no credential needed). */
  async function makeOrigin(): Promise<string> {
    const bare = await mkdtemp(join(tmpdir(), 'ever-todo-origin-'));
    dirs.push(bare);
    git(bare, 'init', '--quiet', '--bare', '--initial-branch=main');
    const seed = await mkdtemp(join(tmpdir(), 'ever-todo-seed-'));
    dirs.push(seed);
    git(seed, 'clone', '--quiet', bare, '.');
    git(seed, 'config', 'user.email', 'seed@ever-zero.test');
    git(seed, 'config', 'user.name', 'Seed');
    await mkdir(join(seed, '.ever', 'routes'), { recursive: true });
    await writeFile(
      join(seed, '.ever', 'routes', 'manifest.json'),
      `${JSON.stringify({ version: 'v0', routes: [] }, null, 2)}\n`,
      'utf8',
    );
    git(seed, 'add', '-A');
    git(seed, 'commit', '--quiet', '-m', 'seed');
    git(seed, 'push', '--quiet', 'origin', 'main');
    return bare;
  }

  const entry: RouteManifestEntry = {
    url: '/remote-react-jobs',
    intent: 'remote react jobs',
    groundingQuery: 'remote react jobs',
    layout: { kit: 'html', islands: ['directory-index'] },
    origin: 'synthesis',
    status: 'active',
    indexing: 'noindex',
  };
  const nextManifest: RouteManifest = { version: 'v1', routes: [entry] };

  function recordingSink(): ManifestSink & { written: RouteManifest[] } {
    const written: RouteManifest[] = [];
    return {
      written,
      readManifest: async () => written.at(-1),
      writeManifest: async (m) => {
        written.push(m);
      },
    };
  }

  it('reviewed-pr: clone→write→branch→commit→push a REAL branch + open the PR; main + sink NOT advanced', async () => {
    const origin = await makeOrigin();
    const sink = recordingSink();
    const opened: Array<{ branch: string; base: string }> = [];
    const writer = createGitPullRequestManifestWriter({
      repoUrl: origin,
      openPullRequest: async (input) => {
        opened.push({ branch: input.branch, base: input.base });
        return { url: 'https://git.ever.test/pr/7', id: 7 };
      },
    });

    const result = await writer.write(nextManifest, entry, 'reviewed-pr', sink);

    expect(result.landed).toBe('pull-request');
    expect(result.pullRequest).toBe('https://git.ever.test/pr/7');
    expect(opened).toHaveLength(1);
    expect(opened[0]!.base).toBe('main');
    expect(opened[0]!.branch).toMatch(/^ever\/proposal-/);
    // The proposal branch GENUINELY arrived in the bare origin with the manifest commit…
    const blob = git(origin, 'show', `${opened[0]!.branch}:.ever/routes/manifest.json`);
    expect(JSON.parse(blob).routes.map((r: RouteManifestEntry) => r.url)).toContain('/remote-react-jobs');
    // …while main still carries the OLD (empty) manifest (the PR is the review gate)…
    expect(JSON.parse(git(origin, 'show', 'main:.ever/routes/manifest.json')).routes).toHaveLength(0);
    // …and the in-process sink was NOT advanced.
    expect(sink.written).toHaveLength(0);
  });

  it('autonomous: fast-forwards MAIN in the origin and advances the sink (no PR opened)', async () => {
    const origin = await makeOrigin();
    const sink = recordingSink();
    const writer = createGitPullRequestManifestWriter({
      repoUrl: origin,
      openPullRequest: async () => {
        throw new Error('autonomous must never open a PR');
      },
    });

    const result = await writer.write(nextManifest, entry, 'autonomous', sink);

    expect(result.landed).toBe('branch');
    expect(JSON.parse(git(origin, 'show', 'main:.ever/routes/manifest.json')).routes.map((r: RouteManifestEntry) => r.url)).toContain(
      '/remote-react-jobs',
    );
    expect(sink.written).toHaveLength(1);
  });
});

// ------------------------------------------------------------------------ M2 · anomaly detector

describe('M2 anomaly: deterministic detector (rate-limiting + Shannon source-diversity entropy) — REALIZED', () => {
  it('sourceDiversityEntropy is ~1 for evenly-spread sources and ~0 for one dominant source', () => {
    // Three sources, evenly weighted → maximal (normalized) entropy.
    const even = cluster({
      candidateIntent: 'remote jobs',
      members: [ledgerEntry({ intent: 'remote jobs', count: 9, exemplars: ['s1', 's2', 's3'] })],
    });
    expect(sourceDiversityEntropy(even)).toBeCloseTo(1, 6);

    // One source carrying nearly all the weight, two with a sliver → low entropy.
    const skewed = cluster({
      candidateIntent: 'remote jobs',
      members: [
        ledgerEntry({ intent: 'remote jobs', count: 100, exemplars: ['dominant'] }),
        ledgerEntry({ intent: 'remote jobs remote', count: 1, exemplars: ['s2'] }),
        ledgerEntry({ intent: 'remote dev jobs', count: 1, exemplars: ['s3'] }),
      ],
    });
    expect(sourceDiversityEntropy(skewed)).toBeLessThan(0.4);

    // A single distinct source → zero diversity (the strongest manufactured signal).
    const single = cluster({
      candidateIntent: 'spam',
      members: [ledgerEntry({ intent: 'spam', count: 50, exemplars: ['one'] })],
    });
    expect(sourceDiversityEntropy(single)).toBe(0);
  });

  it('BLOCKS a cluster whose weight concentrates in too few sources (low-source-diversity)', () => {
    // Three DISTINCT exemplars (clears the few-exemplars gate, which needs `< 3` to fire) spread across
    // recency windows (no burst), but the weight is astroturfed: one source carries ~88% of it. The
    // low source-diversity damps the raw 17 by 0.25 → 4.25, below minDemand 5 → blocked.
    const astroturf = cluster({
      candidateIntent: 'buy followers cheap',
      members: [
        ledgerEntry({ intent: 'buy followers cheap', count: 15, exemplars: ['botnet'], lastSeen: '2026-06-01T01:00:00.000Z' }),
        ledgerEntry({ intent: 'cheap followers buy', count: 1, exemplars: ['u2'], lastSeen: '2026-06-02T02:00:00.000Z' }),
        ledgerEntry({ intent: 'buy cheap followers', count: 1, exemplars: ['u3'], lastSeen: '2026-06-03T03:00:00.000Z' }),
      ],
    });
    // Sanity: it has enough raw weight + distinct exemplars + recency spread to pass EVERY other gate —
    // only the low source-diversity entropy blocks it (proving the new detector is what fires).
    expect(sourceDiversityEntropy(astroturf)).toBeLessThan(DEFAULT_CONFIG.anomaly.minSourceDiversityEntropy!);
    const verdict = gateAnomaly(astroturf, DEFAULT_CONFIG.anomaly);
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toBe('low-source-diversity');
    // The weight was damped (never the raw 17) — a low-diversity spike cannot drive creation.
    expect(verdict.effectiveWeight).toBeLessThan(17);
    expect(verdict.effectiveWeight).toBeLessThan(DEFAULT_CONFIG.anomaly.minDemand);
  });

  it('ALLOWS genuinely diverse organic demand (high entropy across many distinct sources)', () => {
    const organic = cluster({
      candidateIntent: 'remote react jobs',
      members: [
        ledgerEntry({ intent: 'remote react jobs', count: 4, exemplars: ['a', 'b'], lastSeen: '2026-06-01T09:00:00.000Z' }),
        ledgerEntry({ intent: 'react jobs remote', count: 4, exemplars: ['c', 'd'], lastSeen: '2026-06-02T14:00:00.000Z' }),
        ledgerEntry({ intent: 'remote dev jobs', count: 4, exemplars: ['e', 'f'], lastSeen: '2026-06-03T11:00:00.000Z' }),
      ],
    });
    const verdict = gateAnomaly(organic, DEFAULT_CONFIG.anomaly);
    expect(verdict.allowed).toBe(true);
    expect(verdict.reason).toBe('organic');
    expect(verdict.effectiveWeight).toBe(12); // undamped — real, diverse demand
  });

  it('the entropy floor is configurable and back-compatible (disabling it restores prior behavior)', () => {
    const skewedButLarge = cluster({
      candidateIntent: 'buy followers cheap',
      members: [
        ledgerEntry({ intent: 'buy followers cheap', count: 60, exemplars: ['botnet'], lastSeen: '2026-06-01T01:00:00.000Z' }),
        ledgerEntry({ intent: 'cheap followers buy', count: 2, exemplars: ['u2'], lastSeen: '2026-06-02T02:00:00.000Z' }),
        ledgerEntry({ intent: 'buy cheap followers', count: 2, exemplars: ['u3'], lastSeen: '2026-06-03T03:00:00.000Z' }),
      ],
    });
    // With the entropy floor at 0 the diversity gate never fires; the cluster passes on raw weight.
    const lenient = gateAnomaly(skewedButLarge, {
      ...DEFAULT_CONFIG.anomaly,
      minSourceDiversityEntropy: 0,
    });
    expect(lenient.allowed).toBe(true);
    expect(lenient.reason).toBe('organic');
  });
});

// ------------------------------------------------------- M1 · model-driven shape proposer backend

describe('M1 propose-shape: model-driven ia-linking/composition/island backend — REALIZED behind the same interface', () => {
  // Two co-demanded "remote ..." routes + an unrelated /about; the deterministic floor links the
  // remote pair. A model backend can additionally NARROW which floor candidates survive.
  const MANIFEST: RouteManifest = {
    version: 'v1',
    routes: [
      {
        url: '/remote-jobs',
        intent: 'remote jobs',
        groundingQuery: 'grounding /remote-jobs',
        layout: { kit: 'html', islands: ['directory-index'] },
        origin: 'synthesis',
        status: 'active',
      },
      {
        url: '/remote-internships',
        intent: 'remote internships',
        groundingQuery: 'grounding /remote-internships',
        layout: { kit: 'html', islands: ['directory-index'] },
        origin: 'synthesis',
        status: 'active',
      },
    ],
  };
  const LEDGER: DemandLedger = {
    version: 'dl-1',
    entries: [
      ledgerEntry({ intent: 'remote jobs', count: 6 }),
      ledgerEntry({ intent: 'remote internships', count: 4 }),
    ],
  };

  it('filterByShapeModel with NO backend is the identity (the floor order is preserved, creds-free)', async () => {
    const values = [{ a: 1 }, { a: 2 }, { a: 3 }];
    const out = await filterByShapeModel(
      values.map((v) => ({ candidate: { dimension: 'ia-linking', url: '/x', proposal: {} as never } as ShapeCandidate, value: v })),
      undefined,
    );
    expect(out).toEqual(values);
  });

  it('a model backend DROPS below-floor candidates before the gate (the model narrows the floor set)', async () => {
    // The deterministic floor proposes the one co-demanded link; a model that scores it BELOW the
    // floor removes it — proving the backend is actually consulted, behind the same proposer interface.
    const rejectingModel: ShapeModelBackend = { id: 'reject', async score() { return 0.1; } };
    const proposer = createShapeProposer({
      traffic: { version: 'tr-0', routes: [] },
      manifest: MANIFEST,
      ledger: LEDGER,
      gate: passingGate(),
      model: rejectingModel,
      minModelScore: DEFAULT_SHAPE_MODEL_SCORE,
    });
    expect(await proposer.proposeIaLinking()).toEqual([]); // model pruned the only candidate
  });

  it('a model backend that PASSES the candidate yields the same gated change the floor would (additive)', async () => {
    const passingModel: ShapeModelBackend = { id: 'pass', async score() { return 0.95; } };
    const withModel = createShapeProposer({
      traffic: { version: 'tr-0', routes: [] },
      manifest: MANIFEST,
      ledger: LEDGER,
      gate: passingGate(),
      model: passingModel,
    });
    const floor = createShapeProposer({
      traffic: { version: 'tr-0', routes: [] },
      manifest: MANIFEST,
      ledger: LEDGER,
      gate: passingGate(),
    });
    const modelled = await withModel.proposeIaLinking();
    const floored = await floor.proposeIaLinking();
    expect(modelled).toHaveLength(1);
    expect(floored).toHaveLength(1);
    expect(modelled[0]!.dimension).toBe('ia-linking');
    expect(modelled[0]!.gate.decision).toBe('admit'); // still gated identically (preview + evals)
  });

  it('the model receives the candidate VIEW (dimension + url + proposed layout) — it sees shape, not internals', async () => {
    const seen: ShapeCandidate[] = [];
    const spyModel: ShapeModelBackend = {
      id: 'spy',
      async score(candidate) {
        seen.push(candidate);
        return 1;
      },
    };
    const proposer = createShapeProposer({
      traffic: { version: 'tr-0', routes: [] },
      manifest: MANIFEST,
      ledger: LEDGER,
      gate: passingGate(),
      model: spyModel,
    });
    await proposer.proposeIaLinking();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]!.dimension).toBe('ia-linking');
    expect(seen[0]!.url).toMatch(/^\/remote-/);
    expect(seen[0]!.proposal.layout.islands).toContain('directory-index'); // the proposed shape
  });

  it('a model that THROWS fails OPEN — a flaky model never drops a deterministically-justified change', async () => {
    const flaky: ShapeModelBackend = {
      id: 'flaky',
      async score() {
        throw new Error('model timeout');
      },
    };
    const proposer = createShapeProposer({
      traffic: { version: 'tr-0', routes: [] },
      manifest: MANIFEST,
      ledger: LEDGER,
      gate: passingGate(),
      model: flaky,
    });
    // Fail-open: the floor's candidate survives (the model can only ADD scrutiny, never silently drop).
    expect(await proposer.proposeIaLinking()).toHaveLength(1);
  });

  it.skipIf(!HAS_OPENAI)(
    'LIVE: the real OpenAI shape backend scores a co-demand link and the gated change still ships',
    async () => {
      const proposer = createShapeProposer({
        traffic: { version: 'tr-0', routes: [] },
        manifest: MANIFEST,
        ledger: LEDGER,
        gate: passingGate(),
        model: createOpenAIShapeModelBackend(),
        // A low floor so a reasonable-but-not-perfect model score still admits the obviously-good link.
        minModelScore: 0.2,
      });
      const changes = await proposer.proposeIaLinking();
      expect(changes).toHaveLength(1);
      expect(changes[0]!.dimension).toBe('ia-linking');
      expect(changes[0]!.gate.decision).toBe('admit');
    },
    40_000,
  );
});
