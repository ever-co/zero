/**
 * @ever-zero/source-typesense query tests (spec 008, FR-016 search/vector, NFR-006, T042/T024).
 *
 * Creds-free: a FAKE `SearchClient` is injected — no SDK, no network, no secret. Proves:
 *   - `operations` advertises `query` (and only that);
 *   - a search that returns hits → branded rows carrying the hit `document` fields + `_score`, with
 *     `provenance.source === 'typesense'` and `detail.found` set;
 *   - a transport that throws → an UNGROUNDED result (empty rows + `detail.unavailable === true`
 *     carrying the error), NEVER a fabricated value (NFR-006);
 *   - non-advertised `import`/`subscribe` are refused explicitly (FR-011/FR-024).
 */

import { describe, expect, it } from 'vitest';

import { UnsupportedOperationError } from '@ever-zero/source-core';

import { createTypesenseDataSource, TypesenseDataSource, type SearchClient } from '../src/index.js';

const FIXED = () => new Date('2026-07-04T00:00:00.000Z');

/** A fake client returning two hits for any search. */
const twoHitClient: SearchClient = {
  async search(collection, q) {
    return {
      found: 2,
      hits: [
        { document: { id: 'a', title: 'Alpha', collection, query: q.q }, text_match: 99 },
        { document: { id: 'b', title: 'Beta' }, text_match: 42 },
      ],
    };
  },
};

/** A fake client whose transport is unreachable. */
const throwingClient: SearchClient = {
  async search() {
    throw new Error('ECONNREFUSED 127.0.0.1:8108');
  },
};

const SELECT = { collection: 'jobs', q: 'engineer', query_by: 'title,body' };

describe('TypesenseDataSource.query', () => {
  it('advertises exactly the query operation', () => {
    const ds = createTypesenseDataSource({ client: twoHitClient, now: FIXED });
    expect(ds).toBeInstanceOf(TypesenseDataSource);
    expect(ds.id).toBe('typesense');
    expect(ds.operations.has('query')).toBe(true);
    expect(ds.operations.has('import')).toBe(false);
    expect(ds.operations.has('subscribe')).toBe(false);
    expect([...ds.operations]).toEqual(['query']);
  });

  it('returns two branded rows carrying document fields + _score, with provenance', async () => {
    const ds = createTypesenseDataSource({ client: twoHitClient, now: FIXED });
    const result = await ds.query({ select: SELECT });

    expect(result.rows).toHaveLength(2);

    // Rows carry the hit document fields plus the text_match as `_score`. The Untrusted brand is
    // type-only and erased at runtime, so the row objects read as plain records here.
    expect(result.rows[0]).toMatchObject({ id: 'a', title: 'Alpha', _score: 99, collection: 'jobs' });
    expect(result.rows[1]).toMatchObject({ id: 'b', title: 'Beta', _score: 42 });

    // Provenance attributes the result (Principle 5).
    expect(result.provenance.source).toBe('typesense');
    expect(result.provenance.retrievedAt).toBe('2026-07-04T00:00:00.000Z');
    expect(result.provenance.detail).toMatchObject({ collection: 'jobs', found: 2 });
    expect(result.provenance.detail?.['unavailable']).toBeUndefined();
  });

  it('passes q, query_by, and params through to the transport', async () => {
    const seen: Array<{ collection: string; q: unknown }> = [];
    const spyClient: SearchClient = {
      async search(collection, q) {
        seen.push({ collection, q });
        return { found: 0, hits: [] };
      },
    };
    const ds = createTypesenseDataSource({ client: spyClient, now: FIXED });
    await ds.query({ select: SELECT, params: { per_page: 5 } });

    expect(seen).toHaveLength(1);
    expect(seen[0]?.collection).toBe('jobs');
    expect(seen[0]?.q).toMatchObject({
      q: 'engineer',
      query_by: 'title,body',
      params: { per_page: 5 },
    });
  });

  it('surfaces an UNGROUNDED result (empty rows + unavailable) when the transport throws — never fabricated', async () => {
    const ds = createTypesenseDataSource({ client: throwingClient, now: FIXED });
    const result = await ds.query({ select: SELECT });

    expect(result.rows).toEqual([]);
    expect(result.provenance.source).toBe('typesense');
    expect(result.provenance.detail?.['unavailable']).toBe(true);
    expect(result.provenance.detail?.['collection']).toBe('jobs');
    expect(String(result.provenance.detail?.['error'])).toContain('ECONNREFUSED');
    // No `found` count is fabricated on the failure path.
    expect(result.provenance.detail?.['found']).toBeUndefined();
  });

  it('rejects a malformed selector', async () => {
    const ds = createTypesenseDataSource({ client: twoHitClient, now: FIXED });
    await expect(ds.query({ select: { collection: '', q: 'x' } })).rejects.toThrow(/collection/);
    await expect(ds.query({ select: 'not-an-object' })).rejects.toThrow(/query\.select/);
  });

  it('refuses non-advertised import and subscribe explicitly', async () => {
    const ds = createTypesenseDataSource({ client: twoHitClient, now: FIXED });
    await expect(ds.import?.({ assets: 'fetch-into-repo' })).rejects.toBeInstanceOf(
      UnsupportedOperationError,
    );
    await expect(
      ds.subscribe?.({ headers: {}, body: new Uint8Array() }),
    ).rejects.toBeInstanceOf(UnsupportedOperationError);
  });
});
