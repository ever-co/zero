/**
 * @ever-zero/git-github — the source-layer TYPE CONTRACT this adapter implements.
 *
 * The shared, byte-identical SHAPES (capability tokens, data-plane values, the auth-by-reference
 * handle, and the control-plane I/O types) now live in `@ever-zero/git-core` and are RE-EXPORTED here, so
 * every name a downstream consumer imports from `@ever-zero/git-github` is unchanged — only the source of
 * the type moved. What stays HOST-SPECIFIC and is defined locally below: the `GitProviderContract`
 * interface (GitHub's `verifyWebhook` may be async — `boolean | Promise<boolean>`) and the read-only
 * GitHub `DataSource` contract (no other adapter has one).
 *
 * `GitHubProvider` stays structurally assignable to `@ever-zero/plugin`'s `GitProvider` (it adds
 * `resolveRef`), so it still binds to `GitProviderRef`. Shapes mirror
 * `docs/specs/008-git-providers/contracts/git-provider.ts` and `data-source.ts`.
 *
 * D8 + M0 (both DONE): the LOOSE `GitProvider`/`DataSource` placeholders the capability refs point
 * at live canonically in `@ever-zero/core`'s `lifecycle` module (D8) — and `GitHubProvider` stays
 * structurally assignable to that loose `GitProvider` (it adds `resolveRef`). The FULL source-layer
 * SHAPES re-exported above now live canonically in `@ever-zero/core`'s `git` module (M0); `@ever-zero/git-core`
 * re-exports them from `@ever-zero/core/git`, so the names a consumer imports from here are byte-identical
 * — only the canonical home moved, no impl change. The host-specific `GitProviderContract` + read-only
 * `DataSource` contract below are a FULLER host shape that legitimately DIVERGES, so they stay local.
 */

// ─── shared source-layer shapes (the canonical home is @ever-zero/git-core) ───
// Re-exported by name so the public surface of this package is unchanged (M3: git-core extraction).
export type {
  Capability,
  CapabilitySet,
  DataVersion,
  TreeEntry,
  RepoTree,
  Blob,
  CommitInput,
  CommitResult,
  GitAuth,
  PullRequestInput,
  PullRequestRef,
  WebhookInput,
  WebhookRef,
  CheckInput,
  ReleaseInput,
  ReleaseRef,
  RepoInput,
  RepoRef,
} from '@ever-zero/git-core';

// Local imports of the shared shapes the host-specific provider contract below is defined over.
import type {
  Blob,
  CapabilitySet,
  CheckInput,
  CommitInput,
  CommitResult,
  DataVersion,
  PullRequestInput,
  PullRequestRef,
  ReleaseInput,
  ReleaseRef,
  RepoInput,
  RepoRef,
  RepoTree,
  WebhookInput,
  WebhookRef,
} from '@ever-zero/git-core';

// ─────────────────────────────── the provider contract ───────────────────────────────

/**
 * Host-specific (kept local, NOT in git-core): GitHub's `verifyWebhook` is declared
 * `boolean | Promise<boolean>` so the Octokit-backed path may verify asynchronously — the generic
 * floor and GitLab declare it synchronous, so the provider interface itself differs per adapter.
 */
export interface GitProviderContract {
  readonly id: string;
  readonly capabilities: CapabilitySet;

  // ── data-plane — works on ANY remote, including raw SSH (FR-002, NFR-002/NFR-003) ──
  clone(url: string, ref?: string): Promise<void>;
  pull(ref?: string): Promise<void>;
  readTree(ref: string, path?: string): Promise<RepoTree>;
  readBlob(ref: string, path: string): Promise<Blob>;
  branch(name: string, from?: string): Promise<void>;
  commit(input: CommitInput): Promise<CommitResult>;
  push(branch?: string): Promise<void>;
  /** Deterministic per ref; changes on a fact-changing push (FR-008, NFR-007). */
  dataVersion(ref: string): Promise<DataVersion>;

  // ── control-plane — each MUST throw UnsupportedCapability if its flag is absent (FR-005) ──
  openPullRequest(input: PullRequestInput): Promise<PullRequestRef>;
  manageWebhook(input: WebhookInput): Promise<WebhookRef>;
  /** MUST return false (→ reject) on an unverifiable payload (FR-010, NFR-008). */
  verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean | Promise<boolean>;
  reportCheck(input: CheckInput): Promise<void>;
  manageRelease(input: ReleaseInput): Promise<ReleaseRef>;
  createRepo(input: RepoInput): Promise<RepoRef>;
}

// ─────────────────────────────── data-source contract ───────────────────────────────
// GitHub-only (kept local): no other git-* adapter ships a DataSource, so these are not shared.

export type DataSourceOperation = 'query' | 'import' | 'subscribe';

export interface QueryRequest {
  /** Source-specific selector: for GitHub, a repo-relative glob or path prefix at a ref. */
  readonly select: unknown;
  readonly params?: Record<string, unknown>;
}

/** Provenance MUST accompany results so grounding can attribute them (Principle 5, NFR-006). */
export interface Provenance {
  readonly source: string;
  readonly retrievedAt: string;
  readonly detail?: Record<string, unknown>;
}

export interface QueryResult {
  readonly rows: ReadonlyArray<Record<string, unknown>>;
  readonly provenance: Provenance;
}

export interface ImportOptions {
  readonly assets: 'fetch-into-repo' | { readonly objectStore: string };
  /** MVP default: 'skip' (never silently overwrite owned facts). */
  readonly onConflict?: 'skip' | 'overwrite' | 'merge' | 'pr';
}

/** Every imported artifact is a FACT file. `kind` MUST never be code (FR-013, Principle 1). */
export interface ImportedFile {
  readonly path: string;
  readonly kind: 'markdown' | 'yaml' | 'json' | 'asset';
}

export interface ImportResult {
  readonly files: readonly ImportedFile[];
  readonly links: ReadonlyArray<readonly [string, string]>;
}

export interface UpstreamEvent {
  readonly headers: Record<string, string>;
  readonly body: Uint8Array;
}

export interface DataSourceContract {
  readonly id: string;
  readonly operations: ReadonlySet<DataSourceOperation>;
  query?(request: QueryRequest): Promise<QueryResult>;
  import?(opts: ImportOptions): Promise<ImportResult>;
  subscribe?(event: UpstreamEvent): Promise<ImportResult>;
}
