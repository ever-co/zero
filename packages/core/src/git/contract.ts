/**
 * @ever-zero/core — the canonical SOURCE-LAYER GitProvider / DataSource type contract.
 * @ever-zero/core · packages/core/src/git/contract.ts
 *
 * The shared, byte-identical SHAPES every git-* adapter (`@ever-zero/git-generic`, `@ever-zero/git-github`,
 * `@ever-zero/git-gitlab`) implements against: the capability tokens, the data-plane values, the
 * auth-by-reference handle, and the control-plane I/O types. There is ONE canonical definition here
 * instead of three field-for-field copies. `@ever-zero/git-core` RE-EXPORTS these names, and each adapter
 * re-exports them transitively, so a downstream consumer that imports a name like `DataVersion` out of
 * any git adapter package (`@ever-zero/git-github` / `@ever-zero/git-gitlab` / `@ever-zero/git-generic`) sees the
 * EXACT same type it always did.
 *
 * Promoted here from `@ever-zero/git-core`'s `contract.ts` (the M0 "separate decision"): the FULL
 * source-layer contract now lives in `@ever-zero/core` so `@ever-zero/git-core` re-exports from here and the
 * shared types collapse to a single home. The names/shapes did NOT change in the move — this is a
 * pure, additive, type-only relocation. `@ever-zero/core` is the FOUNDATION: it imports NOTHING from
 * `@ever-zero/git-core` (that would be circular — git-core depends on core, never the reverse).
 *
 * Reached only as a SUBPATH (`@ever-zero/core/git`), NOT from the flat `@ever-zero/core` entry, because the
 * structured `DataVersion` interface below (`{ ref, hash }`) deliberately differs from — and would
 * collide with — the opaque `DataVersion = string` grounding stamp the main `@ever-zero/core` entry already
 * exports (`data-repo.ts`). Keeping the git contract on its own entry preserves BOTH names unchanged;
 * the git adapters' `data-version.ts` bridges between the two (`toCoreDataVersion`).
 *
 * These shapes MIRROR `docs/specs/008-git-providers/contracts/git-provider.ts` (FR-001..FR-010,
 * FR-018..FR-022 · Design §35, §72.1, Appendix J Listing 22). What stays HOST-SPECIFIC and is NOT
 * here: the provider interface itself (each adapter names + shapes its own `GitProvider` /
 * `GitProviderContract`, e.g. `verifyWebhook` may be sync on one host and `Promise`-returning on
 * another), the `GitProviderFactory` alias, and the GitHub-only DataSource contract.
 *
 * NO vendor dependency (CON-001, NFR-001, Constitution Principle 8): every type below is a pure
 * structural interface, never an import of a Git host SDK.
 */

// ─────────────────────────────── capability tokens ───────────────────────────────

/** Control-plane abilities a provider may advertise (§35, §72.1). Data-plane is unflagged. */
export type Capability =
  | "pr" // open a pull / merge request
  | "webhooks" // manage + verify webhooks
  | "checks" // report / verify status checks
  | "releases" // manage releases
  | "repo:create" // create a repository
  // MVP: closed-with-extensibility — unknown tokens are permitted but core callers ignore them.
  | (string & {});

export type CapabilitySet = ReadonlySet<Capability>;

// ─────────────────────────────── data-plane values ───────────────────────────────

/** Deterministic content hash of the tree@ref — the cache key + invalidation trigger (FR-008). */
export interface DataVersion {
  readonly ref: string;
  readonly hash: string;
}

export interface TreeEntry {
  readonly path: string;
  readonly type: "blob" | "tree";
  readonly oid: string;
  readonly mode: string;
}

export interface RepoTree {
  readonly ref: string;
  readonly entries: readonly TreeEntry[];
  readonly dataVersion: DataVersion;
}

export interface Blob {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/**
 * One file in a {@link CommitInput}: a write (`{ path, bytes }`) or a deletion (`{ path, delete }`).
 * Named so adapters that exposed a `CommitFile` alias keep that name; the inline union below is the
 * exact same shape, so adapters that inlined it stay identical.
 */
export type CommitFile =
  | { path: string; bytes: Uint8Array }
  | { path: string; delete: true };

/** A commit MUST contain ONLY facts — never code or generated artifacts (FR-022, Principle 1). */
export interface CommitInput {
  readonly files: readonly CommitFile[];
  readonly message: string;
  readonly author: { name: string; email: string };
  readonly branch?: string;
}

export interface CommitResult {
  readonly sha: string;
  readonly dataVersion: DataVersion;
}

// ─────────────────────────────── auth by reference ───────────────────────────────

/** Resolved credential handle. Never holds a value sourced from ever.yml (FR-020, §33). */
export interface GitAuth {
  /** Resolve the host token; throws MissingSecret if unresolved — NO unauthenticated fallback. */
  token(): string;
  /** The webhook signing secret used by verifyWebhook. */
  webhookSecret(): string;
  /** HTTPS basic auth for the isomorphic-git data-plane. */
  https(): { username: string; password: string };
}

// ─────────────────────────────── control-plane I/O ───────────────────────────────

export interface PullRequestInput {
  from: string;
  to: string;
  title: string;
  body?: string;
}
/** One shape for both hosts; `kind` reports the native mapping but callers MUST NOT branch on it. */
export interface PullRequestRef {
  id: string;
  url: string;
  kind: "pull-request" | "merge-request";
}

export interface WebhookInput {
  url: string;
  events: string[];
  secretEnv: string;
}
export interface WebhookRef {
  id: string;
}
export interface CheckInput {
  ref: string;
  name: string;
  status: "queued" | "in_progress" | "completed";
  conclusion?: "success" | "failure" | "neutral";
}
export interface ReleaseInput {
  tag: string;
  name?: string;
  notes?: string;
}
export interface ReleaseRef {
  id: string;
  url: string;
}
export interface RepoInput {
  name: string;
  private?: boolean;
}
export interface RepoRef {
  url: string;
}
