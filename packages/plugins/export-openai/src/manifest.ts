/**
 * @ever-zero/export-openai — the required-artifacts manifest declarer (037 step 1, FR-002).
 *
 * Role: PURE over `TargetContext` (reads recognized-concept presence/shape, NEVER fact bytes), declare
 * WHICH OpenAI Agents-SDK artifacts this agent needs:
 *   - one dominant `framework-prompt` (`instructions.md`) — DETERMINISTIC 1:1 from the instructions
 *     fact (no model call);
 *   - the `agent-entry` Python scaffold (`agent.py`, identity/instructions/model wiring) — also
 *     DETERMINISTIC 1:1 (the artifact LANGUAGE is Python; the adapter is TypeScript);
 *   - one `tool-module` per recognized non-1:1 tool — routed through 037's CONSTRAINED AI path.
 * All output paths are target-relative and land OUTSIDE the data repo; `declareManifest` (from
 * export-core) asserts that purity before returning (Principle 1). No model call is needed for the 1:1
 * elements — only 037's deterministic templater runs; the typed tool bodies use the AI path.
 *
 * FR/CON: FR-002 (declares its manifest), FR-005 (deterministic 1:1 as Python text), FR-006 (non-1:1
 *   tools via the AI path), Principle 1 (output outside `.ever/`), Principle 3 (1:1 -> det; tool -> ai).
 */

import { artifactDescriptor, declareManifest, frameworkPrompt } from "@ever-zero/export-core";
import type { ArtifactManifest, FactRef, TargetContext } from "@ever-zero/core";
import { OPENAI_AGENT_ENTRY_PATH, toolAiDescriptors } from "./tools-ai.js";

/** The OpenAI Agents-SDK agent instructions/prompt file — the dominant deterministic artifact. */
export const OPENAI_PROMPT_PATH = "instructions.md";

/** The recognized instructions fact (the 1:1 source for both the prompt and the agent scaffold). */
const INSTRUCTIONS_FACT: FactRef = { source: "instructions", key: "instructions" };

/**
 * Declare the OpenAI Agents-SDK required-artifacts manifest for this agent (PURE; facts-only sources).
 * The dominant `framework-prompt` + the `agent-entry` Python scaffold are sourced 1:1 from the
 * instructions fact (only when recognized — honest, present-only) with `generatorHint: 'deterministic'`;
 * each recognized non-1:1 tool is a `tool-module` routed through 037's AI path. `toolKeys` (optional)
 * overrides the layout's tool enumeration (additive).
 */
export function declareOpenaiManifest(
  ctx: TargetContext,
  toolKeys?: readonly string[],
): ArtifactManifest {
  const instructionsPresent = ctx.layout.where("instructions", "instructions") !== undefined;
  const instructionsFacts: readonly FactRef[] = instructionsPresent ? [INSTRUCTIONS_FACT] : [];
  return declareManifest("openai", [
    frameworkPrompt(OPENAI_PROMPT_PATH, instructionsFacts),
    // The agent scaffold is a 1:1 element -> DETERMINISTIC Python (not the export-core `agentEntry`
    // helper, which sets the `ai` hint — here the scaffold is byte-stable, no model call).
    artifactDescriptor(OPENAI_AGENT_ENTRY_PATH, "agent-entry", "deterministic", instructionsFacts),
    ...toolAiDescriptors(ctx, toolKeys),
  ]);
}
