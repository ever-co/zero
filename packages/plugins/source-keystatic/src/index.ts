/**
 * @ever-zero/source-keystatic — a GIT-NATIVE Keystatic `DataSource` (spec 008, FR-016, T042/T024).
 *
 * Keystatic is a Git-backed CMS: its collections ARE files that already live in the data repo. So
 * this source advertises `query` ONLY — a render-time read over the repo-native collections — and
 * advertises NEITHER `import` NOR `subscribe`: there is no external upstream to pull from, and no
 * separate import step is needed (FR-016, the git-native property). Non-advertised ops are refused
 * EXPLICITLY via `refuse()` (a typed `UnsupportedOperationError`), never a silent no-op (FR-024).
 *
 * It needs no vendor SDK and no credential/network (`ever.needs = {}`): it reads through an INJECTED
 * `CollectionReader` — a minimal structural port that returns the parsed entries of a collection.
 * The kernel-discoverable plugin default binds an env-backed reader LAZILY, so construction never
 * touches the filesystem or resolves a secret (creds-free boot).
 *
 * Untrusted-data discipline: every row is branded `Untrusted<>` before it can reach grounding
 * (FR-031, Principle 5), and every result carries `Provenance` (Principle 5, NFR-006). An unreachable
 * or failing reader yields an UNGROUNDED result — empty rows + `provenance.detail.unavailable` — never
 * a fabricated value (NFR-006).
 */

import { DataSourceRef, definePlugin } from '@ever-zero/plugin';
import type { DataSource as PluginDataSource, PluginContext } from '@ever-zero/plugin';
import {
  advertise,
  brandRows,
  makeProvenance,
  refuse,
  type DataSource,
  type DataSourceOperation,
  type ImportOptions,
  type ImportResult,
  type QueryRequest,
  type QueryResult,
  type UpstreamEvent,
} from '@ever-zero/source-core';

/**
 * The minimal transport this source needs: read the parsed entries of a repo-native Keystatic
 * collection by name. Injected — tests pass a FAKE (no SDK, no filesystem, no creds), and the
 * plugin default binds a lazy env-backed reader on the real path (FR-016, NFR-001).
 */
export interface CollectionReader {
  /** Return the parsed entries (front-matter/records) of the named collection. */
  list(collection: string): Promise<Record<string, unknown>[]>;
}

export interface KeystaticDataSourceOptions {
  /** The repo-native collection reader this source reads through. */
  readonly reader: CollectionReader;
  /**
   * Clock used to stamp `provenance.retrievedAt`. Defaults to the wall clock. Injectable so a
   * caller (or a test) can pin provenance timestamps deterministically (NFR-006).
   */
  readonly now?: () => Date;
}

/** The source id, also the `provenance.source` and `UnsupportedOperationError.source` value. */
const SOURCE_ID = 'keystatic';

/**
 * Coerce a `QueryRequest.select` into a non-empty collection name. Keystatic's selector IS a
 * collection name (a repo-native collection), so a plain string is the canonical form; `{ collection }`
 * is also accepted for symmetry with other source-* adapters.
 */
function asCollectionName(select: unknown): string {
  if (typeof select === 'string') {
    const name = select.trim();
    if (name === '') {
      throw new Error('Keystatic DataSource query.select: the collection name string must be non-empty');
    }
    return name;
  }
  if (select && typeof select === 'object' && 'collection' in select) {
    const s = select as { collection: unknown };
    if (typeof s.collection === 'string' && s.collection.trim() !== '') {
      return s.collection.trim();
    }
  }
  throw new Error(
    'Keystatic DataSource query.select must be a non-empty collection name string or { collection }',
  );
}

/**
 * Git-native Keystatic data source. `query` lists a repo-native collection's parsed entries and
 * returns one branded `Untrusted<>` row per entry with provenance; results go to grounding and are
 * NEVER committed (FR-012). `import`/`subscribe` are NOT advertised (FR-016) — a call refuses.
 */
export class KeystaticDataSource implements DataSource {
  readonly id = SOURCE_ID;
  // Git-native: `query` ONLY. No `import` (facts already live in the repo, FR-016) and no
  // `subscribe` (no external upstream to re-sync from).
  readonly operations: ReadonlySet<DataSourceOperation> = advertise('query');

  readonly #reader: CollectionReader;
  readonly #now: () => Date;

  constructor(opts: KeystaticDataSourceOptions) {
    this.#reader = opts.reader;
    this.#now = opts.now ?? (() => new Date());
  }

  /**
   * Live read at render time. Lists the collection named by `select` and returns its parsed entries
   * as rows to grounding. Every row is branded `Untrusted<>` (FR-031, Principle 5) and the result
   * carries provenance (Principle 5). Results are NEVER written back to the repo (FR-012).
   *
   * A reader that throws (unreachable/malformed collection) degrades to an UNGROUNDED result —
   * empty rows with `provenance.detail.unavailable` — rather than fabricating a value (NFR-006).
   */
  async query(request: QueryRequest): Promise<QueryResult> {
    const collection = asCollectionName(request.select);

    let entries: Record<string, unknown>[];
    try {
      entries = await this.#reader.list(collection);
    } catch (err) {
      // Unavailable upstream ⇒ UNGROUNDED (empty rows), flagged in provenance — never fabricated.
      return {
        rows: [],
        provenance: makeProvenance(
          SOURCE_ID,
          {
            collection,
            unavailable: true,
            reason: err instanceof Error ? err.message : String(err),
          },
          this.#now,
        ),
      };
    }

    return {
      rows: brandRows(entries),
      provenance: makeProvenance(SOURCE_ID, { collection, count: entries.length }, this.#now),
    };
  }

  /**
   * Bridge to the loose `DataSource` token shape (`{ fetch?(query) }` in @ever-zero/core): the kernel's
   * generic reader calls `fetch(query)`; we route it to `query({ select: query })` and hand back the
   * branded rows. This makes the rich source structurally assignable to `DataSourceRef` AND usable
   * through the generic path — not just a type cast (FR-011, Principle 5).
   */
  async fetch(query: unknown): Promise<ReadonlyArray<Record<string, unknown>>> {
    const result = await this.query({ select: query });
    return result.rows;
  }

  /**
   * Not advertised (FR-016). Keystatic is git-native — its content already lives in the data repo,
   * so there is no external system to import FROM and no separate import step. Refuses EXPLICITLY
   * (a typed `UnsupportedOperationError`) so the contract is total and the no-op is never silent.
   */
  import?(_opts: ImportOptions): Promise<ImportResult> {
    return refuse(SOURCE_ID, 'import');
  }

  /**
   * Not advertised. There is no external upstream to re-sync from — Keystatic writes are ordinary
   * Git commits to the data repo, owned by the GitProvider bus, not this reader (FR-015). Refuses
   * EXPLICITLY for contract totality.
   */
  subscribe?(_event: UpstreamEvent): Promise<ImportResult> {
    return refuse(SOURCE_ID, 'subscribe');
  }
}

/** Construct a git-native Keystatic `DataSource` over an injected repo-native `CollectionReader`. */
export function createKeystaticDataSource(opts: KeystaticDataSourceOptions): KeystaticDataSource {
  return new KeystaticDataSource(opts);
}

/**
 * A lazy env-backed `CollectionReader` for the REAL path. It resolves the repo content root LATE —
 * only on the first `list()` call — so plugin construction never touches the filesystem or resolves
 * a secret (creds-free boot). Keystatic is git-native, so this reads collection entries straight from
 * the repo working tree; no vendor SDK, no network, no credential.
 *
 * This default is intentionally minimal (a typed pending stub that names what it needs) — a full
 * Keystatic config parser + front-matter reader is wired during integration; tests never use this
 * path (they inject a fake reader).
 */
function envBackedCollectionReader(): CollectionReader {
  return {
    async list(collection: string): Promise<Record<string, unknown>[]> {
      // Resolved LAZILY on first use (never at construction). The repo-native content root is read
      // from the environment; a real front-matter/records reader is wired at integration time.
      const root = process.env.EVER_KEYSTATIC_ROOT ?? process.env.EVER_CONTENT_ROOT;
      if (!root) {
        throw new Error(
          "Keystatic DataSource: set EVER_KEYSTATIC_ROOT (or EVER_CONTENT_ROOT) to the repo " +
            `content root to read collection '${collection}'. Git-native: no SDK/credential needed.`,
        );
      }
      // A full repo-native collection reader is wired during integration (TODO). Until then this
      // reports UNAVAILABLE by throwing, which `query()` degrades to an UNGROUNDED result (NFR-006)
      // — never a fabricated value.
      throw new Error(
        `Keystatic DataSource: repo-native reader not yet wired for collection '${collection}' ` +
          `under '${root}' (git-native integration pending).`,
      );
    },
  };
}

/**
 * Discoverable plugin so `0 add @ever-zero/source-keystatic` works and the kernel can resolve it as a
 * `ever.datasource`. The impl builds the source with a LAZY env-backed reader — construction resolves
 * NO secret and touches NO filesystem (creds-free boot); the reader defers all I/O to first use.
 * The rich `DataSource` ({id,operations,query,…}) is structurally assignable to the token's loose
 * `{ fetch?() }` shape (fetch optional, extra props OK).
 */
export default definePlugin({
  name: '@ever-zero/source-keystatic',
  provides: [
    {
      ref: DataSourceRef,
      impl: (_ctx: PluginContext): PluginDataSource =>
        createKeystaticDataSource({ reader: envBackedCollectionReader() }),
      lifetime: 'singleton',
    },
  ],
});
