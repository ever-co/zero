/**
 * @ever-zero/source-postgres — a SQL `DataSource` that runs a live read at render time (spec 008,
 * T040/T022/T052; FR-011, FR-012).
 *
 * This source advertises ONE operation: `query`. A query is a live read against a SQL database whose
 * rows go straight to grounding — branded `Untrusted<>` (FR-031, Principle 5) and stamped with
 * `Provenance` (Principle 5, NFR-006) — and are NEVER written back into the data repo (FR-012). It
 * advertises neither `import` nor `subscribe`: a SQL database is queried live, not pulled into the
 * repo as files, so both refuse explicitly (FR-011/FR-024) rather than silently no-op'ing.
 *
 * Creds-free / offline discipline: the DB connection is an INJECTED `QueryExecutor` transport, so the
 * always-run suite exercises the real code path with a fake executor — no SDK, no network, no secret.
 * A transport THROW (unreachable DB, bad SQL) yields an UNGROUNDED result — empty rows + provenance
 * flagged `unavailable` — NEVER a fabricated row (NFR-006).
 */

import {
  type DataSource,
  type DataSourceOperation,
  type Provenance,
  type QueryRequest,
  type QueryResult,
  type ImportOptions,
  type ImportResult,
  type UpstreamEvent,
  advertise,
  brandRows,
  makeProvenance,
  refuse,
} from '@ever-zero/source-core';

/**
 * The minimal SQL transport this source needs. A structural port (NOT the vendor SDK) so every test
 * injects a fake and the real path (drizzle-orm + a node-postgres-style client) stays out of the
 * always-run suite (NFR-001, Principle 8). `run` executes one parameterized statement and returns the
 * result rows as plain records.
 */
export interface QueryExecutor {
  run(sql: string, params?: readonly unknown[]): Promise<Record<string, unknown>[]>;
}

export interface PostgresDataSourceOptions {
  /** The SQL transport this source runs statements through (injected — see `QueryExecutor`). */
  readonly executor: QueryExecutor;
  /** DataSource id; stamped into provenance. Defaults to 'postgres'. */
  readonly id?: string;
  /**
   * Clock used to stamp `provenance.retrievedAt`. Defaults to the wall clock; injectable so a caller
   * (or a test) can pin provenance timestamps deterministically (NFR-006).
   */
  readonly now?: () => Date;
}

/** Coerce a `QueryRequest.params` record into the positional array the executor expects. */
function toParams(params: QueryRequest['params']): readonly unknown[] | undefined {
  if (params === undefined) return undefined;
  return Object.values(params);
}

/**
 * A SQL `DataSource`. `query` runs `request.select` (the SQL text) with `request.params` and returns
 * one branded `Untrusted<>` row per result record, plus provenance. It NEVER writes to the repo — the
 * source exposes no commit/import path at all (query-only, FR-012).
 */
export class PostgresDataSource implements DataSource {
  readonly id: string;
  readonly operations: ReadonlySet<DataSourceOperation> = advertise('query');

  readonly #executor: QueryExecutor;
  readonly #now: () => Date;

  constructor(opts: PostgresDataSourceOptions) {
    this.#executor = opts.executor;
    this.id = opts.id ?? 'postgres';
    this.#now = opts.now ?? (() => new Date());
  }

  /**
   * Live read at render time (FR-012). Runs the SQL selector against the executor and returns rows to
   * grounding — branded `Untrusted<>` (FR-031) with attached provenance (Principle 5). On a transport
   * THROW the result is UNGROUNDED (empty rows + `provenance.detail.unavailable === true`), never a
   * fabricated value (NFR-006).
   */
  async query(request: QueryRequest): Promise<QueryResult> {
    const sql = String(request.select);
    const params = toParams(request.params);
    try {
      const rows = await this.#executor.run(sql, params);
      const provenance: Provenance = makeProvenance(
        this.id,
        { rowCount: rows.length },
        this.#now,
      );
      // `Untrusted<Record>` is structurally a `Record` (the brand is type-only, erased at runtime);
      // the array satisfies the contract. Grounding re-validates before use (Principle 5, FR-031).
      return {
        rows: brandRows(rows) as ReadonlyArray<Record<string, unknown>>,
        provenance,
      };
    } catch (err) {
      // Fail to an UNGROUNDED result, never a fabricated row (NFR-006). Grounding sees zero rows and
      // the `unavailable` flag, so it degrades honestly rather than trusting invented data.
      return {
        rows: [],
        provenance: makeProvenance(
          this.id,
          { unavailable: true, error: String(err) },
          this.#now,
        ),
      };
    }
  }

  /**
   * Not advertised. A SQL database is queried live, not pulled into the data repo as fact files, so
   * there is nothing to import (FR-016). Refuses explicitly (FR-011/FR-024) — an explicit rejection,
   * never a silent no-op — and the source carries NO writer, so a query can never mutate the repo.
   */
  import(_opts: ImportOptions): Promise<ImportResult> {
    return refuse(this.id, 'import');
  }

  /**
   * Not advertised. There is no upstream webhook to re-sync from for a live SQL read; refuses
   * explicitly (FR-011/FR-024) for contract totality.
   */
  subscribe(_event: UpstreamEvent): Promise<ImportResult> {
    return refuse(this.id, 'subscribe');
  }
}
