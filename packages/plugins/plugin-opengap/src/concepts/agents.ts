/**
 * @ever-zero/plugin-opengap — the `agents` concept recognizer (FR-012).
 *
 * Recognizes the OpenGap `agents/<n>/` paths AS-IS and recognize the subagent set (nested manifests).
 * Read-only: it NEVER moves, renames, rewrites, or deletes an OpenGap file (LOAD-BEARING INVARIANT).
 * All path logic via node:path; recognized filenames matched case-sensitively to canonical casing.
 */

import { extname } from "node:path";

import { isDir, listDir, under } from "../fs.js";
import type { ConceptStatus } from "../contract.js";

/**
 * Recognize the `agents` concept: BOTH the recursive `agents/<n>/` form (a nested manifest dir) and
 * the single-file `agents/<n>.md` form are bound AS-IS as delegation targets (strategy `recognize`).
 * Nothing relocated. Read-only. `undefined` when no `agents/` folder (or no entries) is present.
 */
export async function recognizeAgents(root: string): Promise<ConceptStatus | undefined> {
  const agentsDir = under(root, "agents");
  if (!(await isDir(agentsDir))) return undefined;
  const paths: string[] = [];
  for (const name of await listDir(agentsDir)) {
    const full = under(agentsDir, name);
    if (await isDir(full)) {
      paths.push(full); // recursive agents/<n>/
    } else if (extname(name) === ".md") {
      paths.push(full); // single-file agents/<n>.md
    }
  }
  if (paths.length === 0) return undefined;
  return { concept: "agents", paths, strategy: "recognize" };
}
