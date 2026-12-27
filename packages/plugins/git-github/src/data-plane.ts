/**
 * @ever-zero/git-github — the universal data-plane, now the CANONICAL `IsomorphicDataPlane` from
 * `@ever-zero/git-core` bound to GitHub's strategy (008 T061).
 *
 * The isomorphic-git data-plane IMPLEMENTATION (clone / pull / readTree / readBlob / branch / commit
 * / push / dataVersion, the auto-rebase concurrency policy, the traversal-guarded path helpers) was
 * vendored 3× across git-github / git-gitlab / git-generic and is now extracted to `@ever-zero/git-core`
 * as the single canonical `IsomorphicDataPlane`. This module keeps GitHub's PUBLIC surface stable —
 * the same `DataPlane` name, `new DataPlane(opts)` semantics, `DEFAULT_DATA_PLANE_AUTHOR`, and the
 * facts/normalize helpers — by re-exporting from git-core and binding the canonical with GitHub's
 * behavior: commit-oid `dataVersion` (git's raw commit sha), a ref-based commit, `refs/heads/<ref>`
 * pushes, and the typed {@link PushConflict} / {@link FactsOnlyViolation} on refusal. The DEFAULTS of
 * the canonical already reproduce this behavior; the strategy fields below make the host errors
 * (and their messages) exact so every existing GitHub test still holds.
 */

import {
  IsomorphicDataPlane,
  makeFactsGuard,
  DEFAULT_AUTHOR,
  type DataPlaneOptions as CoreDataPlaneOptions,
  type GitFs as CoreGitFs,
} from '@ever-zero/git-core';

import { FactsOnlyViolation, PushConflict } from './errors.js';

// Re-export the canonical predicate + normalize helper unchanged; `assertFactsOnly` is re-bound below
// so it throws GitHub's `FactsOnlyViolation` (its "FACTS only" message), preserving the exact error
// existing GitHub tests assert.
export { isCodePath, normalizeRepoPath } from '@ever-zero/git-core';

/** The filesystem isomorphic-git reads/writes through (defaults to `node:fs`). */
export type GitFs = CoreGitFs;

/** The default committer identity used by `pull`'s merge step when no author is configured. */
export const DEFAULT_DATA_PLANE_AUTHOR = DEFAULT_AUTHOR;

/**
 * Construction options for the GitHub-bound {@link DataPlane}. GitHub bundles the http transport and
 * defaults `fs` to `node:fs`, so `fs` is OPTIONAL; the concurrency/clone knobs are the canonical set.
 * (A subset of the canonical {@link CoreDataPlaneOptions}: GitHub never injects `http`, `url`, or a
 * custom strategy — those are fixed below.)
 */
export type DataPlaneOptions = Pick<
  CoreDataPlaneOptions,
  | 'auth'
  | 'dir'
  | 'fs'
  | 'defaultBranch'
  | 'author'
  | 'cloneDepth'
  | 'singleBranch'
  | 'concurrencyPolicy'
  | 'maxRebaseRetries'
> & {
  /** The remote URL (https). Set by `clone`; reused by `pull` / `push`. */
  remoteUrl?: string;
};

/**
 * GitHub's facts-only guard: the canonical code-path predicate, throwing GitHub's
 * {@link FactsOnlyViolation} (its "FACTS only" message). Exported as `assertFactsOnly` so callers and
 * tests importing it from this module get GitHub's error, exactly as before the extraction.
 */
export const assertFactsOnly = makeFactsGuard((path) => new FactsOnlyViolation(path));

/**
 * The GitHub data-plane. The canonical `IsomorphicDataPlane` bound to GitHub's behavior (commit-oid
 * dataVersion, ref-based commit, `refs/heads/<ref>` pushes, typed {@link PushConflict}). One instance
 * per resolved provider (resolution happens once at boot, §75.3); the request path never re-clones.
 */
export class DataPlane extends IsomorphicDataPlane {
  constructor(opts: DataPlaneOptions) {
    super({
      ...opts,
      dataVersionKind: 'commit-oid',
      commitMode: 'ref',
      remoteRefMode: 'refs/heads',
      normalizePaths: true,
      factsGuard: assertFactsOnly,
      conflictError: (branch, cause) => new PushConflict(branch, { cause }),
    });
  }
}
