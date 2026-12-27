/**
 * @ever-zero/git-generic — the universal data-plane, now the CANONICAL `IsomorphicDataPlane` from
 * `@ever-zero/git-core` bound to the generic floor's strategy (008 T061).
 *
 * isomorphic-git is pure-JS: it runs in Node, Bun, Deno, and at the edge/serverless with NO local
 * `git` binary, against ANY remote — including a raw SSH/bare remote with no host API. The
 * IMPLEMENTATION (clone/pull/readTree/readBlob/branch/commit/push/dataVersion + the auto-rebase
 * concurrency policy) was vendored 3× and is now extracted to `@ever-zero/git-core`. This module keeps the
 * floor's PUBLIC surface stable — the same `IsomorphicDataPlane` name, `DataPlaneOptions` shape,
 * `DEFAULT_AUTHOR`, and `normalizeRepoPath` — by binding the canonical with the floor's behavior:
 * an INJECTED `fs`/`http` (edge-safe, Appendix L.5), a SHA-256-over-tree-OID `dataVersion`
 * (`makeDataVersion`), commits to the current HEAD, the anonymous-auth fallback (a public remote
 * proceeds unauthenticated), a propagating non-`PushRejectedError` throw, and the typed
 * {@link PushRejected} on refusal. The canonical's strategy fields make each of these exact so every
 * existing generic test still holds.
 */

import {
  IsomorphicDataPlane as CanonicalDataPlane,
  makeFactsGuard,
  DEFAULT_AUTHOR as CORE_DEFAULT_AUTHOR,
  type DataPlaneOptions as CoreDataPlaneOptions,
  type GitFs as CoreGitFs,
  type GitHttp as CoreGitHttp,
} from '@ever-zero/git-core';

import { FactsOnlyViolation, PushRejected } from './errors.js';

// Re-export the canonical traversal-guard helper unchanged.
export { normalizeRepoPath } from '@ever-zero/git-core';

/** The filesystem isomorphic-git reads/writes through (an injected promise-fs client on the floor). */
export type GitFs = CoreGitFs;

/** The HTTP client isomorphic-git uses for clone/fetch/push (e.g. `isomorphic-git/http/node`). */
export type GitHttp = CoreGitHttp;

/** The default committer identity when an op stages something without an explicit author. */
export const DEFAULT_AUTHOR = CORE_DEFAULT_AUTHOR;

/**
 * Everything the floor's data-plane needs that the host runtime supplies (FR-002). `fs`/`http` are
 * REQUIRED here (the floor is parameterised over an explicit backend so the same code runs on Node
 * and Deno/edge) even though the canonical defaults them.
 */
export interface DataPlaneOptions
  extends Pick<
    CoreDataPlaneOptions,
    'auth' | 'dir' | 'author' | 'corsProxy' | 'concurrencyPolicy' | 'maxRebaseRetries'
  > {
  /** The explicit fs backend (Node `fs`, an in-memory fs, or a Deno shim). */
  readonly fs: GitFs;
  /** The explicit http backend for clone/fetch/push. */
  readonly http: GitHttp;
}

/** The floor's facts-only guard: the canonical predicate, throwing the floor's `FactsOnlyViolation`. */
const genericFactsGuard = makeFactsGuard((path) => new FactsOnlyViolation(path));

/**
 * The pure-JS data-plane: clone / pull / readTree / readBlob / branch / commit / push, plus the
 * `dataVersion` derivation. The canonical `IsomorphicDataPlane` bound to the floor's behavior
 * (injected fs/http, SHA-256 dataVersion, HEAD commits, anonymous-auth fallback, typed
 * {@link PushRejected}). One instance is bound to one working dir + backend at boot (§75.3).
 */
export class IsomorphicDataPlane extends CanonicalDataPlane {
  constructor(opts: DataPlaneOptions) {
    super({
      ...opts,
      dataVersionKind: 'tree-sha256',
      commitMode: 'head',
      remoteRefMode: 'none',
      singleBranch: false,
      normalizePaths: true,
      anonymousAuthFallback: true,
      rethrowNonRejectPush: true,
      factsGuard: genericFactsGuard,
      conflictError: (branch, cause) => new PushRejected(branch, { cause }),
    });
  }
}
