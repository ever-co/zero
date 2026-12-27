/**
 * @ever-zero/export-claude-code — the required-artifacts manifest declarer (037 step 1, FR-002).
 *
 * Role: PURE over `TargetContext` (reads recognized-concept presence/shape, NEVER fact bytes), declare
 * WHICH Claude Code artifacts this agent needs: one dominant `framework-prompt` (the agent prompt /
 * CLAUDE.md, DETERMINISTIC 1:1 from the instructions fact), the assembled `instructions` file
 * (AGENTS.md, also DETERMINISTIC 1:1), and one `skill-copy` per portable Agent-Skill (verbatim
 * `copy`). All output paths are target-relative and land OUTSIDE the data repo; `declareManifest`
 * (from export-core) asserts that purity before returning (Principle 1). No model call is needed for
 * the 1:1 elements — only 037's deterministic templater + `copySkill` run.
 *
 * FR/CON: FR-002 (declares its manifest), FR-008 (deterministic 1:1 templates), Principle 1 (output
 *   outside `.ever/`), Principle 3 (1:1 -> deterministic, skills -> copy).
 */

import { declareManifest, frameworkPrompt, instructionsArtifact } from "@ever-zero/export-core";
import type { ArtifactManifest, FactRef, TargetContext } from "@ever-zero/core";
import { skillCopyDescriptors } from "./skills.js";

/** The Claude Code agent prompt file (CLAUDE.md) — the dominant deterministic artifact. */
export const CLAUDE_PROMPT_PATH = "CLAUDE.md";
/** The assembled identity/instructions artifact path (target-relative, outside the data repo). */
export const CLAUDE_INSTRUCTIONS_PATH = "AGENTS.md";

/** The recognized instructions fact (the 1:1 source for both the prompt and the instructions file). */
const INSTRUCTIONS_FACT: FactRef = { source: "instructions", key: "instructions" };

/**
 * Declare the Claude Code required-artifacts manifest for this agent (PURE; facts-only sources). The
 * dominant `framework-prompt` (CLAUDE.md) + the assembled `instructions` file are sourced 1:1 from the
 * instructions fact (only when recognized — honest, present-only); every portable skill is a verbatim
 * `skill-copy`. `skillKeys` (optional) overrides the layout's skill enumeration (additive).
 */
export function declareClaudeCodeManifest(
  ctx: TargetContext,
  skillKeys?: readonly string[],
): ArtifactManifest {
  const instructionsPresent = ctx.layout.where("instructions", "instructions") !== undefined;
  const instructionsFacts: readonly FactRef[] = instructionsPresent ? [INSTRUCTIONS_FACT] : [];
  return declareManifest("claude-code", [
    frameworkPrompt(CLAUDE_PROMPT_PATH, instructionsFacts),
    instructionsArtifact(CLAUDE_INSTRUCTIONS_PATH, instructionsFacts),
    ...skillCopyDescriptors(ctx, skillKeys),
  ]);
}
