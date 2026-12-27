/**
 * @ever-zero/git-github — a read-only GitHub `DataSource` over the data repo (FR-011, FR-012).
 *
 * Distinct token from the GitProvider (`ever.datasource` ≠ `ever.git`, FR-017): where the
 * GitProvider is the repo BUS, this source is a render-time READER that lists/reads collection
 * files at a ref and returns structured rows to grounding — provenance attached, NEVER committed
 * (FR-012, Principle 5). It reuses the universal data-plane, so it inherits the edge-safe reader.
 *
 * Operations advertised: `query` (live read). NOT `import` (GitHub-as-data-repo is git-native —
 * there is no external system to pull from, FR-016) and NOT `subscribe` here (push webhooks are a
 * GitProvider concern; re-sync from an EXTERNAL upstream is what other source-* adapters do).
 *
 * Untrusted-data discipline: every row is branded `Untrusted<>` so the runtime cannot treat repo
 * content as trusted/executable (NFR-007, Principle 5, FR-024). Grounding re-validates before use.
 */

import { type Untrusted, brandUntrusted } from '@ever-zero/core';

import type {
  DataSourceContract,
  DataSourceOperation,
  ImportOptions,
  ImportResult,
  Provenance,
  QueryRequest,
  QueryResult,
  RepoTree,
  UpstreamEvent,
} from './contract.js';

/** The minimal reader surface this source needs from a resolved GitProvider (data-plane only). */
export interface RepoReader {
  readTree(ref: string, path?: string): Promise<RepoTree>;
  readBlob(ref: string, path: string): Promise<{ path: string; bytes: Uint8Array }>;
}

export interface GitHubDataSourceOptions {
  /** The GitProvider (or any data-plane reader) this source reads through. */
  readonly reader: RepoReader;
  /** The ref reads default to when a query omits one. Defaults to 'HEAD'. */
  readonly defaultRef?: string;
  /**
   * Clock used to stamp `provenance.retrievedAt`. Defaults to the wall clock. Injectable so a
   * caller (or a test) can pin provenance timestamps deterministically (NFR-006).
   */
  readonly now?: () => Date;
}

/** A query selector: a repo path prefix (a "collection") to list at a ref, with an optional ref. */
interface CollectionSelect {
  /** Repo-relative path prefix of the collection (e.g. 'jobs/2026'). */
  readonly path: string;
  /** Ref to read at; defaults to the source's `defaultRef`. */
  readonly ref?: string;
}

function asCollectionSelect(select: unknown): CollectionSelect {
  if (typeof select === 'string') {
    if (select.trim() === '') {
      throw new Error('GitHub DataSource query.select: the collection path string must be non-empty');
    }
    return { path: select };
  }
  if (select && typeof select === 'object' && 'path' in select) {
    const s = select as { path: unknown; ref?: unknown };
    if (typeof s.path === 'string' && s.path.trim() !== '') {
      return { path: s.path, ...(typeof s.ref === 'string' ? { ref: s.ref } : {}) };
    }
  }
  throw new Error(
    "GitHub DataSource query.select must be a non-empty collection path string or { path, ref? }",
  );
}

const textDecoder = new TextDecoder();

/**
 * Read-only GitHub data source. `query` lists a collection's files at a ref and returns one row per
 * file `{ path, type, oid }`; callers read individual blobs via the GitProvider. Rows are branded
 * `Untrusted<>` and carry provenance — they go to grounding, never to a commit (FR-012).
 */
export class GitHubDataSource implements DataSourceContract {
  readonly id = 'github';
  readonly operations: ReadonlySet<DataSourceOperation> = new Set<DataSourceOperation>(['query']);

  readonly #reader: RepoReader;
  readonly #defaultRef: string;
  readonly #now: () => Date;

  constructor(opts: GitHubDataSourceOptions) {
    this.#reader = opts.reader;
    this.#defaultRef = opts.defaultRef ?? 'HEAD';
    this.#now = opts.now ?? (() => new Date());
  }

  /**
   * Live read at render time. Lists the collection at `select` and returns rows to grounding.
   * Results are NEVER written back to the repo (FR-012). Each row is `Untrusted<>` (Principle 5).
   */
  async query(request: QueryRequest): Promise<QueryResult> {
    const sel = asCollectionSelect(request.select);
    const ref = sel.ref ?? this.#defaultRef;
    const tree = await this.#reader.readTree(ref, sel.path);

    const rows: Array<Untrusted<Record<string, unknown>>> = tree.entries
      .filter((e) => e.type === 'blob')
      .map((e) =>
        brandUntrusted<Record<string, unknown>>({
          path: e.path,
          type: e.type,
          oid: e.oid,
          mode: e.mode,
        }),
      );

    const provenance: Provenance = {
      source: this.id,
      retrievedAt: this.#now().toISOString(),
      detail: {
        ref: tree.ref,
        dataVersion: tree.dataVersion.hash,
        collection: sel.path,
      },
    };

    // `Untrusted<Record>` is structurally a `Record`, so the array satisfies the contract; the
    // brand is type-only and erased at runtime (no copy). Grounding re-validates before use.
    return { rows: rows as ReadonlyArray<Record<string, unknown>>, provenance };
  }

  /**
   * Convenience: read a single fact file's text at a ref, branded untrusted. Not part of the
   * `DataSource` contract — a helper grounding can call after a `query` row points at a path.
   */
  async readText(path: string, ref?: string): Promise<Untrusted<string>> {
    const blob = await this.#reader.readBlob(ref ?? this.#defaultRef, path);
    return brandUntrusted(textDecoder.decode(blob.bytes));
  }

  /**
   * Not advertised. GitHub-as-data-repo is git-native, so there is no external system to import
   * FROM (FR-016) — facts already live in the repo. Present only as a typed stub that refuses, so
   * the contract is total and the no-op is explicit rather than silent.
   *
   * TODO(M3): if a future "mirror another GitHub repo's docs into this data repo" use-case lands,
   * implement it here writing ONLY fact files (markdown/yaml/json/asset), never code (FR-013).
   */
  import?(_opts: ImportOptions): Promise<ImportResult> {
    return Promise.reject(
      new Error(
        "GitHub DataSource does not advertise 'import': the data repo is git-native, facts " +
          'already live in it (FR-016). Use the GitProvider to commit facts.',
      ),
    );
  }

  /**
   * Not advertised here. Inbound GitHub push webhooks are verified + handled by the GitProvider
   * (`verifyWebhook`), which already owns the repo bus; re-syncing from an EXTERNAL upstream is a
   * different source-* adapter's job (FR-015). Typed stub for contract totality.
   */
  subscribe?(_event: UpstreamEvent): Promise<ImportResult> {
    return Promise.reject(
      new Error(
        "GitHub DataSource does not advertise 'subscribe': repo push events are handled by the " +
          'GitProvider, not this reader (FR-015).',
      ),
    );
  }
}
