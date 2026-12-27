/**
 * @ever-zero/plugin-runtime-flue · gen/codegen-tool.ts — constrained AI codegen for tool BODIES.
 *
 * Role (044, FR-008/NFR-003): turn a declarative `tools/<n>.yaml` (or a `0`-learned tool) into a
 *   typed `tools/<n>.ts` through the SAME consumed `AgentProvider` (037's AI path) — grounded in the
 *   spec (no free invention; Principle 5), constrained to Flue's typed-tool shape, seed-pinned by
 *   `(target, dataVersion, seed)`, and born `Untrusted`. Depends ONLY on the `AgentProvider`
 *   interface (no model SDK, no pi-ai directly). `copy` may never upgrade to `ai` (copy.ts enforces).
 *
 * Implemented (T023). Deterministic for a given (spec, seed) under the offline substrate.
 */

import { FLUE_TARGET } from "../contracts.js";
import type { AgentProvider, ResolvedTool, Output, MaterializeGenOpts } from "@ever-zero/core";

/**
 * Build the grounded prompt for one tool. The prompt carries the tool name/description + the EXACT
 * grounded facts the spec depends on — never the whole repo, never free invention (Principle 5). The
 * structured form lets the offline substrate (and a real provider) read the intent + grounding.
 */
function toolPrompt(spec: ResolvedTool): { intent: string; grounding: readonly string[] } {
  return {
    intent:
      `Generate a typed Flue tool module for "${spec.name}": ${spec.description}. ` +
      "Implement the tool body constrained to the typed-module schema; ground strictly in the " +
      "provided facts; invent nothing.",
    grounding: spec.relevantFacts,
  };
}

/**
 * Generate a typed Flue tool module from a resolved tool spec via the AgentProvider AI path. Returns
 * the born-`Untrusted` `Output` whose plan is the typed module. Seed-pinned and constrained to the
 * Flue target's typed shape via `providerOptions.{ target: 'runtime:flue', outputSchema }` so the SAME
 * `AgentProvider.generate` the runtime uses on a render miss constrains to the typed module schema —
 * reuse, NOT a second model-calling subsystem (FR-007). Exactly one `generate` call per tool.
 */
export function generateFlueTool(
  agent: AgentProvider,
  spec: ResolvedTool,
  seed: number,
): Promise<Output> {
  const opts: MaterializeGenOpts = {
    seed,
    providerOptions: {
      target: FLUE_TARGET,
      outputSchema: spec.tsModuleSchema,
    },
  };
  return agent.generate(toolPrompt(spec), opts);
}
