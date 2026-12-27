/**
 * @ever-zero/plugin-opengap — the per-concept OpenGap->Ever Zero mapping table (045, FR-002, FR-004).
 *
 * The constant table the in-plugin `OpenGapConvention` carries: one row per recognized concept,
 * naming the standard's documented path(s) (recognized AS-IS), the strategy used once bound, and the
 * merge behavior vs a sibling `.ever/` tree (036 semantics). Adds the plugin-local `compliance`
 * concept beyond the 036 concept set. NO row uses a "convert"/"move" strategy — recognition is
 * read-only. The canonical instruction order is documented here so it is a single source of truth.
 */

import type { ConceptMapping } from "./contract.js";

/**
 * The standard's instruction filenames (FR-005). NO-FORK (U3): this is NOT the source of truth for
 * the assembly ORDER — that is the canonical 036 `assemblyOrder` exported from `@ever-zero/core`
 * (`onramp/layout/conventions.ts` `ASSEMBLY_ORDER`): SOUL → RULES → DUTIES → PROMPT → AGENTS (the
 * sectioned `AGENTS.md` appended LAST). `concepts/instructions.ts` DELEGATES ordering to that pure
 * helper so the two can never drift; this list only enumerates the recognized filenames as data and
 * is kept in the same canonical sequence for readability.
 */
export const INSTRUCTION_ORDER: readonly string[] = [
  "SOUL.md",
  "RULES.md",
  "DUTIES.md",
  "PROMPT.md",
  "AGENTS.md",
];

/** The recognized memory substructure filenames (no schema change; recognized as data). */
export const MEMORY_FILES: readonly string[] = [
  "MEMORY.md",
  "context.md",
  "key-decisions.md",
  "memory.yaml",
];

/** Bring-your-own-code sidecar extensions (used as-is by a guest; never recognized as a fact). */
export const SIDECAR_EXTENSIONS: readonly string[] = [".py", ".sh", ".js", ".ts", ".mjs", ".cjs"];

/** The per-concept mapping table (a constant; the convention's `concepts`). */
export const CONCEPT_MAP: readonly ConceptMapping[] = [
  {
    concept: "instructions",
    openGapPaths: [...INSTRUCTION_ORDER],
    strategy: "assemble",
    merge: "dual",
  },
  { concept: "skills", openGapPaths: ["skills/<n>/SKILL.md"], strategy: "copy", merge: "union" },
  { concept: "memory", openGapPaths: ["memory/"], strategy: "recognize", merge: "dual" },
  {
    concept: "knowledge",
    openGapPaths: ["knowledge/", "knowledge/index.yaml"],
    strategy: "recognize",
    merge: "union",
  },
  { concept: "tools", openGapPaths: ["tools/<n>.yaml"], strategy: "recognize", merge: "union" },
  {
    concept: "agents",
    openGapPaths: ["agents/<n>/", "agents/<n>.md"],
    strategy: "recognize",
    merge: "union",
  },
  {
    concept: "hooks",
    openGapPaths: ["hooks/*.{yaml,md}", "hooks/*"],
    strategy: "bridge",
    merge: "union",
  },
  {
    concept: "workflows",
    openGapPaths: ["workflows/*.{yaml,md}"],
    strategy: "recognize",
    merge: "union",
  },
  { concept: "compliance", openGapPaths: ["agent.yaml#compliance"], strategy: "map", merge: "exclusive" },
];
