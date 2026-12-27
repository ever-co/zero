/**
 * Contract: DataSource — the source-layer capability for external data systems.
 *
 * Spec: ../spec.md (FR-011..FR-016, FR-020..FR-024)  ·  Design: §35 Table 17, §72.1, §24.3
 *
 * A DataSource advertises any subset of THREE operations, each individually flagged:
 *   - query     — a live read at render time; results go to grounding, NEVER committed (FR-012)
 *   - import    — pull external content into the data repo as FILES; facts only, never code (FR-013)
 *   - subscribe — re-sync affected content when the upstream fires a change webhook (FR-015)
 *
 * DataSource is a DIFFERENT capability token from GitProvider (`ever.datasource` vs `ever.git`),
 * so a site runs exactly one Git host and ZERO-OR-MORE data sources (FR-017, §72.1).
 *
 * This file is a TYPE CONTRACT, not an implementation. The token `DataSourceRef` lives in
 * `@ever-zero/plugin`; first-party impls live in packages/plugins/source-*.
 */

export type DataSourceOperation = 'query' | 'import' | 'subscribe';

// ─────────────────────────────── query (live read at render) ───────────────────────────────

export interface QueryRequest {
  /** Source-specific selector (SQL text, a collection name, a vector query, …). */
  readonly select: unknown;
  readonly params?: Record<string, unknown>;
}

/** Provenance MUST accompany results so grounding can attribute them (Principle 5, NFR-006). */
export interface Provenance {
  readonly source: string; // the DataSource id
  readonly retrievedAt: string; // ISO timestamp
  readonly detail?: Record<string, unknown>;
}

export interface QueryResult {
  readonly rows: ReadonlyArray<Record<string, unknown>>;
  readonly provenance: Provenance;
}

// ─────────────────────────────── import (content → repo as files) ───────────────────────────────

export interface ImportOptions {
  /** Assets are fetched into the repo OR referenced from a configured object store — explicit (FR-014). */
  readonly assets: 'fetch-into-repo' | { readonly objectStore: string };
  /**
   * [NEEDS CLARIFICATION: overwrite vs merge vs skip vs pr when target files already exist —
   * §24.3 is silent (research.md D8)]. MVP default: 'skip' (never silently overwrite owned facts).
   */
  readonly onConflict?: 'skip' | 'overwrite' | 'merge' | 'pr';
}

/** Every imported artifact is a FACT file. `kind` MUST never be code (FR-013, Principle 1). */
export interface ImportedFile {
  readonly path: string;
  readonly kind: 'markdown' | 'yaml' | 'json' | 'asset';
}

export interface ImportResult {
  readonly files: readonly ImportedFile[];
  /** Entry references resolved to inter-file [[links]] (§24.3): [fromPath, toPath]. */
  readonly links: ReadonlyArray<readonly [string, string]>;
}

// ─────────────────────────────── subscribe (webhook re-sync) ───────────────────────────────

export interface UpstreamEvent {
  readonly headers: Record<string, string>;
  readonly body: Uint8Array;
}

// ─────────────────────────────── the source contract ───────────────────────────────

export interface DataSource {
  readonly id: string;
  readonly operations: ReadonlySet<DataSourceOperation>;

  /**
   * Live read at render time. Returns structured rows to grounding and MUST NOT write them
   * into the data repo (FR-012). Present only if `operations` includes 'query'.
   */
  query?(request: QueryRequest): Promise<QueryResult>;

  /**
   * Pull external content into the data repo as plain files — prose as Markdown+front-matter,
   * records as YAML/JSON — turning entry references into [[links]] and fetching/referencing
   * media. MUST write ONLY facts, never code (FR-013/FR-014). Present only if 'import' is advertised.
   * Git-native CMS sources (Keystatic/Tina) advertise no 'import' — they need no import step (FR-016).
   */
  import?(opts: ImportOptions): Promise<ImportResult>;

  /**
   * Re-sync the affected content when the upstream system fires a change webhook (FR-015).
   * Present only if `operations` includes 'subscribe'.
   */
  subscribe?(event: UpstreamEvent): Promise<ImportResult>;
}

/** The kernel constructs a source with a by-reference credential resolved at boot (FR-020). */
export type DataSourceFactory = (ctx: {
  secret(name: string): string;
}) => DataSource;

/* ───────────────────────────────────────────────────────────────────────────
 * AS-BUILT NOTES (additive — this contract is the authoritative shape; see
 * ../research.md D12/D13 and ../spec.md FR-031. Nothing here is removed.)
 *
 *  - Shipped today: ONE DataSource — `GitHubDataSource` in @ever-zero/git-github
 *    (src/data-source.ts). It is git-native and read-only: operations = { 'query' }.
 *    `query` lists a repo-relative collection at a ref via the data-plane reader and returns one
 *    row per blob ({ path, type, oid, mode }); rows are branded @ever-zero/core's `Untrusted<>`
 *    (FR-031 — repo content is never trusted/executable) and carry Provenance
 *    { source, retrievedAt, detail: { ref, dataVersion, collection } }. Rows are NEVER committed
 *    (FR-012). It also offers a non-contract `readText(path, ref?)` helper returning Untrusted<string>.
 *  - It does NOT advertise `import`/`subscribe` (git-native, FR-016; repo webhooks are the
 *    GitProvider's concern, FR-015). Both are present only as typed stubs that REJECT explicitly,
 *    for contract totality — never a silent no-op.
 *  - The `source-*` vendor packages (postgres / contentful / keystatic / s3 / typesense) and the
 *    `source-core` importer (ImportOptions/ImportResult/ImportedFile, the `[[links]]` + asset
 *    + onConflict semantics) are NOT shipped yet — follow-up work (../research.md Known gaps #2).
 *    The ImportOptions/ImportResult/ImportedFile shapes above remain the target.
 * ─────────────────────────────────────────────────────────────────────────── */
