/**
 * @ever-zero/git-core — the SHARED source-layer GitProvider type contract (RE-EXPORTED from @ever-zero/core).
 *
 * Every git-* adapter (@ever-zero/git-generic, @ever-zero/git-github, @ever-zero/git-gitlab) implements the same
 * source-layer capability for the data repo, and the value/data-plane/control-plane I/O SHAPES are
 * byte-identical across all of them. They are now factored CANONICALLY into `@ever-zero/core` (the shared
 * foundation every package builds on) at `@ever-zero/core/git`, so there is ONE definition instead of
 * three field-for-field copies. This module RE-EXPORTS those names so the public surface of
 * `@ever-zero/git-core` — and every adapter that re-exports from here — is unchanged: a downstream
 * consumer that does `import type { DataVersion } from '@ever-zero/git-github'` (etc.) sees the EXACT same
 * type it always did. The names/shapes did NOT change when the canonical home moved.
 *
 * These shapes MIRROR `docs/specs/008-git-providers/contracts/git-provider.ts` (FR-001..FR-010,
 * FR-018..FR-022 · Design §35, §72.1, Appendix J Listing 22). What stays HOST-SPECIFIC and is NOT
 * here: the provider interface itself (each adapter names + shapes its own `GitProvider` /
 * `GitProviderContract`, e.g. `verifyWebhook` may be sync on one host and `Promise`-returning on
 * another), the `GitProviderFactory` alias, and the GitHub-only DataSource contract.
 *
 * D8 + M0 (DONE): both promotions landed. The LOOSE `GitProvider`/`DataSource` placeholders
 * (`{ resolveRef? }` / `{ fetch? }`) the capability REFS are typed against live in `@ever-zero/core`'s
 * `lifecycle` module (D8); the FULLER source-layer SHAPES below — a much richer host contract than
 * those loose bases — now live canonically in `@ever-zero/core`'s `git` module (M0, this file's former
 * "separate decision"). The shapes are ADDITIVE to the loose bases (a real provider stays
 * structurally assignable to the loose `GitProvider`), and `@ever-zero/core` imports NOTHING from
 * `@ever-zero/git-core` — the dependency edge runs git-core → core only (never the reverse).
 *
 * Sourced from the `@ever-zero/core/git` subpath (NOT the flat `@ever-zero/core` entry) because the structured
 * `DataVersion` interface (`{ ref, hash }`) deliberately differs from the opaque `DataVersion = string`
 * grounding stamp `@ever-zero/core`'s main entry exports; the dedicated subpath keeps BOTH names intact.
 */

// ─── the canonical source-layer shapes now live in @ever-zero/core/git ───
// Re-exported here by name so the public surface of @ever-zero/git-core (and every adapter that re-exports
// from it) is unchanged — only the canonical home moved (M0: GitProvider/DataSource contract → core).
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
} from '@ever-zero/core/git';
