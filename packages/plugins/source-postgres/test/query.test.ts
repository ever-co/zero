/**
 * @ever-zero/source-postgres — query behavior (spec 008 T040/T022/T052; FR-011, FR-012, FR-031).
 *
 * Creds-free: a FAKE `QueryExecutor` stands in for the SQL transport — no SDK, no network, no secret.
 * Asserts: the source advertises `query`; `query` returns `{ rows, provenance }`; the rows are the
 * fake executor's rows and provenance is stamped with `source: 'postgres'`.
 */

import { describe, expect, it } from 'vitest';

import { createPostgresDataSource, type QueryExecutor } from '../src/index.js';

function fakeExecutor(rows: Record<string, unknown>[]): QueryExecutor {
  return { run: async () => rows };
}

describe('PostgresDataSource.query', () => {
  it("advertises the 'query' operation", () => {
    const src = createPostgresDataSource({ executor: fakeExecutor([]) });
    expect(src.operations.has('query')).toBe(true);
  });

  it('returns { rows, provenance } from the injected executor', async () => {
    const seeded = [
      { id: 1, title: 'Senior Engineer' },
      { id: 2, title: 'Designer' },
    ];
    const src = createPostgresDataSource({
      executor: fakeExecutor(seeded),
      now: () => new Date('2026-07-04T00:00:00.000Z'),
    });

    const result = await src.query({ select: 'select id, title from jobs' });

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ id: 1, title: 'Senior Engineer' });
    expect(result.rows[1]).toMatchObject({ id: 2, title: 'Designer' });
    expect(result.provenance.source).toBe('postgres');
    expect(result.provenance.retrievedAt).toBe('2026-07-04T00:00:00.000Z');
    expect(result.provenance.detail).toMatchObject({ rowCount: 2 });
  });

  it('passes the SQL text and positional params through to the executor', async () => {
    const seen: { sql: string; params?: readonly unknown[] } = { sql: '' };
    const executor: QueryExecutor = {
      run: async (sql, params) => {
        seen.sql = sql;
        seen.params = params;
        return [{ ok: true }];
      },
    };
    const src = createPostgresDataSource({ executor });

    await src.query({ select: 'select * from jobs where team = :team', params: { team: 'eng' } });

    expect(seen.sql).toBe('select * from jobs where team = :team');
    expect(seen.params).toEqual(['eng']);
  });

  it('brands rows Untrusted<> (structurally still plain records for grounding)', async () => {
    const src = createPostgresDataSource({ executor: fakeExecutor([{ a: 1 }]) });
    const result = await src.query({ select: 'select 1 as a' });
    // The brand is type-only and erased at runtime — the record is unchanged for grounding.
    expect(result.rows[0]).toEqual({ a: 1 });
  });
});
