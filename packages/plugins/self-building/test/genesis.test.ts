/**
 * GENESIS — seed data → the initial route manifest (spec-028 Acceptance Scenario 1; FR-001/018).
 *
 * "Given a fresh repo with only minimal seed data ... When the genesis pass runs, Then it derives a
 * seed IA — the small set of routes the data obviously implies — and commits it to .ever/ as a route
 * manifest (data, not code), with no human enumerating an app/ tree."
 *
 * Everything is in-memory; no fs/git/network. The store is the injected `.ever/` seam.
 */

import { describe, expect, it } from 'vitest';
import { runGenesis } from '../src/genesis/genesis.js';
import { deriveSeedIA, slugify } from '../src/genesis/seed-ia.js';
import { createSynthesisPipeline } from '../src/pipeline.js';
import { InMemoryEverStore } from '../src/store.js';
import type { SeedData } from '../src/contracts.js';
import {
  emptyGrounding,
  FIXED_NOW,
  makeSpool,
  mockEvals,
  mockPreview,
} from './helpers.js';

const SEED: SeedData = {
  content: ['content/acme-corp.md', 'content/globex.md'],
  brandTokens: { primary: '#0a0a0a' },
  intents: ['a jobs directory'],
};

describe('genesis: seed IA derivation (FR-001)', () => {
  it('derives a directory index per declared intent', () => {
    const routes = deriveSeedIA(SEED);
    const index = routes.find((r) => r.url === '/a-jobs-directory');
    expect(index).toBeDefined();
    expect(index?.origin).toBe('genesis');
    expect(index?.layout.islands).toContain('directory-index');
  });

  it('derives one entity page per content/ file, parented under the first intent', () => {
    const routes = deriveSeedIA(SEED);
    const urls = routes.map((r) => r.url);
    expect(urls).toContain('/a-jobs-directory/acme-corp');
    expect(urls).toContain('/a-jobs-directory/globex');
    const entity = routes.find((r) => r.url === '/a-jobs-directory/acme-corp');
    expect(entity?.layout.islands).toContain('entity-detail');
  });

  it('asserts NO facts — every entry carries only url/intent/groundingQuery/layout + provenance', () => {
    for (const r of deriveSeedIA(SEED)) {
      expect(Object.keys(r).sort()).toEqual(
        ['groundingQuery', 'indexing', 'intent', 'layout', 'origin', 'status', 'url'].sort(),
      );
      // The grounding query is provenance; the route holds no answer/claim itself (Principle 5).
      expect(typeof r.groundingQuery).toBe('string');
    }
  });

  it('de-duplicates colliding URLs (no duplicate routes from repeated content)', () => {
    const dup = deriveSeedIA({ ...SEED, content: ['content/acme-corp.md', 'dir/acme-corp.md'] });
    const acme = dup.filter((r) => r.url === '/a-jobs-directory/acme-corp');
    expect(acme).toHaveLength(1);
  });

  it('falls back to a home index when no intents are declared (genesis with almost nothing)', () => {
    const routes = deriveSeedIA({ content: [], brandTokens: {}, intents: [] });
    expect(routes.some((r) => r.url === '/')).toBe(true);
  });

  it('slugify produces stable, crawlable URL segments (Principle 11)', () => {
    expect(slugify('A Jobs Directory!')).toBe('a-jobs-directory');
    expect(slugify('  Multiple   Spaces  ')).toBe('multiple-spaces');
  });
});

describe('genesis: commits the manifest to .ever/ as data, not code (FR-001/018)', () => {
  it('runGenesis is pure over its inputs and stamps a deterministic version via the clock seam', () => {
    const manifest = runGenesis(SEED, { now: FIXED_NOW });
    expect(manifest.version).toBe('2026-06-06T12:00:00.000Z');
    expect(manifest.routes.length).toBeGreaterThan(0);
  });

  it('pipeline.genesis() writes the derived manifest to the injected store (the .ever/ seam)', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
    });

    // Fresh repo: no manifest committed yet.
    expect(await store.readManifest()).toBeUndefined();

    const manifest = await pipeline.genesis(SEED);
    const committed = await store.readManifest();
    expect(committed).toEqual(manifest);
    expect(committed?.routes.some((r) => r.url === '/a-jobs-directory')).toBe(true);
  });
});
