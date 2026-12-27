/**
 * @ever-zero/plugin-opengap — the `workflows` concept recognizer (FR-015).
 *
 * Recognizes the OpenGap `workflows/*.{yaml,md}` paths AS-IS and recognize the workflow set as facts in place.
 * Read-only: it NEVER moves, renames, rewrites, or deletes an OpenGap file (LOAD-BEARING INVARIANT).
 * All path logic via node:path; recognized filenames matched case-sensitively to canonical casing.
 */

import { extname } from "node:path";

import { isDir, isFile, listDir, under } from "../fs.js";
import type { ConceptStatus } from "../contract.js";

/**
 * Recognize the `workflows` concept: each `workflows/*.{yaml,md}` is bound AS-IS as facts in place
 * (strategy `recognize`). Recognizing a workflow NEVER executes it. Read-only. `undefined` when no
 * `workflows/` folder (or no entries) is present.
 */
export async function recognizeWorkflows(root: string): Promise<ConceptStatus | undefined> {
  const wfDir = under(root, "workflows");
  if (!(await isDir(wfDir))) return undefined;
  const paths: string[] = [];
  for (const name of await listDir(wfDir)) {
    const ext = extname(name);
    if (ext === ".yaml" || ext === ".yml" || ext === ".md") {
      const full = under(wfDir, name);
      if (await isFile(full)) paths.push(full);
    }
  }
  if (paths.length === 0) return undefined;
  return { concept: "workflows", paths, strategy: "recognize" };
}
