/**
 * Read-side layout consumer (036 — agent-layout-recognition; T042/T043) — the runtime sources its
 * skills + instruction LOCATIONS from the always-on `ProjectLayout` instead of hard-coding `.ever/`
 * path strings, additively and behavior-neutrally.
 *
 * BOUNDARY (CON-002 — consumer side): spec 036's `ProjectLayout` supplies *locations* only. This
 * module re-implements NONE of the consuming features — it feeds recognized roots to:
 *   - the skills loader / progressive-disclosure surface (`skills.ts`), via {@link resolveSkillsRoots};
 *   - instruction assembly, via {@link resolveInstructionsPaths};
 *   - (the memory store/tool sources its root from the sibling helpers in `memory.ts`;
 *      sub-agent registry / workflow + hook surfaces are owned by their own features.)
 * It names no external runtime and generates no code — it returns recognized locations only.
 *
 * ADDITIVE + BEHAVIOR-NEUTRAL: every resolver falls back to the EXISTING `.ever/` default path when no
 * layout is supplied (agent-less / pre-036 boot) or a concept is unbound, so an existing
 * `.ever/`-convention repo resolves to BYTE-IDENTICAL roots and nothing changes. UNION-capable concepts
 * (skills) read EVERY recognized path (`.ever/`-first) via the assembler's merged binding; exclusive
 * concepts (instructions) take the single precedence winner. Type-only consumer of `ProjectLayout`
 * (no cycle; @ever-zero/core is IO-free) — never opens the filesystem here.
 *
 * Grounding: §16b.1 (skills), §8 (instructions); FR-004/FR-005 (per-concept recognition, dual/union),
 *   CON-001/CON-002 (additive; the seam re-implements none of its consumers).
 */

import type { Concept, ProjectLayout } from '@ever-zero/core';

/**
 * The `.ever/` default fact-path per consumed concept — the unchanged fallback when no layout is
 * supplied or a concept is unbound. These mirror @ever-zero/core's `ever`-convention paths so the runtime's
 * fallback is byte-identical to a default-shaped repo.
 */
const DOTEVER_DEFAULT_PATH: { readonly [K in Concept]?: string } = {
  skills: '.ever/skills/',
  instructions: '.ever/instructions.md',
};

/**
 * The recognized paths for a concept from the `ProjectLayout`, preferring the SINGLE authoritative
 * binding (precedence/union already applied by the assembler) so a UNION concept (skills) surfaces ALL
 * of its merged paths (`.ever/`-first) and an exclusive concept surfaces the winner. Falls back to the
 * concept's `.ever/` default when no layout / no binding / no paths. PURE — never opens the filesystem.
 */
function conceptPaths(layout: ProjectLayout | undefined, concept: Concept): string[] {
  const fallback = DOTEVER_DEFAULT_PATH[concept];
  const fallbackList = fallback !== undefined ? [fallback] : [];
  if (!layout) return fallbackList;
  const binding = layout.resolve(concept);
  const paths = binding?.paths ?? [];
  return paths.length > 0 ? [...paths] : fallbackList;
}

/**
 * Every recognized SKILLS root from the `ProjectLayout` (036), `.ever/`-first. Skills is a UNION
 * concept, so when both `.ever/skills/` and `skills/` are present the assembler's merged binding
 * carries BOTH paths and this returns BOTH — the skills loader reads every recognized root. With no
 * layout / no `skills` binding the single-element `['.ever/skills/']` is returned (byte-identical to
 * today). ADDITIVE + behavior-neutral.
 */
export function resolveSkillsRoots(layout?: ProjectLayout): string[] {
  return conceptPaths(layout, 'skills');
}

/**
 * The recognized INSTRUCTION source path(s) from the `ProjectLayout` (036). Instructions is an
 * EXCLUSIVE concept, so this returns the single precedence winner's path(s) (e.g. `.ever/instructions.md`
 * for a `.ever/`-convention repo, `SOUL.md` for the repo-root convention). With no layout / no
 * `instructions` binding the single-element `['.ever/instructions.md']` is returned (byte-identical to
 * today). ADDITIVE + behavior-neutral; instruction assembly ORDER is owned by @ever-zero/core's
 * `assemblyOrder` (this surfaces locations only).
 */
export function resolveInstructionsPaths(layout?: ProjectLayout): string[] {
  return conceptPaths(layout, 'instructions');
}
