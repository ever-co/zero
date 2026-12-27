/**
 * @ever-zero/source-postgres — public surface: the SQL `DataSource` (query-only), its injected transport,
 * a factory, a lazy real-transport builder, and the discoverable plugin (spec 008, T040/T022/T052).
 *
 * Registration (FR-011, FR-020, Principle 9): the default export is a `definePlugin` that binds a
 * `PostgresDataSource` behind `DataSourceRef`. Construction MUST NOT resolve a secret or touch the
 * network (creds-free boot) — the secret (`DATABASE_URL`) and the real drizzle transport are built
 * LAZILY on the first `query`. The vendor SDK (`drizzle-orm`) is an OPTIONAL peer, loaded via a
 * VARIABLE-SPECIFIER dynamic import so this package typechecks and boots WITHOUT it installed
 * (NFR-001, Principle 8); the real builder throws a clear "install drizzle-orm" error at runtime if
 * it is absent, and is never reached by the always-run (fake-transport) test suite.
 */

import { DataSourceRef, definePlugin } from '@ever-zero/plugin';
import type { DataSource as PluginDataSource, PluginContext } from '@ever-zero/plugin';

import { PostgresDataSource, type PostgresDataSourceOptions, type QueryExecutor } from './query.js';

export { PostgresDataSource } from './query.js';
export type { PostgresDataSourceOptions, QueryExecutor } from './query.js';

/**
 * Build a SQL `DataSource` over an injected `QueryExecutor` transport. This is the seam every test
 * uses (pass a fake executor) and the seam the plugin uses (pass a lazy env-backed executor). It does
 * NO work at construction — no secret resolution, no connection (FR-020, creds-free boot).
 */
export function createPostgresDataSource(opts: PostgresDataSourceOptions): PostgresDataSource {
  return new PostgresDataSource(opts);
}

/**
 * The real drizzle-orm + node-postgres-style transport. Used ONLY on the live path (never in tests).
 * Loads `drizzle-orm` and `postgres` via VARIABLE-SPECIFIER dynamic imports so `tsc` does not try to
 * resolve them at build time and this package typechecks WITHOUT the optional peer installed. If the
 * SDK is absent at runtime a typed error names it. The client + drizzle instance are built lazily on
 * the FIRST `run`, so the executor itself constructs with zero connection (creds-free boot, FR-020).
 */
export function defaultExecutor(url: string): QueryExecutor {
  // Cache the connected client across calls; only built on first use.
  let clientPromise: Promise<{
    run(sql: string, params?: readonly unknown[]): Promise<Record<string, unknown>[]>;
  }> | undefined;

  async function connect(): Promise<{
    run(sql: string, params?: readonly unknown[]): Promise<Record<string, unknown>[]>;
  }> {
    // Variable specifiers (not string literals) so tsc does not resolve the optional peers.
    const drizzleSpecifier = 'drizzle-orm/postgres-js';
    const sqlSpecifier = 'drizzle-orm';
    const pgSpecifier = 'postgres';
    let sql: unknown;
    let drizzleFn: unknown;
    let pgFactory: unknown;
    try {
      const pgMod = (await import(pgSpecifier)) as { default?: unknown };
      pgFactory = pgMod.default ?? pgMod;
      const drizzleMod = (await import(drizzleSpecifier)) as { drizzle?: unknown };
      drizzleFn = drizzleMod.drizzle;
      const coreMod = (await import(sqlSpecifier)) as { sql?: unknown };
      sql = coreMod.sql;
    } catch (err) {
      throw new Error(
        "@ever-zero/source-postgres: the real transport needs the optional peers 'drizzle-orm' and " +
          "'postgres' installed. Run `pnpm add drizzle-orm postgres` (or inject a QueryExecutor). " +
          `Underlying error: ${String(err)}`,
      );
    }
    const makeClient = pgFactory as (u: string) => unknown;
    const drizzle = drizzleFn as (client: unknown) => { execute(q: unknown): Promise<unknown> };
    const sqlTag = sql as (strings: TemplateStringsArray, ...values: unknown[]) => unknown;
    const client = makeClient(url);
    const db = drizzle(client);
    return {
      async run(rawSql: string, params?: readonly unknown[]): Promise<Record<string, unknown>[]> {
        // `sql.raw`-style execution: drizzle's `execute` accepts a sql tagged query. We build a raw
        // fragment from the caller's text + positional params. Parameter binding is the caller's
        // responsibility for the fragment shape; this is the thin real adapter (untested path).
        const query = sqlTag(
          Object.assign([rawSql], { raw: [rawSql] }) as unknown as TemplateStringsArray,
          ...(params ?? []),
        );
        const result = (await db.execute(query)) as Record<string, unknown>[] | { rows?: unknown };
        if (Array.isArray(result)) return result;
        const maybeRows = (result as { rows?: unknown }).rows;
        return Array.isArray(maybeRows) ? (maybeRows as Record<string, unknown>[]) : [];
      },
    };
  }

  return {
    run(rawSql: string, params?: readonly unknown[]): Promise<Record<string, unknown>[]> {
      clientPromise ??= connect();
      return clientPromise.then((c) => c.run(rawSql, params));
    },
  };
}

/**
 * A lazy env-backed executor: resolves `DATABASE_URL` and builds the real transport only on first
 * `run`. Construction NEVER reads the secret or connects (creds-free boot, FR-020) — a missing
 * `DATABASE_URL` surfaces as a clear error at first query, never at plugin load.
 */
function lazyEnvExecutor(): QueryExecutor {
  let inner: QueryExecutor | undefined;
  function resolve(): QueryExecutor {
    if (inner) return inner;
    const url = process.env.DATABASE_URL;
    if (url === undefined || url === '') {
      throw new Error(
        "@ever-zero/source-postgres: DATABASE_URL is not set. This source resolves its credential " +
          'by reference at query time (FR-020); set DATABASE_URL or inject a QueryExecutor.',
      );
    }
    inner = defaultExecutor(url);
    return inner;
  }
  return {
    run(sql: string, params?: readonly unknown[]): Promise<Record<string, unknown>[]> {
      return resolve().run(sql, params);
    },
  };
}

/**
 * Discoverable plugin (`0 add @ever-zero/source-postgres`): binds a query-only SQL `DataSource` behind
 * `DataSourceRef`. `impl` builds with the lazy env-backed executor, so construction touches neither
 * the secret nor the network (creds-free boot) — the real connection is made on first `query`. The
 * rich `PostgresDataSource` is structurally assignable to the loose `DataSource` token shape (its
 * `fetch?` is optional; extra props are fine).
 */
export default definePlugin({
  name: '@ever-zero/source-postgres',
  provides: [
    {
      ref: DataSourceRef,
      impl: (_ctx: PluginContext): PluginDataSource =>
        // The rich `PostgresDataSource` ({ id, operations, query, … }) is structurally assignable to
        // the loose token shape `{ fetch?(): … }` — `fetch` is optional and extra props are allowed.
        // TS's fresh-expression "no common properties" heuristic (TS2559) doesn't see the overlap
        // because the loose shape's only member is optional; the widening cast asserts the (real)
        // assignability without adding a spurious `fetch`.
        createPostgresDataSource({ executor: lazyEnvExecutor() }),
      lifetime: 'singleton',
    },
  ],
});
