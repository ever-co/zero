/**
 * Contract: GitProvider — the source-layer capability for the data repo.
 *
 * Spec: ../spec.md (FR-001..FR-010, FR-018..FR-022)  ·  Design: §35, §72.1, Appendix J (Listing 22)
 *
 * A GitProvider has TWO tiers:
 *   - a UNIVERSAL data-plane that works on any remote (even raw SSH), and
 *   - a CAPABILITY-FLAGGED control-plane backed by the host's API SDK.
 * Exactly one GitProvider wins per environment (FR-018). It is selected declaratively by
 * `git: <id>` in ever.yml; swapping it requires no code change (FR-019, Appendix J).
 *
 * This file is a TYPE CONTRACT, not an implementation. The token `GitProviderRef` and the
 * base types live in `@ever-zero/plugin`; first-party impls live in packages/plugins/git-*.
 */

// ─────────────────────────────── capability tokens ───────────────────────────────

/** Control-plane abilities a provider may advertise (§35, §72.1). Data-plane is unflagged. */
export type Capability =
  | 'pr' // open a pull / merge request
  | 'webhooks' // manage + verify webhooks
  | 'checks' // report / verify status checks
  | 'releases' // manage releases
  | 'repo:create' // create a repository
  // [NEEDS CLARIFICATION: closed enum vs open-per-host — research.md D3].
  // MVP is closed-with-extensibility: unknown tokens are permitted but core callers ignore them.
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
  readonly type: 'blob' | 'tree';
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

/** A commit MUST contain ONLY facts — never code or generated artifacts (FR-022, Principle 1). */
export interface CommitInput {
  readonly files: ReadonlyArray<
    { path: string; bytes: Uint8Array } | { path: string; delete: true }
  >;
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
  kind: 'pull-request' | 'merge-request';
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
  status: 'queued' | 'in_progress' | 'completed';
  conclusion?: 'success' | 'failure' | 'neutral';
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

/** Thrown when a control-plane op is requested on a host that does not advertise it (FR-005). */
export class UnsupportedCapability extends Error {
  constructor(
    readonly capability: Capability,
    readonly host: string,
  ) {
    super(`'${capability}' is unsupported by this host (${host})`);
  }
}

// ─────────────────────────────── the provider contract ───────────────────────────────

export interface GitProvider {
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

  /** Requires 'pr'. On GitLab this opens a merge request; callers do not branch on host (FR-007). */
  openPullRequest(input: PullRequestInput): Promise<PullRequestRef>;
  /** Requires 'webhooks'. */
  manageWebhook(input: WebhookInput): Promise<WebhookRef>;
  /** Requires 'webhooks'. MUST return false (→ reject) on an unverifiable payload (FR-010, NFR-008). */
  verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean;
  /** Requires 'checks'. */
  reportCheck(input: CheckInput): Promise<void>;
  /** Requires 'releases'. */
  manageRelease(input: ReleaseInput): Promise<ReleaseRef>;
  /** Requires 'repo:create'. */
  createRepo(input: RepoInput): Promise<RepoRef>;
}

/**
 * Factory signature: the kernel constructs a provider with a resolved GitAuth at boot.
 * Mirrors Appendix J Listing 22: `(ctx) => new GitLabProvider(ctx.auth)`.
 */
export type GitProviderFactory = (ctx: { auth: GitAuth }) => GitProvider;

/* ───────────────────────────────────────────────────────────────────────────
 * AS-BUILT NOTES (additive — this contract is the authoritative shape; the
 * shipped providers in packages/plugins/git-{github,gitlab,generic} implement it
 * and additionally expose the following backward-compatible seams. Documented so
 * the contract stays aligned with the code; see ../research.md D13 and ../spec.md
 * FR-025..FR-031 / NFR-009. Nothing here is removed.)
 *
 *  - push(branch?, opts?: { force?: boolean })   // FR-025: optional force flag; default
 *                                                // is a safe non-force push. On a non-fast-forward
 *                                                // (D9) the data-plane default
 *                                                // is 'auto-rebase' (replay onto the new remote head
 *                                                // + retry, bounded); a REAL same-fact conflict falls
 *                                                // back to the typed conflict error (never force).
 *                                                // 'fail-safe' restores the prior fail-on-conflict.
 *  - resolveRef(repo: string, ref: string): Promise<string>  // FR-029: returns the dataVersion
 *                                                // hash; binds to the @ever-zero/plugin GitProvider token
 *  - verifyWebhook MAY return `boolean | Promise<boolean>` in the shipped GitHub adapter (a widened,
 *    backward-compatible return; callers may `await` it). The contract's `boolean` is the floor.
 *  - GitHubProvider also accepts optional cloneDepth / singleBranch (FR-026) and an `octokit`
 *    extra-options bag for GitHub Enterprise `baseUrl` / custom transport (FR-027); the resolved
 *    by-reference token always wins for `auth` (FR-020). The auth ref accepts `httpsUsername`.
 *  - GitLabProvider's manageWebhook maps the uniform `events: string[]` onto native GitLab hook
 *    flags (FR-028). Each provider routes every control-plane method through a single capability
 *    guard (assertCapable / requireCapability) — defense in depth (FR-005).
 *  - Commit paths are normalized + contained (no absolute / no `..` escape) before any write
 *    (NFR-009: normalizeRepoPath in git-github / git-generic).
 *  - Error taxonomy (vendored per host until @ever-zero/git-core lands): UnsupportedCapability,
 *    MissingSecret, PushConflict (github) / PushRejected (generic), FactsOnlyViolation (generic).
 *  - @ever-zero/git-github exports toCoreDataVersion(version) = version.hash (FR-030) to interop with
 *    @ever-zero/core's opaque DataVersion string.
 * ─────────────────────────────────────────────────────────────────────────── */
