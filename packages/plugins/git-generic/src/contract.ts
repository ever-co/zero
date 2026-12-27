/**
 * @ever-zero/git-generic — the GitProvider source-layer contract.
 *
 * The shared, byte-identical SHAPES (capability tokens, data-plane values, the auth-by-reference
 * handle, and the control-plane I/O types) now live in `@ever-zero/git-core` and are RE-EXPORTED here, so
 * every name a downstream consumer imports from `@ever-zero/git-generic` is unchanged — only the source
 * of the type moved. The host-specific `GitProvider` interface (with the floor's SYNC `verifyWebhook`)
 * and the `GitProviderFactory` alias stay here because they differ per adapter.
 *
 * The TYPE CONTRACT mirrors docs/specs/008-git-providers/contracts/git-provider.ts · Design §35,
 * §72.1, Appendix J.
 *
 * D8 + M0 (both DONE): the LOOSE `GitProvider` placeholder the capability ref is typed against lives
 * canonically in `@ever-zero/core`'s `lifecycle` module (D8), and `GenericProvider` stays structurally
 * assignable to it. The FULL source-layer SHAPES re-exported above now live canonically in
 * `@ever-zero/core`'s `git` module (M0); `@ever-zero/git-core` re-exports them from `@ever-zero/core/git`, so the
 * names a consumer imports from here are byte-identical — only the canonical home moved, never the
 * GenericProvider implementation. The host-specific `GitProvider` interface below (the floor's SYNC
 * `verifyWebhook` + full data/control-plane) is a FULLER host shape that legitimately DIVERGES, so it
 * stays local.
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

// Local imports of the shared shapes the host-specific provider interface below is defined over.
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

// ─────────────────────────── concurrency policy (research.md D9) ───────────────────────────

/**
 * How the data-plane's `push` resolves a non-fast-forward — the remote advanced since Ever Zero read it
 * (research.md D9; spec 008-git-providers FR-009/FR-025). A local behavior knob, NOT a wire shape, so
 * it stays in the adapter rather than in `@ever-zero/git-core`'s shared value types.
 *
 *  - `'auto-rebase'` — the governance-ratified default: re-read the new remote head,
 *    replay Ever Zero's commit onto it, and retry the push (bounded retries). A REAL content conflict
 *    (both sides changed the same fact) is never force-pushed; it falls back to the typed conflict
 *    error — auto-rebase only auto-resolves the non-conflicting concurrent-advance case.
 *  - `'fail-safe'` — the previous default, kept selectable: refuse the push with the typed conflict
 *    error and re-read; never rebase, never force-push.
 */
export type ConcurrencyPolicy = 'auto-rebase' | 'fail-safe';

/**
 * The governance-ratified default concurrency policy: on a concurrent remote
 * advance, AUTO-REBASE-AND-RETRY. `'fail-safe'` (the previous default) remains available via
 * {@link import('./data-plane.js').DataPlaneOptions.concurrencyPolicy}.
 */
export const DEFAULT_CONCURRENCY_POLICY: ConcurrencyPolicy = 'auto-rebase';

/**
 * Default bound on auto-rebase attempts before `push` gives up and surfaces the typed conflict error.
 * A hot remote can advance between every fetch + push, so the loop is bounded to avoid looping
 * forever (research.md D9: "fetch-rebase-retry-N-times").
 */
export const DEFAULT_REBASE_RETRIES = 3;

// ─────────────────────────────── the provider contract ───────────────────────────────

/**
 * A Git host for the data repo: a UNIVERSAL data-plane that works on any remote (even raw SSH)
 * plus a CAPABILITY-FLAGGED control-plane. Exactly one wins per environment (FR-018).
 *
 * Host-specific (kept local, NOT in git-core): the generic floor's `verifyWebhook` is SYNCHRONOUS
 * (`boolean`), whereas git-github's is `boolean | Promise<boolean>` — so the provider interface
 * itself differs per adapter and is defined here rather than shared.
 */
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
  openPullRequest(input: PullRequestInput): Promise<PullRequestRef>;
  manageWebhook(input: WebhookInput): Promise<WebhookRef>;
  verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean;
  reportCheck(input: CheckInput): Promise<void>;
  manageRelease(input: ReleaseInput): Promise<ReleaseRef>;
  createRepo(input: RepoInput): Promise<RepoRef>;
}

/**
 * Factory signature: the kernel constructs a provider with a resolved GitAuth at boot.
 * Mirrors Appendix J Listing 22: `(ctx) => new GenericProvider(ctx.auth)`.
 */
export type GitProviderFactory = (ctx: { auth: GitAuth }) => GitProvider;
