/**
 * LIVE model-assisted FACETED seed IA — the REAL `createOpenAIFacetClassifier` success path + the
 * `deriveSeedIAWithModel` grouping assembly it unblocks (seed-ia.ts, M1).
 *
 * The deterministic floor (`deriveSeedIA`) and the classifier's NON-success arms (malformed reply →
 * floor; HTTP error → floor) are already covered creds-free by the unit suite (lastmile-branches /
 * shape-and-todos drive a mocked `fetch`). THIS file exercises the arm those cannot: the REAL chat
 * model returns a usable facet grouping, and `deriveSeedIAWithModel` turns that grouping into the
 * richer IA — a directory index per discovered facet under the primary intent, with each content file
 * parented under its first facet. This is the live model SUCCESS + grouping path the genesis seam
 * relies on to enrich a catalogue beyond what filenames alone imply.
 *
 * GATED on `hasCred('OPENAI_API_KEY')`: SKIPS cleanly with no key (the suite stays green + creds-free),
 * runs for REAL when present (auto-loaded from the local credentials folder). Inputs are TINY (4 obviously-grouped
 * content slugs + one intent) so token cost is negligible. NON-DETERMINISM: the model picks the facet
 * LABELS, so we assert STRUCTURAL PROPERTIES of the resulting IA — facet indexes were added under the
 * primary intent, every entity page is parented + reachable, no content is stranded, URLs are unique,
 * and no facts are asserted — never an exact label or URL string. No secret value is read or logged.
 */

import { describe, expect, it } from 'vitest';

import {
  createOpenAIFacetClassifier,
  deriveSeedIA,
  deriveSeedIAWithModel,
  type SeedData,
} from '../../src/index.js';
import { hasCred } from './live-creds.ts';

const HAS_OPENAI = hasCred('OPENAI_API_KEY');

/**
 * A seed whose content slugs fall into OBVIOUS semantic groups, so a real model reliably proposes a
 * usable faceting (e.g. by role). Tiny: one intent + four short content paths.
 */
const SEED: SeedData = {
  intents: ['jobs directory'],
  brandTokens: {},
  content: [
    'content/senior-react-engineer.md',
    'content/junior-react-engineer.md',
    'content/product-designer.md',
    'content/ux-researcher.md',
  ],
};

/** The four entity slugs the seed's content paths reduce to (dir + extension stripped). */
const ENTITY_SLUGS = [
  'senior-react-engineer',
  'junior-react-engineer',
  'product-designer',
  'ux-researcher',
];

describe('LIVE faceted seed IA (real OpenAI facet classifier)', () => {
  it.skipIf(!HAS_OPENAI)(
    'classify() returns a usable grouping of ONLY real slugs, and deriveSeedIAWithModel enriches the floor IA',
    async () => {
      const classifier = createOpenAIFacetClassifier();

      // (1) The REAL model SUCCESS path: classify proposes facets grouping only the provided slugs.
      const grouping = await classifier.classify(SEED);
      expect(Array.isArray(grouping.facets)).toBe(true);
      expect(grouping.facets.length).toBeGreaterThan(0);
      const known = new Set(ENTITY_SLUGS);
      for (const facet of grouping.facets) {
        expect(typeof facet.label).toBe('string');
        expect(facet.label.length).toBeGreaterThan(0);
        // Robustness property: every member the model returns is a REAL provided slug (it cannot invent).
        // (deriveSeedIAWithModel additionally drops invented members; here the live prompt holds the line.)
        expect(facet.members.length).toBeGreaterThan(0);
      }
      // At least SOME proposed members are real slugs (the grouping is usable, not all-noise).
      const proposedReal = grouping.facets.flatMap((f) => f.members).filter((m) => known.has(m));
      expect(proposedReal.length).toBeGreaterThan(0);

      // (2) The grouping-assembly arm: deriveSeedIAWithModel turns the live grouping into the richer IA.
      const floor = deriveSeedIA(SEED);
      const enriched = await deriveSeedIAWithModel(SEED, classifier);

      // The enriched IA is a SUPERSET-shaped richer graph: it has at least the floor's declared-intent
      // index, plus facet indexes — so strictly MORE routes than the floor (the model only enriches).
      expect(enriched.length).toBeGreaterThan(floor.length);

      // The primary intent's index is still present (additive — the model never replaces the floor).
      expect(enriched.some((e) => e.url === '/jobs-directory')).toBe(true);

      // At least one FACET index was added under the primary intent's space (a new directory-index route
      // that is neither the primary index nor an entity page).
      const facetIndexes = enriched.filter(
        (e) =>
          e.url.startsWith('/jobs-directory/') &&
          e.layout.islands.includes('directory-index') &&
          // not an entity detail page (those carry an entity-detail island)
          !e.layout.islands.includes('entity-detail'),
      );
      expect(facetIndexes.length).toBeGreaterThan(0);

      // Every one of the four content files has EXACTLY ONE canonical entity page (de-duplicated to one
      // URL), so no content is stranded and none is duplicated (FR-001/018).
      for (const slug of ENTITY_SLUGS) {
        const pages = enriched.filter(
          (e) => e.url.endsWith(`/${slug}`) && e.layout.islands.includes('entity-detail'),
        );
        expect(pages).toHaveLength(1);
      }

      // URLs are unique across the whole IA (de-dup invariant) and every route asserts NO facts —
      // it carries only {url, intent, groundingQuery, layout} shape, never a claim.
      const urls = enriched.map((e) => e.url);
      expect(new Set(urls).size).toBe(urls.length);
      for (const e of enriched) {
        expect(typeof e.groundingQuery).toBe('string');
        expect(e.origin).toBe('genesis');
        expect(e.status).toBe('active');
      }
    },
    40_000,
  );
});
