/**
 * @ever-zero/export-crewai — the required-artifacts manifest declarer (037 step 1, FR-002).
 *
 * Role: PURE over `TargetContext` (reads recognized-concept presence/shape, NEVER fact bytes), declare
 * WHICH CrewAI artifacts this agent needs:
 *   - one dominant `framework-prompt` (`agents.yaml`) — DETERMINISTIC 1:1 from the instructions fact
 *     (no model call);
 *   - the `agent-entry` Python scaffold (`crew.py`, identity/instructions/crew wiring) — also
 *     DETERMINISTIC 1:1 (the artifact LANGUAGE is Python; the adapter is TypeScript);
 *   - one `tool-module` per recognized non-1:1 tool — routed through 037's CONSTRAINED AI path.
 * All output paths are target-relative and land OUTSIDE the data repo; `declareManifest` (from
 * export-core) asserts that purity before returning (Principle 1). Sources are present-only — when the
 * instructions concept is not recognized the `sourceFacts` are empty (honest, FR-009). No model call is
 * needed for the 1:1 elements — only 037's deterministic templater runs; typed tool bodies use the AI
 * path.
 *
 * FR/CON: FR-002 (declares its manifest), FR-005 (deterministic 1:1 as Python text), FR-006 (non-1:1
 *   tools via the AI path), Principle 1 (output outside `.ever/`), Principle 3 (1:1 -> det; tool -> ai).
 */

import { artifactDescriptor, declareManifest, frameworkPrompt } from "@ever-zero/export-core";
import type { ArtifactManifest, FactRef, TargetContext } from "@ever-zero/core";
import { CREWAI_AGENT_ENTRY_PATH, toolAiDescriptors } from "./tools-ai.js";

/** The CrewAI crew/agent config file — the dominant deterministic artifact. */
export const CREWAI_PROMPT_PATH = "agents.yaml";

/** The recognized instructions fact (the 1:1 source for both the prompt and the crew scaffold). */
const INSTRUCTIONS_FACT: FactRef = { source: "instructions", key: "instructions" };

/**
 * Declare the CrewAI required-artifacts manifest for this agent (PURE; facts-only sources). The
 * dominant `framework-prompt` + the `agent-entry` Python scaffold are sourced 1:1 from the instructions
 * fact (only when recognized — honest, present-only) with `generatorHint: 'deterministic'`; each
 * recognized non-1:1 tool is a `tool-module` routed through 037's AI path. `toolKeys` (optional)
 * overrides the layout's tool enumeration (additive).
 */
export function declareCrewaiManifest(
  ctx: TargetContext,
  toolKeys?: readonly string[],
): ArtifactManifest {
  const instructionsPresent = ctx.layout.where("instructions", "instructions") !== undefined;
  const instructionsFacts: readonly FactRef[] = instructionsPresent ? [INSTRUCTIONS_FACT] : [];
  return declareManifest("crewai", [
    frameworkPrompt(CREWAI_PROMPT_PATH, instructionsFacts),
    // The crew scaffold is a 1:1 element -> DETERMINISTIC Python (not the export-core `agentEntry`
    // helper, which sets the `ai` hint — here the scaffold is byte-stable, no model call).
    artifactDescriptor(CREWAI_AGENT_ENTRY_PATH, "agent-entry", "deterministic", instructionsFacts),
    ...toolAiDescriptors(ctx, toolKeys),
  ]);
}
