/**
 * @ever-zero/git-core — the CANONICAL facts-only commit guard (Principle 1, FR-022, NFR-005).
 *
 * The data repo holds FACTS — prose (Markdown + front-matter), records (YAML / JSON), declarative
 * config, guidance, schemas, state, and assets — never application code or generated components /
 * styles. A `commit()` whose files include a code path is rejected BEFORE the data-plane stages
 * anything, so the provider has no path that writes code into the repo.
 *
 * This is the SINGLE canonical home for the code-path predicate (`isCodePath` / `CODE_EXTENSIONS`),
 * extracted from the three git-* adapters (008 T061) where it was vendored 3×. Each adapter's
 * refusal ERROR differs (git-github/git-gitlab throw with a "FACTS only" message, git-generic throws
 * a `FactsOnlyViolation`), so the guard is parameterised over an error factory: {@link makeFactsGuard}
 * builds an `assertFactsOnly` that throws the caller's host-specific error, and {@link assertFactPath}
 * / {@link assertFactsOnly} default to a shared, actionable error for callers that want the canonical
 * one. The PREDICATE (what counts as code) is identical across every host — that is what is shared.
 */

/**
 * Extensions Ever Zero treats as CODE — never permitted in the data repo (facts-only, FR-022,
 * Principle 1). Conservative + explicit: anything not on this list is treated as a fact. Lower-cased
 * match. This is the UNION of the three adapters' prior lists (they were already identical), so every
 * host refuses exactly the same paths.
 */
export const CODE_EXTENSIONS: ReadonlySet<string> = new Set([
  // JS/TS family
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  // other source languages commonly mistaken for content
  '.py',
  '.rs',
  '.go',
  '.java',
  '.kt',
  '.rb',
  '.php',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.swift',
  '.sh',
  '.bash',
  '.ps1',
  // generated front-end artifacts
  '.wasm',
  '.map',
]);

/** Lower-cased extension of a path, including the leading dot (e.g. '.md'); '' if none/dotfile. */
function extOf(path: string): string {
  const base = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return ''; // no dot, or a dotfile like '.gitignore' (treated as config/fact)
  return base.slice(dot).toLowerCase();
}

/** True iff `path` looks like application code or a generated build artifact (not a fact). */
export function isCodePath(path: string): boolean {
  return CODE_EXTENSIONS.has(extOf(path));
}

/** A file entry the facts guard inspects: only its `path` matters to the guard. */
export interface FactPathLike {
  readonly path: string;
}

/**
 * The default facts-only violation error: thrown when a committed path looks like code (FR-022,
 * Principle 1). Callers that need a host-specific error class/message inject their own via
 * {@link makeFactsGuard}; this is the canonical fallback so `assertFactPath`/`assertFactsOnly` are
 * usable directly with an actionable message.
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
 * Build an `assertFactsOnly(files)` that throws `makeError(path)` on the FIRST code path — so a code
 * commit is refused totally and atomically (nothing is staged before the whole input passes). Each
 * host wires the error factory that produces ITS taxonomy's error (git-github/git-gitlab throw a
 * "FACTS only" error; git-generic throws its `FactsOnlyViolation`), while the code-path predicate
 * stays canonical here.
 */
export function makeFactsGuard(
  makeError: (path: string) => Error,
): (files: readonly FactPathLike[]) => void {
  return (files: readonly FactPathLike[]): void => {
    for (const f of files) {
      if (isCodePath(f.path)) throw makeError(f.path);
    }
  };
}

/**
 * Throw {@link FactsOnlyViolation} if `path` is a code path (the canonical single-file guard). Called
 * per file on the commit path so a code commit is refused totally and atomically.
 */
export function assertFactPath(path: string): void {
  if (isCodePath(path)) throw new FactsOnlyViolation(path);
}

/**
 * Reject any committed path that looks like application/source code (defense in depth, FR-022).
 * Throws {@link FactsOnlyViolation} on the FIRST code path, so the whole input is refused before
 * anything is staged. This is {@link makeFactsGuard} bound to the canonical {@link FactsOnlyViolation}.
 */
export const assertFactsOnly = makeFactsGuard((path) => new FactsOnlyViolation(path));
