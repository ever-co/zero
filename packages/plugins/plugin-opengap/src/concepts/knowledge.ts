/**
 * @ever-zero/plugin-opengap — the `knowledge` concept recognizer (FR-010).
 *
 * Recognizes the OpenGap `knowledge/ (+index.yaml)` paths AS-IS and recognize the content folder as facts in place.
 * Read-only: it NEVER moves, renames, rewrites, or deletes an OpenGap file (LOAD-BEARING INVARIANT).
 * All path logic via node:path; recognized filenames matched case-sensitively to canonical casing.
 */

import { isDir, isFile, under } from "../fs.js";
import type { ConceptStatus } from "../contract.js";

/**
 * Recognize the `knowledge` concept: the `knowledge/` content folder (+ its `index.yaml` when
 * present) is bound AS-IS as a grounding source in place (strategy `recognize`). Read-only.
 * `undefined` when no `knowledge/` folder is present.
 */
export async function recognizeKnowledge(root: string): Promise<ConceptStatus | undefined> {
  const knDir = under(root, "knowledge");
  if (!(await isDir(knDir))) return undefined;
  const paths: string[] = [knDir];
  const index = under(knDir, "index.yaml");
  if (await isFile(index)) paths.push(index);
  return { concept: "knowledge", paths, strategy: "recognize" };
}
