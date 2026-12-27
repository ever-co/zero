/**
 * @ever-zero/git-generic — the floor's facts-only guard binding (008 T061).
 *
 * The code-path predicate (`isCodePath` / `CODE_EXTENSIONS`) is now canonical in `@ever-zero/git-core`.
 * The floor's own error message differs from the other adapters', so `assertFactPath` is re-bound
 * here to throw the floor's {@link FactsOnlyViolation} (its "the data repo holds facts …" message),
 * preserving the exact error existing generic tests assert. The DATA-PLANE's commit path uses the
 * same guard via `@ever-zero/git-core`'s `makeFactsGuard` (see ./data-plane.ts).
 */

import { isCodePath } from '@ever-zero/git-core';

import { FactsOnlyViolation } from './errors.js';

/**
 * Throw the floor's {@link FactsOnlyViolation} if `path` is a code path. Called per file on the commit
 * path so a code commit is refused totally and atomically (nothing is staged before the whole input
 * passes). The predicate is the shared canonical one; only the error is floor-specific.
 */
export function assertFactPath(path: string): void {
  if (isCodePath(path)) throw new FactsOnlyViolation(path);
}
