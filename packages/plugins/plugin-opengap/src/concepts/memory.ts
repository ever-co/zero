/**
 * @ever-zero/plugin-opengap — the `memory` concept recognizer (FR-008).
 *
 * Recognizes the OpenGap `memory/ (+MEMORY.md/context.md/key-decisions.md/memory.yaml/daily-log/)` paths AS-IS and recognize as a source for the existing memory store (NO schema change; merge 'dual').
 * Read-only: it NEVER moves, renames, rewrites, or deletes an OpenGap file (LOAD-BEARING INVARIANT).
 * All path logic via node:path; recognized filenames matched case-sensitively to canonical casing.
 */

import { isDir, under } from "../fs.js";
import type { ConceptStatus } from "../contract.js";

/**
 * Recognize the `memory` concept: the `memory/` folder is bound AS-IS as a source for the EXISTING
 * memory store, leveraging the leading-`memory/`-prefix normalization so the path lines up. NO schema
 * change; strategy `recognize`, merge `dual` (it coexists with a native `.ever/memory/`). Read-only.
 * `undefined` when no `memory/` folder is present.
 */
export async function recognizeMemory(root: string): Promise<ConceptStatus | undefined> {
  const memDir = under(root, "memory");
  if (!(await isDir(memDir))) return undefined;
  return { concept: "memory", paths: [memDir], strategy: "recognize" };
}
