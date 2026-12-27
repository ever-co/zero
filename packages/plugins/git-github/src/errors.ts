/**
 * @ever-zero/git-github — the error taxonomy.
 *
 * Refusal must be TOTAL, not best-effort (FR-005): a control-plane op against a host that does
 * not advertise the capability throws `UnsupportedCapability` rather than silently no-op'ing.
 * A missing credential reference throws `MissingSecret` with NO unauthenticated fallback (FR-020).
 *
 * Realized (the M3 split is DONE): the shared `UnsupportedCapability` is owned by `@ever-zero/git-core`
 * and is RE-EXPORTED here (the name a consumer imports is unchanged). The host-specific
 * `MissingSecret` / `FactsOnlyViolation` / `PushConflict` stay local because their messages (and
 * `PushConflict`'s name) differ per adapter. No further action.
 */

// The shared capability-refusal error is canonical in @ever-zero/git-core; re-export it so
// `import { UnsupportedCapability } from '@ever-zero/git-github'` (and ./errors.js) stays stable.
export { UnsupportedCapability } from '@ever-zero/git-core';

/**
 * Thrown when a credential reference (e.g. `tokenEnv: GITHUB_TOKEN`) cannot be resolved through
 * the secrets provider. There is deliberately NO fallback to an unauthenticated or inline
 * credential (FR-020, NFR-004, Edge Case).
 */
export class MissingSecret extends Error {
  override readonly name = 'MissingSecret';
  constructor(readonly secretName: string) {
    super(
      `missing secret '${secretName}': declare it in the plugin manifest 'needs.secrets' and ` +
        `provide it through the secrets provider — Ever Zero never falls back to an inline or ` +
        `unauthenticated credential (FR-020)`,
    );
  }
}

/**
 * Thrown when a `commit()` is handed a path that looks like application/source code or a generated
 * build artifact. The data repo holds FACTS ONLY — never code (FR-022, Principle 1, NFR-005). The
 * whole commit is refused BEFORE anything is staged, so the adapter has no path that writes code
 * into the repo (mirrors git-gitlab / git-generic, which enforce the same invariant).
 */
export class FactsOnlyViolation extends Error {
  override readonly name = 'FactsOnlyViolation';
  constructor(readonly path: string) {
    super(
      `refusing to commit '${path}': the data repo holds FACTS only — never application code or ` +
        `generated artifacts (FR-022, Principle 1). Commit content/config/schemas/state instead.`,
    );
  }
}

/**
 * Thrown when a commit's push fails because the remote advanced since the read.
 * MVP fails with an actionable conflict error rather than auto-rebasing (plan §Complexity, D9).
 */
export class PushConflict extends Error {
  override readonly name = 'PushConflict';
  constructor(
    readonly branch: string,
    options?: { cause?: unknown },
  ) {
    super(
      `push to '${branch}' rejected: the remote advanced since the last read. Re-read the tree, ` +
        `rebase your facts, and commit again (D9 — MVP does not auto-rebase).`,
      options,
    );
  }
}
