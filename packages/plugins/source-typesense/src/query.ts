/**
 * @ever-zero/source-typesense — the search/vector `DataSource` over a Typesense collection (spec 008,
 * FR-016 "search/vector engines (query)", T042/T024).
 *
 * A live read at render time: `query` interprets the request selector as a Typesense search
 * ({ collection, q, query_by? }), runs it through an INJECTED `SearchClient` transport, and returns
 * one branded `Untrusted<>` row per hit — the hit `document` plus its `_score` (`text_match`) — with
 * `Provenance` attached so grounding can attribute the result (Principle 5, NFR-006). Rows go to
 * grounding and are NEVER written back to the data repo (FR-012).
 *
 * `import`/`subscribe` are NOT advertised: a search index is a read-only projection, there is no
 * external corpus to pull FILES from here. Non-advertised ops are refused explicitly (`refuse`),
 * never silently no-op'd (FR-011/FR-024).
 *
 * Availability discipline (NFR-006): a transport that throws (unreachable/rate-limited/misconfigured)
 * yields an UNGROUNDED result — empty rows + `provenance.detail.unavailable === true` carrying the
 * error — NEVER a fabricated value.
 */

import {
  type DataSource,
  type DataSourceOperation,
  type QueryRequest,
  type QueryResult,
  advertise,
  brandRows,
  makeProvenance,
  refuse,
} from '@ever-zero/source-core';
import type { ImportOptions, ImportResult, UpstreamEvent } from '@ever-zero/source-core';

/**
 * The minimal Typesense search surface this source needs — a structural port, injected so ALL tests
 * pass a FAKE (no SDK, no network, no creds). The real transport is built lazily from the `typesense`
 * peer via `defaultClient` (see `./index.ts`).
 */
export interface SearchClient {
  search(
    collection: string,
    q: { q: string; query_by?: string; params?: Record<string, unknown> },
  ): Promise<{ hits: { document: Record<string, unknown>; text_match?: number }[]; found: number }>;
}

/** A query selector: which collection to search, the query string, and the fields to search by. */
interface SearchSelect {
  /** The Typesense collection to search. */
  readonly collection: string;
  /** The search query string. */
  readonly q: string;
  /** Comma-separated fields to search (Typesense `query_by`). Optional. */
  readonly query_by?: string;
}

function asSearchSelect(select: unknown): SearchSelect {
  if (select && typeof select === 'object' && 'collection' in select && 'q' in select) {
    const s = select as { collection: unknown; q: unknown; query_by?: unknown };
    if (
      typeof s.collection === 'string' &&
      s.collection.trim() !== '' &&
      typeof s.q === 'string'
    ) {
      return {
        collection: s.collection,
        q: s.q,
        ...(typeof s.query_by === 'string' ? { query_by: s.query_by } : {}),
      };
    }
  }
  throw new Error(
    'Typesense DataSource query.select must be { collection: non-empty string, q: string, query_by?: string }',
  );
}

export interface TypesenseDataSourceOptions {
  /** The Typesense search transport this source reads through (real or fake). */
  readonly client: SearchClient;
  /**
   * Clock used to stamp `provenance.retrievedAt`. Defaults to the wall clock. Injectable so a
   * caller (or a test) can pin provenance timestamps deterministically (NFR-006).
   */
  readonly now?: () => Date;
}

/**
 * Search/vector data source. `query` runs a Typesense search and returns one row per hit, branded
 * `Untrusted<>` and carrying provenance — results go to grounding, never to a commit (FR-012).
 * `import`/`subscribe` are refused (not advertised).
 */
export class TypesenseDataSource implements DataSource {
  readonly id = 'typesense';
  readonly operations: ReadonlySet<DataSourceOperation> = advertise('query');

  readonly #client: SearchClient;
  readonly #now: () => Date;

  constructor(opts: TypesenseDataSourceOptions) {
    this.#client = opts.client;
    this.#now = opts.now ?? (() => new Date());
  }

  /**
   * Live read at render time. Searches the collection at `select` and returns rows to grounding.
   * Results are NEVER written back to the repo (FR-012). Each row is `Untrusted<>` (Principle 5).
   * A transport failure surfaces an UNGROUNDED result (empty rows + `unavailable`), never a
   * fabricated value (NFR-006).
   */
  async query(request: QueryRequest): Promise<QueryResult> {
    const sel = asSearchSelect(request.select);

    let result: { hits: { document: Record<string, unknown>; text_match?: number }[]; found: number };
    try {
      result = await this.#client.search(sel.collection, {
        q: sel.q,
        ...(sel.query_by !== undefined ? { query_by: sel.query_by } : {}),
        ...(request.params !== undefined ? { params: request.params } : {}),
      });
    } catch (err) {
      // Unreachable / rate-limited / misconfigured transport → UNGROUNDED, never fabricated (NFR-006).
      return {
        rows: [],
        provenance: makeProvenance(
          this.id,
          {
            collection: sel.collection,
            unavailable: true,
            error: err instanceof Error ? err.message : String(err),
          },
          this.#now,
        ),
      };
    }

    const rows = brandRows(
      result.hits.map((h) => ({ ...h.document, _score: h.text_match })),
    );

    const provenance = makeProvenance(
      this.id,
      { collection: sel.collection, found: result.found },
      this.#now,
    );

    // `Untrusted<Record>` is structurally a `Record`, so the array satisfies the contract; the brand
    // is type-only and erased at runtime (no copy). Grounding re-validates before use.
    return { rows: rows as ReadonlyArray<Record<string, unknown>>, provenance };
  }

  /**
   * Not advertised. A search index is a read-only projection — there is no external corpus to pull
   * FILES from here (contrast the CMS sources). Refuses explicitly rather than silently no-op'ing
   * (FR-011/FR-024).
   */
  import?(_opts: ImportOptions): Promise<ImportResult> {
    return refuse(this.id, 'import');
  }

  /**
   * Not advertised. No upstream change-webhook contract for a Typesense query source; re-syncing a
   * corpus is a CMS/importer concern (FR-015). Refuses explicitly for contract totality.
   */
  subscribe?(_event: UpstreamEvent): Promise<ImportResult> {
    return refuse(this.id, 'subscribe');
  }
}
