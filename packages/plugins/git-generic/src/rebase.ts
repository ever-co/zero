/**
 * @ever-zero/git-generic — the auto-rebase conflict classifier (research.md D9, governance-ratified
 * spec 008-git-providers FR-009/FR-025).
 *
 * The ratified `concurrencyPolicy: 'auto-rebase'` default replays Ever Zero's commit onto an advanced
 * remote head and retries the push (see `data-plane.ts#push`). It MUST only auto-resolve the
 * NON-conflicting concurrent-advance case: when the rebase hits a REAL content conflict (both sides
 * changed the same fact), Ever Zero never force-pushes — it falls back to the same typed conflict error
 * the legacy `'fail-safe'` policy returns. This module owns the single predicate that distinguishes
 * "a real merge conflict happened" from any other failure, so the decision lives in one place and is
 * unit-testable in isolation (no git host required).
 *
 * isomorphic-git signals an unresolvable 3-way merge by throwing one of two typed errors with stable
 * `.code`s (it does NOT reject a merge as a value the way `push` reports a rejected ref):
 *   - `MergeNotSupportedError` — `abortOnConflict: true` (our setting) aborts the merge and throws
 *     this WITHOUT mutating the working dir/index (the safe, no-cleanup path), and
 *   - `MergeConflictError` — the same condition when conflict markers were written instead.
 * We match on the stable `.code` (not `instanceof`, which is brittle across duplicate copies of the
 * library in a monorepo) so a real same-fact conflict reliably routes to the fail-safe fallback.
 */

/** The stable isomorphic-git error `code`s that mean "the 3-way merge could not auto-resolve". */
const MERGE_CONFLICT_CODES: ReadonlySet<string> = new Set([
  'MergeNotSupportedError',
  'MergeConflictError',
]);

/**
 * True iff `err` is isomorphic-git's "this merge has a real, unresolvable content conflict" signal —
 * i.e. both the local commit and the advanced remote changed the SAME fact. The auto-rebase path
 * treats this as the bright line: a real conflict is NEVER force-pushed; the caller falls back to the
 * typed {@link import('./errors.js').PushRejected} (the fail-safe behavior, no data loss). Any other
 * failure (network, auth, a programming error) is deliberately NOT classified as a content conflict
 * so the caller can surface it distinctly rather than silently swallowing it as "just a conflict".
 */
export function isRealMergeConflict(err: unknown): boolean {
  if (err == null || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && MERGE_CONFLICT_CODES.has(code);
}
