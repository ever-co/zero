/**
 * @ever-zero/plugin-opengap — the `instructions` concept recognizer (FR-004, FR-005; NFR-003).
 *
 * Recognizes the OpenGap identity files (`SOUL.md` + optional `RULES.md`/`DUTIES.md`/`PROMPT.md` +
 * the sectioned `AGENTS.md`) AS-IS and surfaces them as instruction SOURCES for the native
 * instruction set (041 owns the actual assembly). Read-only: it NEVER moves, renames, rewrites, or
 * deletes an OpenGap file (LOAD-BEARING INVARIANT). All path logic via node:path; recognized
 * filenames matched case-sensitively to canonical casing.
 *
 * NO-FORK (U3 mandate): the deterministic assembly ORDER is NOT re-implemented here. The set of
 * present canonical filenames is gathered read-only, then ordered by the pure 036 helper
 * `assemblyOrder` exported from `@ever-zero/core` (`onramp/layout/conventions.ts`). The order is
 * therefore SOUL → RULES → DUTIES → PROMPT → AGENTS (the sectioned `AGENTS.md` appended last) and
 * can never drift from 036. Section-splitting of `AGENTS.md` (tooling vs served-agent instructions)
 * is likewise the consumer's job via `@ever-zero/core`'s `splitAgentsMd`; this recognizer surfaces the
 * file as a source and never forks that semantics.
 */

import { assemblyOrder } from "@ever-zero/core";

import { INSTRUCTION_ORDER } from "../concept-map.js";
import { isFile, under } from "../fs.js";
import type { ConceptStatus } from "../contract.js";

/**
 * Recognize the `instructions` concept: the PRESENT canonical instruction files, ordered by the 036
 * `assemblyOrder` canon (NOT a local fork). Read-only; surfaces sources only (041 assembles).
 * `undefined` when none are present.
 */
export async function recognizeInstructions(root: string): Promise<ConceptStatus | undefined> {
  // Read-only probe: which canonical instruction filenames are actually present on disk.
  const present: string[] = [];
  for (const name of INSTRUCTION_ORDER) {
    if (await isFile(under(root, name))) present.push(name);
  }
  if (present.length === 0) return undefined;
  // Delegate ORDERING to the 036 canon (drops any non-canonical name, never the input order).
  const ordered = assemblyOrder(present);
  const paths = ordered.map((name) => under(root, name));
  return { concept: "instructions", paths, strategy: "assemble" };
}
