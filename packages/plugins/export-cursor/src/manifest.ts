/**
 * @ever-zero/export-cursor — the required-artifacts manifest declarer (037 step 1, FR-002).
 *
 * Role: PURE over `TargetContext` (reads recognized-concept presence/shape, NEVER fact bytes), declare
 * WHICH Cursor artifacts this agent needs: one dominant `framework-prompt` (`.cursor/rules/agent.mdc`) and
 * the assembled `instructions` file (`AGENTS.md`), BOTH DETERMINISTIC 1:1 from the instructions fact
 * (no model call). All output paths are target-relative and land OUTSIDE the data repo; `declareManifest`
 * (from export-core) asserts that purity before returning (Principle 1). Sources are present-only — when
 * the instructions concept is not recognized the `sourceFacts` are empty (honest, FR-009).
 *
 * FR/CON: FR-002 (declares its manifest), FR-008 (deterministic 1:1 templates), Principle 1 (output
 *   outside `.ever/`), Principle 3 (1:1 -> deterministic).
 */

import { declareManifest, frameworkPrompt, instructionsArtifact } from "@ever-zero/export-core";
import type { ArtifactManifest, FactRef, TargetContext } from "@ever-zero/core";

/** The Cursor framework-native prompt/config file — the dominant deterministic artifact. */
export const CURSOR_PROMPT_PATH = ".cursor/rules/agent.mdc";
/** The assembled identity/instructions artifact path (target-relative, outside the data repo). */
export const CURSOR_INSTRUCTIONS_PATH = "AGENTS.md";

/** The recognized instructions fact (the 1:1 source for both the prompt and the instructions file). */
const INSTRUCTIONS_FACT: FactRef = { source: "instructions", key: "instructions" };

/**
 * Declare the Cursor required-artifacts manifest for this agent (PURE; facts-only sources). The
 * dominant `framework-prompt` + the assembled `instructions` file are sourced 1:1 from the instructions
 * fact (only when recognized — honest, present-only) with `generatorHint: 'deterministic'`.
 */
export function declareCursorManifest(ctx: TargetContext): ArtifactManifest {
  const instructionsPresent = ctx.layout.where("instructions", "instructions") !== undefined;
  const instructionsFacts: readonly FactRef[] = instructionsPresent ? [INSTRUCTIONS_FACT] : [];
  return declareManifest("cursor", [
    frameworkPrompt(CURSOR_PROMPT_PATH, instructionsFacts),
    instructionsArtifact(CURSOR_INSTRUCTIONS_PATH, instructionsFacts),
  ]);
}
