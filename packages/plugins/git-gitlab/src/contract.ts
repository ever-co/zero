/**
 * @ever-zero/git-gitlab — the GitProvider source-layer contract.
 *
 * The shared, byte-identical SHAPES (capability tokens, data-plane values, the auth-by-reference
 * handle, and the control-plane I/O types) now live in `@ever-zero/git-core` and are RE-EXPORTED here, so
 * every name a downstream consumer imports from `@ever-zero/git-gitlab` is unchanged — only the source of
 * the type moved. The host-specific `GitProviderContract` interface (GitLab's `verifyWebhook` is
 * SYNCHRONOUS) and the `GitProviderFactory` alias stay here because they differ per adapter.
 *
 * These types MIRROR `docs/specs/008-git-providers/contracts/git-provider.ts` (the authoritative
 * type contract: FR-001..FR-010, FR-018..FR-022 · Design §35, §72.1, Appendix J Listing 22).
 *
 * D8 + M0 (both DONE): the LOOSE `GitProvider` placeholder the capability ref is typed against lives
 * canonically in `@ever-zero/core`'s `lifecycle` module (D8), and `GitLabProvider` stays structurally
 * assignable to it. The FULL source-layer SHAPES re-exported above now live canonically in
 * `@ever-zero/core`'s `git` module (M0); `@ever-zero/git-core` re-exports them from `@ever-zero/core/git`, so the
 * names a consumer imports from here are byte-identical — only the canonical home moved, and the
 * `provider.ts` impl does not change shape. The host-specific `GitProviderContract` below (GitLab's
 * SYNC `verifyWebhook`) is a FULLER host shape that legitimately DIVERGES, so it stays local.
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
  CommitFile,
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
  GitAuth,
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
 * Host-specific (kept local, NOT in git-core): GitLab's `verifyWebhook` is SYNCHRONOUS (`boolean`)
 * — it compares the `x-gitlab-token` shared secret — whereas git-github declares it
 * `boolean | Promise<boolean>`. The provider interface itself therefore differs per adapter.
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
export type GitProviderFactory = (ctx: { auth: GitAuth }) => GitProviderContract;
