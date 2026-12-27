/**
 * @ever-zero/export-claude-code — portable Agent-Skills (SKILL.md) descriptors for the manifest.
 *
 * Role: Claude Code is the `skills`-shaped target — its dominant non-prompt artifact is a set of
 * VERBATIM Agent-Skills `SKILL.md` modules. Each is declared with `generatorHint: 'copy'` so 037's
 * `copySkill` ships it byte-for-byte (NEVER AI-touched, hard zero-translation). This module enumerates
 * the resolved layout's recognized skills (presence/shape only — never fact bytes, Principle 1) and
 * emits one `skill-copy` descriptor per present skill, each sourced from the `skill:<id>` FACT.
 *
 * ENUMERATION over the minimal 037 `ResolvedLayoutView` seam (which only fixes `where(source,key)`):
 * when the richer 036 `ProjectLayout` view is present it exposes an OPTIONAL `keys(source)`
 * enumerator (duck-typed) which we use to list skill ids; we then CONFIRM each is recognized via
 * `where('skill', id)` so a dropped/absent skill is never faked (honesty, FR-009). An explicit
 * `skillKeys` roster (e.g. threaded by the host) overrides discovery — additive, breaks nothing.
 *
 * FR/CON: FR-002 (declare WHAT is needed), FR-003 (verbatim skills), Principle 1 (a copied skill is a
 *   build artifact, never a fact), Principle 3 (`copy` for a verbatim 1:1 map; never AI-touched).
 */

import { skillCopy } from "@ever-zero/export-core";
import type { ArtifactDescriptor, FactSource, TargetContext } from "@ever-zero/core";

/** A duck-typed richer layout view that can enumerate the ids recognized for a fact source (036). */
interface EnumerableLayoutView {
  keys(source: FactSource): readonly string[];
}

function canEnumerate(layout: unknown): layout is EnumerableLayoutView {
  return typeof (layout as { keys?: unknown }).keys === "function";
}

/** Target-relative output path for a copied skill (outside the data repo): `skills/<id>/SKILL.md`. */
export function claudeSkillPath(skillId: string): string {
  return `skills/${skillId}/SKILL.md`;
}

/**
 * Build the `skill-copy` descriptors for the agent's portable skills (verbatim copy, never AI). The
 * skill ids come from the explicit `skillKeys` roster if given, else from the layout's optional
 * `keys('skill')` enumerator; each id is CONFIRMED recognized via `where('skill', id)` (present-only).
 */
export function skillCopyDescriptors(
  ctx: TargetContext,
  skillKeys?: readonly string[],
): readonly ArtifactDescriptor[] {
  const candidates =
    skillKeys ?? (canEnumerate(ctx.layout) ? ctx.layout.keys("skill") : []);
  const present = candidates.filter((id) => ctx.layout.where("skill", id) !== undefined);
  return present.map((id) =>
    skillCopy(claudeSkillPath(id), [{ source: "skill", key: id }]),
  );
}

export { skillCopy };
