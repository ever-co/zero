/**
 * @ever-zero/git-core — the shared substrate every git-* provider adapter builds on.
 *
 * SCOPE (genuinely common across @ever-zero/git-generic, @ever-zero/git-github, @ever-zero/git-gitlab only):
 *   - the source-layer GitProvider TYPE CONTRACT — capability tokens, data-plane values, the
 *     auth-by-reference handle, and the control-plane I/O shapes (see ./contract.ts);
 *   - the host-agnostic CapabilitySet helpers `capabilitySet` / `hasCapability` / `requireCapability`
 *     plus the shared `UnsupportedCapability` error they throw (see ./capability.ts, ./errors.ts);
 *   - the CANONICAL isomorphic-git data-plane (`IsomorphicDataPlane`, see ./data-plane.ts), the
 *     facts-only commit guard (see ./facts.ts), the deterministic `dataVersion` derivations (see
 *     ./data-version.ts), and the auto-rebase concurrency policy (see ./rebase.ts) — extracted from
 *     the three adapters where they were vendored 3× (008 T061). The data-plane's DEFAULTS reproduce
 *     git-github's behavior; each adapter constructs it with its own strategy to preserve behavior.
 *
 * Deliberately NOT here (host-specific — stays in each adapter): per-host auth token flows, the
 * control-plane SDK shells, the webhook verification schemes, the divergent error taxonomy
 * (`MissingSecret` / each host's `FactsOnlyViolation` / `PushRejected` / `PushConflict`), and the
 * GitHub-only DataSource contract.
 *
 * Each adapter re-exports from here so EVERY name a downstream consumer imports stays stable.
 */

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
} from './contract.js';

export { capabilitySet, hasCapability, requireCapability } from './capability.js';
export { UnsupportedCapability } from './errors.js';

// ── the canonical isomorphic-git data-plane + its strategy surface (008 T061) ──
export { IsomorphicDataPlane, DEFAULT_AUTHOR, normalizeRepoPath, joinRepoPath } from './data-plane.js';
export type {
  DataPlaneOptions,
  DataPlaneStrategy,
  DataVersionKind,
  CommitMode,
  RemoteRefMode,
  CommitSignature,
  GitFs,
  GitHttp,
} from './data-plane.js';

// ── the canonical facts-only commit guard ──
export {
  CODE_EXTENSIONS,
  isCodePath,
  assertFactPath,
  assertFactsOnly,
  makeFactsGuard,
  FactsOnlyViolation,
} from './facts.js';
export type { FactPathLike } from './facts.js';

// ── the deterministic dataVersion derivations ──
export {
  dataVersionFromOid,
  dataVersionFromTreeOid,
  makeDataVersion,
  toCoreDataVersion,
} from './data-version.js';

// ── the auto-rebase concurrency policy (research.md D9) ──
export {
  isRealMergeConflict,
  DEFAULT_CONCURRENCY_POLICY,
  DEFAULT_REBASE_RETRIES,
} from './rebase.js';
export type { ConcurrencyPolicy } from './rebase.js';

// ── the data-plane backend selector + the optional native simple-git backend (008 T061) ──
export { selectBackend, GIT_BACKEND_ENV } from './backends/select.js';
export type { GitBackend } from './backends/select.js';
export { SimpleGitDataPlane, loadSimpleGit, simpleGitAvailable } from './backends/simple-git.js';
export type { SimpleGitDataPlaneOptions } from './backends/simple-git.js';

/** Package version marker (parity with sibling @ever-zero/* packages). */
export const VERSION = '0.1.0';
