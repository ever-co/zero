/**
 * create-ever-zero — the bare-`0` branch decision (FR-008, NFR-005, D2; §24.7).
 *
 * A cheap, deterministic filesystem scan — NO model call — classifies the directory into one of
 * three branches: empty → scaffold; detected-app → in-place offer; has-content → autodiscover.
 * This is the single decision bare `0` makes before any agent turn, and it must be IMMEDIATE
 * (NFR-005, Principle 4).
 *
 * M2 (resolved — STAYS in create-ever-zero): the on-ramp ENGINE stays here; `@ever-zero/core` is IO-free by
 *   design. `classifyDirectory` READS the filesystem (it lists the cwd to judge empty, then drives
 *   the fs-bound detect/autodiscover passes), so it belongs in this app, not in core. The shared
 *   CONTRACT it returns (`DirectoryClassification`) lives in `@ever-zero/core/onramp` (via `./contract.js`).
 */

import { readdir } from "node:fs/promises";
import type { DirectoryClassification } from "./contract.js";
import { detectFromEntries, type DetectOptions } from "./detect.js";
import { discoverFromEntries, type AutodiscoverOptions } from "./autodiscover.js";

/**
 * Entries ignored when judging "empty" (CL-5 default: by file content, ignoring a bare `.git/`)
 * so an initialized-but-empty repo still scaffolds.
 *
 * TODO(CL-5): "empty" is judged by file content here, ignoring VCS/OS cruft. Whether to instead
 *   use Git working-tree status is unresolved — see research.md CL-5.
 */
export const EMPTY_IGNORED: ReadonlySet<string> = new Set([
  ".git",
  ".DS_Store",
  "Thumbs.db",
  ".gitkeep",
  ".gitattributes",
  "desktop.ini",
]);

/** True when the directory has no meaningful files (ignoring a bare `.git/` etc.). */
function isEmptyDir(entries: readonly string[]): boolean {
  return entries.every((name) => EMPTY_IGNORED.has(name));
}

/** Optional, additive tuning forwarded to the underlying detect/autodiscover passes. */
export interface ClassifyOptions {
  /** Recognition overrides for the detected-app pass (see {@link DetectOptions}). */
  detect?: DetectOptions;
  /** Tuning for the content pass (see {@link AutodiscoverOptions}). */
  autodiscover?: AutodiscoverOptions;
}

/**
 * FR-008: inspect the cwd and branch. Exactly one `kind` is returned (discriminated union).
 *
 * Precedence (CL-1 default, flagged): empty → detected-app → has-content. When a directory is
 * BOTH a detected app and has discoverable content, the APP signal wins; the user is always
 * prompted, never silently branched.
 *
 * TODO(CL-1): overlap precedence (content + app) — app wins here; see research.md CL-1.
 *
 * @param cwd  Directory to classify (read-only).
 * @param opts Optional additive tuning forwarded to detect/autodiscover.
 */
export async function classifyDirectory(
  cwd: string,
  opts: ClassifyOptions = {},
): Promise<DirectoryClassification> {
  // A missing or unreadable directory still takes the empty branch (FR-026).
  // Keep the listing local to this call so a later setup sees any edits.
  const entries = await readdir(cwd).catch(() => []);
  if (isEmptyDir(entries)) {
    return { kind: "empty", path: cwd };
  }

  const detection = await detectFromEntries(cwd, entries, opts.detect);
  if (detection.framework !== null) {
    return { kind: "detected-app", path: cwd, detection };
  }

  const content = await discoverFromEntries(cwd, entries, opts.autodiscover);
  return { kind: "has-content", path: cwd, content };
}
