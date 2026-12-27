/**
 * @ever-zero/plugin-opengap — the `skills` concept recognizer (FR-005).
 *
 * Recognizes the OpenGap `skills/<n>/SKILL.md (Agent-Skills)` paths AS-IS and COPY VERBATIM (strategy 'copy', ArtifactKind 'skill-copy' — never generated; byte-identical).
 * Read-only: it NEVER moves, renames, rewrites, or deletes an OpenGap file (LOAD-BEARING INVARIANT).
 * All path logic via node:path; recognized filenames matched case-sensitively to canonical casing.
 */

import { isDir, isFile, listDir, under } from "../fs.js";
import type { ConceptStatus } from "../contract.js";

/**
 * Recognize the `skills` concept: each `skills/<n>/SKILL.md` is bound AS-IS with the `copy` strategy
 * (Agent-Skills, byte-for-byte — never generated/transformed; ArtifactKind `skill-copy`). Read-only.
 * `undefined` when no `skills/` folder (or no SKILL.md within it) is present.
 */
export async function recognizeSkills(root: string): Promise<ConceptStatus | undefined> {
  const skillsDir = under(root, "skills");
  if (!(await isDir(skillsDir))) return undefined;
  const paths: string[] = [];
  for (const name of await listDir(skillsDir)) {
    const skillMd = under(skillsDir, name, "SKILL.md");
    if (await isFile(skillMd)) paths.push(skillMd);
  }
  if (paths.length === 0) return undefined;
  return { concept: "skills", paths, strategy: "copy" };
}
