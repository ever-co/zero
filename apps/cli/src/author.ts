/**
 * author — resolve the operator identity recorded as provenance on a teaching journal entry or a
 * shadow cut-over (FR-016, FR-024).
 *
 * Both the teaching journal (`base-command.ts`) and `0 shadow promote` stamp WHO performed the
 * action. The rule is identical and was previously duplicated; keeping it here keeps provenance
 * consistent across every verb that records it. The env is read cross-platform (`USER` on POSIX,
 * `USERNAME` on Windows) and falls back to `"unknown"` so an entry is never left without a stamp.
 */

/** The fallback author when neither env var is set (an entry is never left unstamped). */
export const UNKNOWN_AUTHOR = "unknown";

/**
 * Resolve the current operator's name from the environment, cross-platform.
 *
 * @param env the environment to read (defaults to `process.env`); injectable for tests.
 * @returns the resolved username, or {@link UNKNOWN_AUTHOR} when neither var is set/non-empty.
 */
export function resolveAuthor(env: NodeJS.ProcessEnv = process.env): string {
  const name = (env["USER"] ?? env["USERNAME"] ?? "").trim();
  return name.length > 0 ? name : UNKNOWN_AUTHOR;
}
