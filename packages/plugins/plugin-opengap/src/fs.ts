/**
 * @ever-zero/plugin-opengap — read-only filesystem probes (045, FR-002, FR-011; Principle 1).
 *
 * The ONLY filesystem surface the plugin uses. Every helper is strictly READ-ONLY: it stats, reads,
 * or lists — it NEVER writes, moves, renames, or deletes a file (LOAD-BEARING INVARIANT: a recognized
 * OpenGap repo is byte-identical before and after recognition). All path logic goes through node:path
 * (no hardcoded "/"); recognized filenames are matched case-sensitively to the standard's canonical
 * capitalization (matching 036's ASSEMBLY_ORDER policy). Windows-first.
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/** Does a path exist (file or directory)? Read-only `stat` probe; never throws on absence. */
export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Is `path` a present, regular file? Read-only. */
export async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Is `path` a present directory? Read-only. */
export async function isDir(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** List a directory's entries (sorted for determinism); `[]` when absent. Read-only. */
export async function listDir(dir: string): Promise<string[]> {
  try {
    return [...(await readdir(dir))].sort();
  } catch {
    return [];
  }
}

/** Read a UTF-8 file's text; `undefined` when absent. Read-only. */
export async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

/** Join `root` with `segments` (node:path; no hardcoded separators). */
export function under(root: string, ...segments: string[]): string {
  return join(root, ...segments);
}
