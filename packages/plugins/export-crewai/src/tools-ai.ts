/**
 * @ever-zero/export-crewai — typed tool code modules (the AI-path descriptors) + the constrained shape.
 *
 * Role: CrewAI is a `code` target — its non-1:1 elements (a tool with NO 1:1 framework map, e.g.
 * `tools/search.yaml`) are genuine code and route through 037's CONSTRAINED AI path — the same
 * `AgentProvider` the web render uses. This module enumerates the resolved layout's recognized tools
 * (presence/shape only — never fact bytes, Principle 1) and emits one `tool-module` descriptor per
 * recognized tool with `generatorHint: 'ai'` so 037's `decideStrategy` sends each to the SAME render
 * engine (no second codegen engine). The adapter supplies ONLY the CONSTRAINED SHAPE/PROMPT here (the
 * typed CrewAI `@tool` Python form keyed off the recognized tool FACT); 037 produces the bytes (born
 * `Untrusted`). The artifact LANGUAGE is Python — the adapter stays TypeScript.
 *
 * ENUMERATION over the minimal 037 `ResolvedLayoutView` seam (which only fixes `where(source,key)`):
 * when the richer 036 `ProjectLayout` view is present it exposes an OPTIONAL `keys(source)` enumerator
 * (duck-typed) which we use to list tool ids; each id is CONFIRMED recognized via `where('tool', id)`
 * so a dropped/absent tool is never faked (honesty, FR-009). An explicit `toolKeys` roster overrides
 * discovery — additive, breaks nothing.
 *
 * FR/CON: FR-002 (declare WHAT is needed), FR-006 (non-1:1 tools via the AI path), 037 FR-007 (the AI
 *   path is the SAME render engine), Principle 3 (non-1:1 -> ai), Principle 1 (output outside .ever/).
 */

import { agentEntry, toolModule } from "@ever-zero/export-core";
import type { ArtifactDescriptor, FactSource, TargetContext } from "@ever-zero/core";

/** The CrewAI crew/agent entry module path (target-relative, outside the data repo). */
export const CREWAI_AGENT_ENTRY_PATH = "crew.py";

/** A duck-typed richer layout view that can enumerate the ids recognized for a fact source (036). */
interface EnumerableLayoutView {
  keys(source: FactSource): readonly string[];
}

function canEnumerate(layout: unknown): layout is EnumerableLayoutView {
  return typeof (layout as { keys?: unknown }).keys === "function";
}

/** Target-relative output path for a generated typed tool (outside the data repo): `tools/<id>.py`. */
export function crewaiToolPath(toolId: string): string {
  return `tools/${toolId}.py`;
}

/**
 * Build the `tool-module` descriptors for the agent's non-1:1 tools (the constrained AI path). The
 * tool ids come from the explicit `toolKeys` roster if given, else from the layout's optional
 * `keys('tool')` enumerator; each id is CONFIRMED recognized via `where('tool', id)` (present-only).
 * Each descriptor carries `generatorHint: 'ai'` — 037's AgentProvider renders the typed Python body
 * from the recognized tool FACT (the adapter ships no generation engine of its own).
 */
export function toolAiDescriptors(
  ctx: TargetContext,
  toolKeys?: readonly string[],
): readonly ArtifactDescriptor[] {
  const candidates =
    toolKeys ?? (canEnumerate(ctx.layout) ? ctx.layout.keys("tool") : []);
  const present = candidates.filter((id) => ctx.layout.where("tool", id) !== undefined);
  return present.map((id) => toolModule(crewaiToolPath(id), [{ source: "tool", key: id }]));
}

export { agentEntry, toolModule };
