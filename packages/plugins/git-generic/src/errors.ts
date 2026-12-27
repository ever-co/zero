/**
 * @ever-zero/git-generic — the source-layer error taxonomy.
 *
 * These mirror docs/specs/008-git-providers/contracts/git-provider.ts + data-model.md (FR-005,
 * FR-018, FR-020). `UnsupportedCapability` is byte-identical across every git-* adapter, so it now
 * lives in `@ever-zero/git-core` and is RE-EXPORTED here (the name a consumer imports is unchanged). The
 * host-specific errors below — whose message text is particular to this floor — stay local.
 *
 * The M3 extraction is DONE: the shared `UnsupportedCapability` is owned by `@ever-zero/git-core`; the
 * floor-specific `MissingSecret` / `FactsOnlyViolation` / `PushRejected` remain here because their
 * messages differ per adapter. The exported names/shapes do not change.
 */

// The shared capability-refusal error is canonical in @ever-zero/git-core; re-export it so
// `import { UnsupportedCapability } from '@ever-zero/git-generic'` (and ./errors.js) stays stable.
export { UnsupportedCapability } from '@ever-zero/git-core';

/**
 * Thrown when a credential referenced by name (e.g. `tokenEnv: GITHUB_TOKEN`) cannot be resolved
 * through the secrets provider. There is NO unauthenticated/inline fallback (FR-020, NFR-004).
 */
export class MissingSecret extends Error {
  override readonly name = 'MissingSecret';
  constructor(readonly secretName: string) {
    super(
      `secret '${secretName}' is referenced but not resolvable; set it in the secrets provider — ` +
        `Ever Zero never falls back to an unauthenticated or inline credential (FR-020)`,
    );
  }
}

/**
 * Thrown when a commit would write application code or a generated artifact into the data repo.
 * The data repo holds FACTS, never code (Principle 1, FR-022, NFR-005).
 */
export class FactsOnlyViolation extends Error {
  override readonly name = 'FactsOnlyViolation';
  constructor(readonly path: string) {
    super(
      `refusing to commit '${path}': the data repo holds facts (Markdown / YAML / JSON / config / ` +
        `state / assets), never code or generated artifacts (Principle 1, FR-022)`,
    );
  }
}

/**
 * Thrown when a push is rejected by the remote because it advanced since the last read (a
 * non-fast-forward) and Ever Zero could NOT safely resolve it — never a silent failure (research.md D9).
 *
 * Under the governance-ratified default (`concurrencyPolicy: 'auto-rebase'`) this is the
 * CONFLICT FALLBACK: the auto-rebase replayed Ever Zero's commit onto the new remote head but hit a REAL
 * content conflict (both sides changed the same fact), so Ever Zero refuses rather than force-pushing
 * (Principle 10 — no data loss). Under the legacy `'fail-safe'` policy it is the always-path: the
 * push is refused on any non-fast-forward without attempting a rebase. The type + message are
 * UNCHANGED so existing callers/catch sites stay valid.
 */
export class PushRejected extends Error {
  override readonly name = 'PushRejected';
  constructor(
    readonly branch: string,
    options?: { cause?: unknown },
  ) {
    super(
      `push to '${branch}' was rejected by the remote — it likely advanced since the last read ` +
        `(non-fast-forward). Re-pull, rebase your facts, and push again (D9 — the MVP does not ` +
        `auto-rebase).`,
      options,
    );
  }
}
