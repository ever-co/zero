/**
 * @ever-zero/source-postgres — query-only, never-committed discipline (spec 008; FR-011, FR-012, FR-024).
 *
 * A SQL read goes to grounding and is NEVER written into the data repo. Asserts: the source exposes
 * NO commit/import path — `operations` is exactly `{'query'}`; `import()` and `subscribe()` reject
 * (explicit refusal, never a silent no-op); and a `query` cannot mutate a repo because the source
 * carries no writer at all (asserted by construction — no CommitPort is ever injected or reachable).
 */

import { describe, expect, it } from 'vitest';

import { UnsupportedOperationError } from '@ever-zero/source-core';

import { createPostgresDataSource, PostgresDataSource, type QueryExecutor } from '../src/index.js';

const noRows: QueryExecutor = { run: async () => [] };

describe('PostgresDataSource is query-only and never commits', () => {
  it("advertises exactly {'query'} — no import, no subscribe", () => {
    const src = createPostgresDataSource({ executor: noRows });
    expect([...src.operations].sort()).toEqual(['query']);
    expect(src.operations.has('import')).toBe(false);
    expect(src.operations.has('subscribe')).toBe(false);
  });

  it('refuses import() explicitly (FR-024 — never a silent no-op)', async () => {
    const src = createPostgresDataSource({ executor: noRows });
    await expect(src.import({ assets: 'fetch-into-repo' })).rejects.toBeInstanceOf(
      UnsupportedOperationError,
    );
  });

  it('refuses subscribe() explicitly (FR-024)', async () => {
    const src = createPostgresDataSource({ executor: noRows });
    await expect(
      src.subscribe({ headers: {}, body: new Uint8Array() }),
    ).rejects.toBeInstanceOf(UnsupportedOperationError);
  });

  it('exposes no writer — a query cannot mutate a repo (asserted by construction)', async () => {
    // The construction seam accepts ONLY a QueryExecutor (a reader). There is no CommitPort,
    // repo handle, or writer property anywhere on the options or the instance — so a query has
    // nothing to write through (FR-012). Guard that the public surface stays writer-free.
    const src = createPostgresDataSource({ executor: noRows });
    expect(src).toBeInstanceOf(PostgresDataSource);
    const writerish = Object.keys(src).filter((k) =>
      /commit|write|repo|store|put|save|persist/i.test(k),
    );
    expect(writerish).toEqual([]);
    // Running a query returns rows to grounding and touches no writer (there is none to touch).
    const result = await src.query({ select: 'select 1' });
    expect(result.rows).toEqual([]);
  });
});
