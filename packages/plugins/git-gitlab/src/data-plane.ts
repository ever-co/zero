/**
 * @ever-zero/git-gitlab — the universal data-plane, now the CANONICAL `IsomorphicDataPlane` from
 * `@ever-zero/git-core` bound to GitLab's strategy (008 T061).
 *
 * The universal data-plane (FR-002, NFR-002/NFR-003) — clone / pull / readTree / readBlob / branch /
 * commit / push / dataVersion, backed by `isomorphic-git` (pure-JS) — was vendored 3× and is now
 * extracted to `@ever-zero/git-core`. This module keeps GitLab's PUBLIC surface stable — the same
 * `IsomorphicDataPlane` name, `DataPlaneConfig` type, `assertFactsOnly` / `isCodePath`, and
 * `DEFAULT_GITLAB_AUTHOR` — by binding the canonical with GitLab's behavior: the bundled node http +
 * `node:fs`, a raw-tree-OID `dataVersion` (`dataVersionFromTreeOid`), deterministic-timestamp
 * commits on a checkout-or-create branch, `remoteRef: <ref>` pushes, RAW (un-normalized) commit
 * paths (GitLab's prior behavior), and the inline "…rejected…" conflict error.
 *
 * AUTHOR RECONCILIATION (008 T061, step 3): {@link DEFAULT_GITLAB_AUTHOR} is now the canonical
 * `ever <ever@localhost>` (it was `ever@local`). This is the one intentional behavior reconciliation
 * — no GitLab test asserts on the default identity (the `ever@local` strings in the suites are commit
 * author INPUTS, carried verbatim by the facts-commit path), so nothing else changes.
 */

import {
  IsomorphicDataPlane as CanonicalDataPlane,
  makeFactsGuard,
  DEFAULT_AUTHOR,
  type DataPlaneOptions as CoreDataPlaneOptions,
} from '@ever-zero/git-core';

// GitLab's facts-only refusal historically threw a plain `Error` with a "FACTS only" message; keep
// that exact behavior (no typed FactsOnlyViolation class in this adapter).
export { isCodePath } from '@ever-zero/git-core';

/** Decimal-string author timestamp (seconds) + a zero tz offset for deterministic commits. */
function nowSig(author: { name: string; email: string }): {
  name: string;
  email: string;
  timestamp: number;
  timezoneOffset: number;
} {
  return {
    name: author.name,
    email: author.email,
    timestamp: Math.floor(Date.now() / 1000),
    timezoneOffset: 0,
  };
}

/**
 * Reject any committed path that looks like application/source code (defense in depth, FR-022). GitLab
 * throws a plain `Error` with a "FACTS only" message (its historical taxonomy), built over the shared
 * canonical predicate so the refused paths are identical to the other adapters'.
 */
export const assertFactsOnly = makeFactsGuard(
  (path) =>
    new Error(
      `Refusing to commit '${path}': the data repo holds FACTS only — never application ` +
        `code or generated artifacts (FR-022, Principle 1). Commit content/config/schemas/state.`,
    ),
);

/** The default committer identity for `pull`'s internal merge step (facts commits use the caller's). */
export const DEFAULT_GITLAB_AUTHOR = DEFAULT_AUTHOR;

/** Config the data-plane needs: where the working clone lives + the resolved credential. */
export interface DataPlaneConfig
  extends Pick<
    CoreDataPlaneOptions,
    'auth' | 'dir' | 'defaultBranch' | 'author' | 'concurrencyPolicy' | 'maxRebaseRetries'
  > {
  /** The remote URL (HTTPS preferred for the pure-JS http client). */
  readonly url: string;
}

/**
 * The pure-JS data-plane. The canonical `IsomorphicDataPlane` bound to GitLab's behavior (bundled
 * http + node:fs, tree-OID dataVersion, deterministic-timestamp commits, `remoteRef: <ref>` pushes,
 * raw commit paths, inline conflict error). One instance per resolved provider; constructed once at
 * boot (§75.3).
 */
export class IsomorphicDataPlane extends CanonicalDataPlane {
  constructor(cfg: DataPlaneConfig) {
    super({
      ...cfg,
      dataVersionKind: 'tree-oid',
      commitMode: 'checkout-or-create',
      remoteRefMode: 'ref',
      normalizePaths: false,
      commitSignature: nowSig,
      factsGuard: assertFactsOnly,
      conflictError: (branch, cause) =>
        new Error(
          `Push of '${branch}' rejected: ${cause ?? 'non-fast-forward'}. The remote advanced since ` +
            `the read; Ever Zero rebases automatically on a non-conflicting advance, but this is a real ` +
            `content conflict (or retries were exhausted) — re-read the tree, rebase your facts, and ` +
            `retry (concurrencyPolicy 'fail-safe' restores the always-refuse behavior; research.md D9).`,
        ),
    });
  }
}
