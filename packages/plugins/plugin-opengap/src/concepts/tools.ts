/**
 * @ever-zero/plugin-opengap — the `tools` concept recognizer (FR-011).
 *
 * Recognizes the OpenGap `tools/<n>.yaml (+ bring-your-own sidecar .py/.sh/.js)` paths AS-IS and recognize YAML as facts; sidecar used as-is, never clobbered, never required (037 FR-025).
 * Read-only: it NEVER moves, renames, rewrites, or deletes an OpenGap file (LOAD-BEARING INVARIANT).
 * All path logic via node:path; recognized filenames matched case-sensitively to canonical casing.
 *
 * TODO([NEEDS CLARIFICATION] T014/T050 — `tools/*.yaml` sidecar handling per guest). When a
 * `tools/<n>.yaml` ships an optional sidecar (`.py`/`.sh`/`.js`), how the bring-your-own-code rule
 * (037 FR-025) applies PER GUEST TARGET — use the sidecar as-is where the target can consume it, vs.
 * still materialize a typed wrapper — must be pinned per target. Today: only the declarative YAML is
 * bound as a fact; the sidecar is BYO-code (used as-is, never clobbered, never required), the
 * conservative default that holds for every target.
 * → spec.md "Clarifications" (item: `tools/*.yaml` sidecar-implementation handling); plan.md
 *   "Complexity & Risks". ROUTED TO GOVERNANCE.
 */

import { extname } from "node:path";

import { isDir, listDir, under } from "../fs.js";
import type { ConceptStatus } from "../contract.js";

/**
 * Recognize the `tools` concept: each `tools/<n>.yaml` is bound AS-IS as declarative facts (strategy
 * `recognize`). A sibling sidecar implementation (`.py`/`.sh`/`.js`/…) is bring-your-own-code — used
 * as-is by a guest, never clobbered, never required, and NEVER bound as a recognized fact path here
 * (only the YAML is a fact). Read-only. `undefined` when no `tools/` folder (or no YAML) is present.
 */
export async function recognizeTools(root: string): Promise<ConceptStatus | undefined> {
  const toolsDir = under(root, "tools");
  if (!(await isDir(toolsDir))) return undefined;
  const paths: string[] = [];
  for (const name of await listDir(toolsDir)) {
    const ext = extname(name);
    // Only the declarative YAML is a recognized fact; sidecars are BYO-code (not bound).
    if (ext === ".yaml" || ext === ".yml") paths.push(under(toolsDir, name));
  }
  if (paths.length === 0) return undefined;
  return { concept: "tools", paths, strategy: "recognize" };
}
