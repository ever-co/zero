/**
 * LIVE embedder RETRIEVAL-RANKING proof — the core RAG/grounding property the OpenAI embedder must
 * satisfy: a query embedding scores a TOPICALLY-RELEVANT document strictly higher than an OFF-TOPIC one.
 *
 * The existing seams-live.live.test.ts proves the SYNONYM-CLUSTERING property (two paraphrases of the
 * SAME intent merge). This file proves the complementary, equally load-bearing property that powers
 * grounded retrieval ranking: given a user query, the embedder RANKS candidate documents by genuine
 * topical relevance — the relevant doc wins, the off-topic doc loses, by a clear margin. This is exactly
 * the signal the data-repo grounding path relies on to retrieve the RIGHT facts (and the anti-thin-page
 * near-duplicate resolver relies on to merge real overlaps), so a regression here would silently degrade
 * grounding faithfulness across the product.
 *
 * It also proves TRANSITIVE DISCRIMINATION (the property a single pairwise score cannot): across a small
 * candidate set, the most-relevant doc is the arg-max — i.e. the embedder produces a usable RANKING, not
 * just a binary above/below threshold.
 *
 * GATED on `hasCred('OPENAI_API_KEY')`: SKIPS cleanly with no key (the suite stays green + creds-free),
 * runs for REAL when the key is present (auto-loaded from the local credentials folder). Inputs are TINY (one query
 * + four short docs) so token cost is negligible. No secret value is read or logged here.
 */

import { describe, expect, it } from 'vitest';

import { createOpenAIEmbedder, cosineSimilarity } from '../../src/index.js';
import { hasCred } from './live-creds.ts';

const HAS_OPENAI = hasCred('OPENAI_API_KEY');

describe('LIVE embedder retrieval ranking (real OpenAI embeddings)', () => {
  it.skipIf(!HAS_OPENAI)(
    'ranks a topically-relevant doc strictly above an off-topic doc for a real query (the grounding signal)',
    async () => {
      const embedder = createOpenAIEmbedder();

      // A concrete user query and a small candidate set: ONE clearly relevant doc, three off-topic.
      const query = 'remote senior react frontend engineer job openings';
      const relevant = 'We are hiring a senior frontend engineer to work remotely on our React and TypeScript web app.';
      const offTopic1 = 'A traditional recipe for Italian carbonara with guanciale, eggs, and pecorino.';
      const offTopic2 = 'The migratory patterns of Arctic terns across the southern ocean each winter.';
      const offTopic3 = 'How to repot a monstera deliciosa and care for its aerial roots.';

      // Embed everything once (the embedder caches by string, so this is one batch of calls).
      const [qv, rv, o1, o2, o3] = await Promise.all([
        embedder.embed(query),
        embedder.embed(relevant),
        embedder.embed(offTopic1),
        embedder.embed(offTopic2),
        embedder.embed(offTopic3),
      ]);

      const simRelevant = cosineSimilarity(qv, rv);
      const simOff = [o1, o2, o3].map((v) => cosineSimilarity(qv, v));

      // (1) The relevant doc beats EVERY off-topic doc — and by a clear margin (not a coin-flip).
      for (const s of simOff) {
        expect(simRelevant).toBeGreaterThan(s);
        expect(simRelevant - s).toBeGreaterThan(0.08);
      }

      // (2) The relevant doc is the ARG-MAX of the candidate set (a usable ranking, not just pairwise).
      const docs = [
        { id: 'relevant', sim: simRelevant },
        { id: 'recipe', sim: simOff[0]! },
        { id: 'terns', sim: simOff[1]! },
        { id: 'monstera', sim: simOff[2]! },
      ].sort((a, b) => b.sim - a.sim);
      expect(docs[0]!.id).toBe('relevant');

      // (3) Sanity on the real vectors: a non-trivial dimensionality + cosine in the valid [0,1] band
      // (cosineSimilarity clamps to [0,1]); the relevant score is meaningfully positive.
      expect(qv.length).toBeGreaterThan(256);
      expect(simRelevant).toBeGreaterThan(0.3);
      expect(simRelevant).toBeLessThanOrEqual(1);
    },
    40_000,
  );
});
