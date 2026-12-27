/**
 * The spec-OPEN synthesis swap-points (028 P2), now realized as TYPED extension points.
 *
 * Each of the four open decision points is a typed interface PLUS a deterministic default adapter:
 *   - SemanticSimilarityBackend  (clustering)            → token-Jaccard default
 *   - NearDuplicateResolver      (propose reconciliation)→ exact-URL default
 *   - IndexingPromotionPolicy    (noindex-until-threshold)→ born-noindex default
 *   - ManifestWriter             (reviewed-PR vs direct) → direct-write default
 *
 * This suite asserts (a) the defaults behave exactly as the prior inline behavior did, (b) an
 * OVERRIDE actually changes the pipeline's output (the seam is wired, not decorative), and (c) the
 * naming alignment — `RouteManifest === SelfBuildingRouteManifest` (one concept, one type).
 *
 * No model, no embedder, no git, no network — only the typed seams (CON-001).
 */

import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SEAMS,
  resolveSeams,
  tokenJaccardBackend,
  exactUrlResolver,
  noindexUntilThresholdPolicy,
  createEngagementThresholdPolicy,
  engagementThresholdPolicy,
  promoteManifestIndexing,
  DEFAULT_PROMOTION_ENGAGEMENT,
  directManifestWriter,
  createFsManifestWriter,
  similarityFnOf,
  type FsLike,
  type IndexingPromotionPolicy,
  type ManifestWriter,
  type NearDuplicateResolver,
  type RouteEngagement,
  type RouteManifest,
  type SelfBuildingRouteManifest,
  type RouteManifestEntry,
  type RouteProposal,
} from '../src/index.js';
import { proposeOrGap } from '../src/synthesis/propose.js';
import { commitGate, entryFromGate } from '../src/gate/commit.js';
import { clusterLedger } from '../src/synthesis/cluster.js';
import { InMemoryEverStore } from '../src/store.js';
import { cluster, FIXED_NOW, ledgerEntry, passingEvals } from './helpers.js';

function proposal(over: Partial<RouteProposal> = {}): RouteProposal {
  return {
    url: '/remote-react-jobs',
    intent: 'remote react jobs',
    groundingQuery: 'remote react jobs',
    layout: { kit: 'html', islands: ['directory-index'] },
    sourceCluster: cluster({ candidateIntent: 'remote react jobs', weight: 10 }),
    ...over,
  };
}

const gateAdmit = (p: RouteProposal) =>
  ({
    proposal: p,
    previewUrl: 'https://preview.ever.test/x',
    evals: passingEvals(0.95),
    decision: 'admit' as const,
    reviewMode: 'reviewed-pr' as const,
  });

// ===========================================================================
// 028 naming alignment: one concept, one type.
// ===========================================================================

describe('028 naming: RouteManifest === SelfBuildingRouteManifest (aligned re-export)', () => {
  it('both names are assignable to each other (the same declaration, no re-aliasing needed)', () => {
    const m: RouteManifest = { version: 'v1', routes: [] };
    // If these were two different types this assignment would not typecheck.
    const sb: SelfBuildingRouteManifest = m;
    const back: RouteManifest = sb;
    expect(back).toBe(m);
  });
});

// ===========================================================================
// 1. similarity backend.
// ===========================================================================

describe('SemanticSimilarityBackend seam (clustering)', () => {
  it('the default is token-Jaccard and the DEFAULT_SEAMS set points at it', () => {
    expect(DEFAULT_SEAMS.similarity).toBe(tokenJaccardBackend);
    expect(tokenJaccardBackend.id).toBe('token-jaccard');
    // identical tokens → 1; disjoint → 0 (deterministic, NFR-006).
    expect(tokenJaccardBackend.score('remote react jobs', 'remote react jobs')).toBe(1);
    expect(tokenJaccardBackend.score('alpha', 'omega')).toBe(0);
  });

  it('similarityFnOf adapts a backend into the SimilarityFn the clusterer accepts', () => {
    const fn = similarityFnOf(tokenJaccardBackend);
    expect(fn('a b', 'a b')).toBe(1);
  });

  it('an override backend changes which misses cluster together (the seam is wired)', () => {
    // Two unrelated intents: token-Jaccard keeps them apart; a "merge everything" backend collapses
    // them into one. Tested at clusterLedger (the unit the similarity seam feeds) so the assertion is
    // about the SIMILARITY decision, independent of the downstream anomaly gate.
    const ledger = {
      version: 'v1',
      entries: [
        ledgerEntry({ intent: 'robotics roles', count: 5, exemplars: ['a', 'b', 'c'] }),
        ledgerEntry({ intent: 'ferrari giveaway', count: 5, exemplars: ['d', 'e', 'f'] }),
      ],
    };
    const allSame = { id: 'all-same', score: () => 1 };
    const defaultClusters = clusterLedger(ledger, {
      similarity: similarityFnOf(tokenJaccardBackend),
    });
    const mergedClusters = clusterLedger(ledger, { similarity: similarityFnOf(allSame) });
    expect(defaultClusters.length).toBe(2); // two unrelated intents stay separate
    expect(mergedClusters.length).toBe(1); // the override collapses them into one
  });
});

// ===========================================================================
// 2. near-duplicate resolver.
// ===========================================================================

describe('NearDuplicateResolver seam (propose reconciliation)', () => {
  const viableCheck = {
    cluster: cluster({ candidateIntent: 'remote react jobs', weight: 9 }),
    canAnswerFaithfully: true as const,
    groundingQuery: 'remote react jobs',
    faithfulness: 0.9,
  };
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

  it('the default (exact-URL) records an existing-URL collision as a gap, not a route', () => {
    expect(DEFAULT_SEAMS.nearDuplicate).toBe(exactUrlResolver);
    const result = proposeOrGap(viableCheck, { manifest });
    expect(result).toHaveProperty('reason'); // a ContentGap
    expect((result as { exemplars: string[] }).exemplars).toContain(
      'url-collision-with-existing-route',
    );
  });

  it('a custom resolver can treat a SEMANTIC overlap as a duplicate (override is wired)', () => {
    // Stand-in for the TODO(M1) semantic resolver: flag anything whose intent shares a token.
    const semanticResolver: NearDuplicateResolver = {
      id: 'token-overlap-test',
      resolve(p, m) {
        const overlaps = m?.routes.some((r) =>
          r.intent.split(' ').some((t) => p.intent.split(' ').includes(t)),
        );
        return overlaps
          ? { kind: 'duplicate', gap: { intent: p.intent, demand: 0, reason: 'no-backing-data', exemplars: ['semantic-overlap'] } }
          : { kind: 'novel', proposal: p };
      },
    };
    // A DIFFERENT URL but an overlapping intent → the default would propose it; the semantic one gaps it.
    const novelUrlCheck = {
      ...viableCheck,
      cluster: cluster({ candidateIntent: 'remote python jobs', weight: 9 }),
      groundingQuery: 'remote python jobs',
    };
    const def = proposeOrGap(novelUrlCheck, { manifest });
    const sem = proposeOrGap(novelUrlCheck, { manifest, nearDuplicate: semanticResolver });
    // default (exact-URL): /remote-python-jobs is a NEW url → a novel route proposal.
    expect(def).toHaveProperty('url');
    // semantic override: the intent shares tokens with the existing route → a duplicate gap.
    expect(sem).toHaveProperty('reason');
  });
});

// ===========================================================================
// 3. indexing-promotion policy.
// ===========================================================================

describe('IndexingPromotionPolicy seam (noindex-until-threshold)', () => {
  it('the default is born-noindex and does not auto-promote', () => {
    expect(DEFAULT_SEAMS.indexing).toBe(noindexUntilThresholdPolicy);
    expect(noindexUntilThresholdPolicy.indexingForNew()).toBe('noindex');
    const entry: RouteManifestEntry = {
      url: '/x',
      intent: 'x',
      groundingQuery: 'x',
      layout: { kit: 'html', islands: ['directory-index'] },
      origin: 'synthesis',
      status: 'active',
      indexing: 'noindex',
    };
    expect(noindexUntilThresholdPolicy.promote(entry, { engagement: 9999 })).toBe('noindex');
  });

  it('entryFromGate uses the policy: a custom policy can be born indexed', () => {
    const eager: IndexingPromotionPolicy = {
      id: 'eager-index',
      indexingForNew: () => 'index',
      promote: () => 'index',
    };
    expect(entryFromGate(gateAdmit(proposal())).indexing).toBe('noindex'); // default
    expect(entryFromGate(gateAdmit(proposal()), eager).indexing).toBe('index'); // override
  });
});

// ===========================================================================
// 4. manifest writer (reviewed-PR vs direct).
// ===========================================================================

describe('ManifestWriter seam (reviewed-PR vs direct)', () => {
  it('the default writes directly and reports it landed on the branch', async () => {
    expect(DEFAULT_SEAMS.manifestWriter).toBe(directManifestWriter);
    const store = new InMemoryEverStore();
    const entry = await commitGate(gateAdmit(proposal()), store, { now: FIXED_NOW });
    expect((await store.readManifest())?.routes).toContainEqual(entry);
  });

  it('a custom PR-opening writer is invoked with the gate review mode (override is wired)', async () => {
    const calls: Array<{ mode: string; url: string }> = [];
    const prWriter: ManifestWriter = {
      id: 'pr-test',
      async write(next, entry, mode, sink) {
        calls.push({ mode, url: entry.url });
        await sink.writeManifest(next);
        return { entry, landed: 'pull-request', pullRequest: 'pr/42' };
      },
    };
    const store = new InMemoryEverStore();
    await commitGate(gateAdmit(proposal()), store, { now: FIXED_NOW, writer: prWriter });
    expect(calls).toEqual([{ mode: 'reviewed-pr', url: '/remote-react-jobs' }]);
    // the data still landed in the store (the writer drives the actual write).
    expect((await store.readManifest())?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
  });
});

// ===========================================================================
// 3b. indexing-promotion: the REALIZED engagement-threshold promoter (creds-free).
// ===========================================================================

function synthEntry(over: Partial<RouteManifestEntry> = {}): RouteManifestEntry {
  return {
    url: '/remote-react-jobs',
    intent: 'remote react jobs',
    groundingQuery: 'remote react jobs',
    layout: { kit: 'html', islands: ['directory-index'] },
    origin: 'synthesis',
    status: 'active',
    indexing: 'noindex',
    ...over,
  };
}

describe('engagement-threshold IndexingPromotionPolicy (realized, creds-free)', () => {
  it('is born noindex but promotes once engagement AND faithfulness clear the bar', () => {
    expect(engagementThresholdPolicy.id).toBe('engagement-threshold');
    expect(engagementThresholdPolicy.indexingForNew()).toBe('noindex');
    const entry = synthEntry();
    // below the engagement floor → stays noindex
    expect(engagementThresholdPolicy.promote(entry, { engagement: 1, faithfulness: 0.95 })).toBe('noindex');
    // clears engagement floor AND holds faithfulness → promoted
    expect(
      engagementThresholdPolicy.promote(entry, {
        engagement: DEFAULT_PROMOTION_ENGAGEMENT,
        faithfulness: 0.9,
      }),
    ).toBe('index');
  });

  it('holds a route that has engagement but a REGRESSED faithfulness at noindex', () => {
    const policy = createEngagementThresholdPolicy({ minEngagement: 5, minFaithfulness: 0.8 });
    expect(policy.promote(synthEntry(), { engagement: 100, faithfulness: 0.5 })).toBe('noindex');
    expect(policy.promote(synthEntry(), { engagement: 100, faithfulness: 0.85 })).toBe('index');
  });

  it('never DEMOTES an already-indexed route (promotion is durable)', () => {
    expect(
      engagementThresholdPolicy.promote(synthEntry({ indexing: 'index' }), { engagement: 0 }),
    ).toBe('index');
  });

  it('a custom threshold tunes the engagement floor (the seam is configurable)', () => {
    const eager = createEngagementThresholdPolicy({ minEngagement: 1, minFaithfulness: 0 });
    expect(eager.promote(synthEntry(), { engagement: 1 })).toBe('index');
    const strict = createEngagementThresholdPolicy({ minEngagement: 1000 });
    expect(strict.promote(synthEntry(), { engagement: 999, faithfulness: 1 })).toBe('noindex');
  });
});

describe('promoteManifestIndexing (the realized noindex→index loop step over a manifest)', () => {
  const manifest: RouteManifest = {
    version: 'v1',
    routes: [
      synthEntry({ url: '/a', intent: 'a' }),
      synthEntry({ url: '/b', intent: 'b' }),
      // an authored route must NOT be touched by the synthesis-only promotion loop.
      synthEntry({ url: '/authored', intent: 'authored', origin: 'authored', indexing: 'index' }),
    ],
  };

  it('promotes only the synthesized routes whose signal clears the bar; returns a NEW manifest', () => {
    const signals: Record<string, RouteEngagement> = {
      '/a': { engagement: 50, faithfulness: 0.9 }, // clears → index
      '/b': { engagement: 0 }, // does not clear → noindex
    };
    const next = promoteManifestIndexing(manifest, signals, engagementThresholdPolicy, 'v2');
    expect(next).not.toBe(manifest); // pure: new manifest
    expect(next.version).toBe('v2');
    expect(next.routes.find((r) => r.url === '/a')?.indexing).toBe('index');
    expect(next.routes.find((r) => r.url === '/b')?.indexing).toBe('noindex');
    // authored route is passed through untouched (same reference, no flip).
    const authored = next.routes.find((r) => r.url === '/authored');
    expect(authored?.indexing).toBe('index');
    expect(authored).toBe(manifest.routes[2]); // untouched entry kept by reference
    // original manifest never mutated.
    expect(manifest.routes.find((r) => r.url === '/a')?.indexing).toBe('noindex');
  });

  it('accepts a Map of signals as well as a Record', () => {
    const map = new Map<string, RouteEngagement>([['/a', { engagement: 50, faithfulness: 0.9 }]]);
    const next = promoteManifestIndexing(manifest, map);
    expect(next.routes.find((r) => r.url === '/a')?.indexing).toBe('index');
    expect(next.routes.find((r) => r.url === '/b')?.indexing).toBe('noindex'); // no signal → stays
  });
});

// ===========================================================================
// 4b. manifest writer: the REALIZED filesystem/git-level writer (creds-free).
// ===========================================================================

/** An in-memory FsLike so the fs writer is exercised with NO real disk and NO creds. */
function memFs(): FsLike & { files: Map<string, string>; dirs: Set<string> } {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  return {
    files,
    dirs,
    async mkdir(path) {
      dirs.add(path);
      return undefined;
    },
    async writeFile(path, data) {
      files.set(path, data);
    },
    async readFile(path) {
      const v = files.get(path);
      if (v === undefined) throw new Error(`ENOENT: ${path}`);
      return v;
    },
  };
}

describe('createFsManifestWriter (realized, creds-free fs/git-level PR-vs-direct)', () => {
  function manifestWith(url: string): { next: RouteManifest; entry: RouteManifestEntry } {
    const entry = synthEntry({ url, intent: url.slice(1) });
    return { next: { version: 'v1', routes: [entry] }, entry };
  }

  it('autonomous mode writes the ACTIVE manifest directly AND advances the sink (branch)', async () => {
    const fs = memFs();
    const writer = createFsManifestWriter({ everDir: '/repo/.ever', fs });
    const sinkWrites: RouteManifest[] = [];
    const sink = {
      readManifest: async () => undefined,
      writeManifest: async (m: RouteManifest) => void sinkWrites.push(m),
    };
    const { next, entry } = manifestWith('/remote-react-jobs');
    const result = await writer.write(next, entry, 'autonomous', sink);

    expect(result.landed).toBe('branch');
    expect(result.pullRequest).toBeUndefined();
    // the active manifest file was written on disk (path built with node:path so it is OS-agnostic)...
    const activePath = join('/repo/.ever', 'routes', 'manifest.json');
    expect(fs.files.has(activePath)).toBe(true);
    expect(JSON.parse(fs.files.get(activePath) as string).routes[0].url).toBe('/remote-react-jobs');
    // ...and the in-process sink advanced.
    expect(sinkWrites).toHaveLength(1);
  });

  it('reviewed-pr mode STAGES a proposal file and does NOT advance the active manifest or sink', async () => {
    const fs = memFs();
    const writer = createFsManifestWriter({ everDir: '/repo/.ever', fs });
    const sinkWrites: RouteManifest[] = [];
    const sink = {
      readManifest: async () => undefined,
      writeManifest: async (m: RouteManifest) => void sinkWrites.push(m),
    };
    const { next, entry } = manifestWith('/remote-react-jobs');
    const result = await writer.write(next, entry, 'reviewed-pr', sink);

    const stagedPath = join('/repo/.ever', 'proposals', 'remote-react-jobs.json');
    expect(result.landed).toBe('pull-request');
    expect(result.pullRequest).toBe(stagedPath);
    // the proposal file exists (the reviewable PR diff)...
    expect(fs.files.has(stagedPath)).toBe(true);
    // ...but the ACTIVE manifest is NOT advanced (the review gate) and the sink is untouched.
    expect(fs.files.has(join('/repo/.ever', 'routes', 'manifest.json'))).toBe(false);
    expect(sinkWrites).toHaveLength(0);
  });

  it('honors custom layout paths and writes diff-friendly trailing-newline JSON', async () => {
    const fs = memFs();
    const writer = createFsManifestWriter({
      everDir: '/repo/.ever',
      manifestPath: 'routes.json',
      fs,
    });
    const { next, entry } = manifestWith('/x');
    await writer.write(next, entry, 'autonomous', {
      readManifest: async () => undefined,
      writeManifest: async () => {},
    });
    const body = fs.files.get(join('/repo/.ever', 'routes.json')) as string;
    expect(body.endsWith('\n')).toBe(true);
    expect(JSON.parse(body).routes[0].url).toBe('/x');
  });
});

// ===========================================================================
// resolveSeams.
// ===========================================================================

describe('resolveSeams', () => {
  it('returns the defaults when no override is given', () => {
    expect(resolveSeams()).toEqual(DEFAULT_SEAMS);
  });
  it('merges a partial override over the defaults (only the named seam changes)', () => {
    const eager: IndexingPromotionPolicy = {
      id: 'eager',
      indexingForNew: () => 'index',
      promote: () => 'index',
    };
    const seams = resolveSeams({ indexing: eager });
    expect(seams.indexing).toBe(eager);
    expect(seams.similarity).toBe(tokenJaccardBackend); // untouched
    expect(seams.manifestWriter).toBe(directManifestWriter); // untouched
  });
});
