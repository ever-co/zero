/**
 * @ever-zero/git-gitlab — the auto-rebase concurrency policy + conflict classifier (research.md D9,
 * governance; spec 008-git-providers FR-009/FR-025).
 *
 * The ratified `concurrencyPolicy: 'auto-rebase'` default replays Ever Zero's commit onto an advanced
 * remote head and retries the push (see `data-plane.ts#push`). It MUST only auto-resolve the
 * NON-conflicting concurrent-advance case: when the rebase hits a REAL content conflict (both sides
 * changed the same fact), Ever Zero never force-pushes — it falls back to the same inline conflict error
 * the legacy `'fail-safe'` policy returns. This module owns the policy type, its ratified defaults,
 * and the single predicate that distinguishes "a real merge conflict happened" from any other
 * failure, so those live in one place and are unit-testable with no GitLab host required. Kept
 * structurally aligned with the git-generic / git-github adapters, which enforce the same invariant.
 */

/**
 * How the data-plane's `push` resolves a non-fast-forward (the remote advanced since the read).
 *
 *  - `'auto-rebase'` — the governance-ratified default: re-read the new remote head,
 *    replay Ever Zero's commit onto it, and retry the push (bounded retries). A REAL content conflict
 *    falls back to the conflict error — never force-pushed.
 *  - `'fail-safe'` — the previous default, kept selectable: refuse with the conflict error and
 *    re-read; never rebase, never force-push.
 */
export type ConcurrencyPolicy = 'auto-rebase' | 'fail-safe';

/** The governance-ratified default: auto-rebase-and-retry on concurrent advance. */
export const DEFAULT_CONCURRENCY_POLICY: ConcurrencyPolicy = 'auto-rebase';

/** Default bound on auto-rebase attempts before `push` surfaces the conflict error (research.md D9). */
export const DEFAULT_REBASE_RETRIES = 3;

/** The stable isomorphic-git error `code`s that mean "the 3-way merge could not auto-resolve". */
const MERGE_CONFLICT_CODES: ReadonlySet<string> = new Set([
  'MergeNotSupportedError',
  'MergeConflictError',
]);

/**
 * True iff `err` is isomorphic-git's "real, unresolvable content conflict" signal — both the local
 * commit and the advanced remote changed the SAME fact. The auto-rebase path treats this as the
 * bright line: a real conflict is NEVER force-pushed; the caller falls back to the conflict error (the
 * fail-safe behavior, no data loss). Any other failure (network, auth, a programming error) is
 * deliberately NOT classified as a content conflict so it can surface distinctly. We match on the
 * stable `.code` (not `instanceof`, brittle across duplicate library copies in a monorepo).
 */
export function isRealMergeConflict(err: unknown): boolean {
  if (err == null || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && MERGE_CONFLICT_CODES.has(code);
}
