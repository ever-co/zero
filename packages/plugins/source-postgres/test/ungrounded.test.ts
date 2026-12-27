/**
 * @ever-zero/source-postgres — ungrounded-on-failure discipline (spec 008; NFR-006, Principle 5).
 *
 * When the SQL transport is unreachable or the statement fails, the source MUST degrade to an
 * UNGROUNDED result — empty rows + provenance flagged `unavailable` — and NEVER fabricate a value.
 * Creds-free: a fake executor that throws stands in for a dead DB.
 */

import { describe, expect, it } from 'vitest';

import { createPostgresDataSource, type QueryExecutor } from '../src/index.js';

const throwingExecutor: QueryExecutor = {
  run: async () => {
    throw new Error('ECONNREFUSED: could not connect to db.internal:5432');
  },
};

describe('PostgresDataSource on transport failure', () => {
  it('returns empty rows (never a fabricated row)', async () => {
    const src = createPostgresDataSource({ executor: throwingExecutor });
    const result = await src.query({ select: 'select * from jobs' });
    expect(result.rows).toEqual([]);
  });

  it('flags provenance.detail.unavailable === true and carries the error', async () => {
    const src = createPostgresDataSource({
      executor: throwingExecutor,
      now: () => new Date('2026-07-04T12:00:00.000Z'),
    });
    const result = await src.query({ select: 'select * from jobs' });

    expect(result.provenance.source).toBe('postgres');
    expect(result.provenance.retrievedAt).toBe('2026-07-04T12:00:00.000Z');
    expect(result.provenance.detail?.unavailable).toBe(true);
    expect(String(result.provenance.detail?.error)).toContain('ECONNREFUSED');
    // Honest degradation: no rowCount pretending data exists, no invented rows.
    expect(result.rows).toHaveLength(0);
  });

  it('does not throw — the render path stays alive on an unreachable DB', async () => {
    const src = createPostgresDataSource({ executor: throwingExecutor });
    await expect(src.query({ select: 'select 1' })).resolves.toBeDefined();
  });
});
