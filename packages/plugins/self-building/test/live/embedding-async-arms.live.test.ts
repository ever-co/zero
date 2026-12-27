/**
 * LIVE embedding ASYNC-CONVENIENCE arms — the `scoreAsync` / `resolveAsync` (+ implicit `warm`) paths
 * of the REAL OpenAI-backed semantic seams (embedding.ts B1/B2).
 *
 * The seams' SYNCHRONOUS contract paths (`backend.score` after an explicit `warm`, `resolver.resolve`
 * after an explicit `warm`) are already proved live by seams-live.live.test.ts. THIS file exercises the
 * complementary ASYNC convenience arms a caller uses when it compares pairs / resolves a proposal AD HOC
 * (no pre-warm pass): {@link EmbeddingCosineBackend.scoreAsync} embeds the pair on demand then scores it,
 * and {@link SemanticNearDuplicateResolver.resolveAsync} warms [proposal intent, ...active route intents]
 * then resolves — including the url-collision shortcut and the best-overlap tracking inside `resolve`.
 * These are the real model-backed arms the offline pipeline cannot reach, so a regression here would
 * silently break ad-hoc semantic comparison across the synthesis surface.
 *
 * GATED on `hasCred('OPENAI_API_KEY')`: SKIPS cleanly with no key (the suite stays green + creds-free),
 * runs for REAL when the key is present (auto-loaded from the local credentials folder). Inputs are TINY (a few
 * short intents + a two-route manifest) so token cost is negligible. NON-DETERMINISM: asserts PROPERTIES
 * (ranking sanity, finite scores in [0,1], the correct merge/novel outcome) — never exact bytes. No
 * secret value is read or logged here.
 */

import { describe, expect, it } from 'vitest';

import {
  createOpenAIEmbedder,
  createEmbeddingCosineBackend,
  createSemanticNearDuplicateResolver,
  type RouteManifest,
} from '../../src/index.js';
import { cluster } from '../helpers.js';
import { hasCred } from './live-creds.ts';

const HAS_OPENAI = hasCred('OPENAI_API_KEY');

describe('LIVE embedding async-convenience arms (real OpenAI embeddings)', () => {
  it.skipIf(!HAS_OPENAI)(
    'scoreAsync embeds a pair on demand (no pre-warm) and ranks synonyms above an unrelated pair',
    async () => {
      const backend = createEmbeddingCosineBackend(createOpenAIEmbedder());

      // scoreAsync warms [a,b] internally then scores synchronously — no caller-side warm() pass.
      const synonyms = await backend.scoreAsync('jobs', 'careers');
      const unrelated = await backend.scoreAsync('jobs', 'pasta recipes');

      // Real vectors → finite cosine clamped to [0,1]; synonyms beat the unrelated pair by a clear margin.
      for (const s of [synonyms, unrelated]) {
        expect(Number.isFinite(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
      }
      expect(synonyms).toBeGreaterThan(unrelated);
      expect(synonyms - unrelated).toBeGreaterThan(0.08);

      // The warm cache is shared: a repeat scoreAsync of the same pair returns the same value (idempotent).
      expect(await backend.scoreAsync('jobs', 'careers')).toBeCloseTo(synonyms, 6);
    },
    40_000,
  );

  it.skipIf(!HAS_OPENAI)(
    'resolveAsync warms proposal + active route intents on demand and MERGES a near-paraphrase to the best route',
    async () => {
      const resolver = createSemanticNearDuplicateResolver(createOpenAIEmbedder());

      // A two-route manifest: ONE near-paraphrase target + ONE unrelated route. resolve() must iterate
      // both, track the BEST overlap, and merge to the near-paraphrase route (not the unrelated one).
      const manifest: RouteManifest = {
        version: 'v1',
        routes: [
          {
            url: '/italian-recipes',
            intent: 'italian pasta recipes',
            groundingQuery: 'italian pasta recipes',
            layout: { kit: 'html', islands: ['directory-index'] },
            origin: 'genesis',
            status: 'active',
          },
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

      // A proposal whose URL DIFFERS from every route but whose intent paraphrases /remote-react-jobs.
      const nearDup = {
        url: '/react-jobs-remote',
        intent: 'react jobs that are remote',
        groundingQuery: 'react jobs that are remote',
        layout: { kit: 'html', islands: ['directory-index'] },
        sourceCluster: cluster({ candidateIntent: 'react jobs that are remote', weight: 9 }),
      };

      // resolveAsync warms [proposal intent, ...active route intents] then resolves — no caller warm().
      const outcome = await resolver.resolveAsync(nearDup as never, manifest);

      // Property: it MERGED (duplicate), and to the BEST-overlapping route (the jobs route, not pasta).
      expect(outcome.kind).toBe('duplicate');
      const gap = (outcome as { gap: { exemplars: string[] } }).gap;
      expect(gap.exemplars.some((e) => e.startsWith('semantic-overlap-with:/remote-react-jobs'))).toBe(
        true,
      );
      // The cosine exemplar is a real, finite score in [0,1] above the merge threshold.
      const cosLine = gap.exemplars.find((e) => e.startsWith('cosine:'));
      expect(cosLine).toBeDefined();
      const cos = Number(cosLine!.slice('cosine:'.length));
      expect(Number.isFinite(cos)).toBe(true);
      expect(cos).toBeGreaterThan(0.5);
      expect(cos).toBeLessThanOrEqual(1);
    },
    40_000,
  );

  it.skipIf(!HAS_OPENAI)(
    'resolveAsync returns NOVEL for a genuinely distinct intent (no false merge) and is a no-op against an empty manifest',
    async () => {
      const resolver = createSemanticNearDuplicateResolver(createOpenAIEmbedder());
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

      // A clearly different intent → NOVEL (the proposal itself is carried through, never dropped).
      const distinct = {
        url: '/arctic-tern-migration',
        intent: 'arctic tern migration patterns',
        groundingQuery: 'arctic tern migration patterns',
        layout: { kit: 'html', islands: ['directory-index'] },
        sourceCluster: cluster({ candidateIntent: 'arctic tern migration patterns', weight: 9 }),
      };
      const novel = await resolver.resolveAsync(distinct as never, manifest);
      expect(novel.kind).toBe('novel');
      expect((novel as { proposal: { url: string } }).proposal.url).toBe('/arctic-tern-migration');

      // With NO routes to compare against, resolveAsync warms only the proposal intent and returns NOVEL.
      const emptyManifest: RouteManifest = { version: 'v1', routes: [] };
      const novelEmpty = await resolver.resolveAsync(distinct as never, emptyManifest);
      expect(novelEmpty.kind).toBe('novel');
    },
    40_000,
  );
});
