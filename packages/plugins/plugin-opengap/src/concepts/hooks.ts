/**
 * @ever-zero/plugin-opengap — the `hooks` concept recognizer (FR-014).
 *
 * Recognizes the OpenGap `hooks/*.{yaml,md}` paths AS-IS and bridge onto Ever Zero's hook bus; a recognized hook executes only behind the policy gate + sandbox (P5/P6) — recognition never runs it.
 * Read-only: it NEVER moves, renames, rewrites, or deletes an OpenGap file (LOAD-BEARING INVARIANT).
 * All path logic via node:path; recognized filenames matched case-sensitively to canonical casing.
 */

import { isDir, isFile, listDir, under } from "../fs.js";
import type { ConceptStatus } from "../contract.js";

/**
 * Recognize the `hooks` concept: every file under `hooks/` (the `*.yaml` definitions AND any script
 * bodies) is bound AS DATA with the `bridge` strategy (mapped onto Ever Zero's hook bus). Recognizing a
 * hook NEVER executes it — a recognized script runs only behind the policy gate + sandbox (P5/P6).
 * Read-only. `undefined` when no `hooks/` folder (or no entries) is present.
 */
export async function recognizeHooks(root: string): Promise<ConceptStatus | undefined> {
  const hooksDir = under(root, "hooks");
  if (!(await isDir(hooksDir))) return undefined;
  const paths: string[] = [];
  for (const name of await listDir(hooksDir)) {
    const full = under(hooksDir, name);
    if (await isFile(full)) paths.push(full);
  }
  if (paths.length === 0) return undefined;
  return { concept: "hooks", paths, strategy: "bridge" };
}
