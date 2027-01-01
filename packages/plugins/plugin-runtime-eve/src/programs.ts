/** 063 FR-026–030. Service project settings. No engine on the application host. */
import type { WorkflowToolOptions } from "eve/tools/workflow";
import { compileProgram, completedValue, type CatalogProgram, type ChildProgram } from "@ever-zero/runtime/programs";

export type { CatalogProgram, ChildProgram } from "@ever-zero/runtime/programs";

/** Pass the result to workflow() in an authored service tool module.
 * Catalog mode requires an independently supplied, complete and fixed inventory.
 * Exclusions constrain the program only. Each tool must still authorize each call.
 */
export function serviceProgramOptions(review: ChildProgram): WorkflowToolOptions;
export function serviceProgramOptions(review: CatalogProgram, inventory: readonly string[]): WorkflowToolOptions;
export function serviceProgramOptions(
  review: ChildProgram | CatalogProgram, inventory?: readonly string[],
): WorkflowToolOptions {
  const { mode, childLimit: maxSubagents, directOnly } = compileProgram(review, inventory);
  if (mode === "catalog") {
    return Object.freeze({ mode: "execute", tools: true, maxSubagents, exclude: directOnly });
  }
  return Object.freeze({ mode: mode === "foreground" ? "execute" : "task", tools: false, maxSubagents });
}

/** For an already correlated catalog call. The payload still needs a domain schema. */
export function completedProgramValue(output: unknown, expectedCalls: number): unknown {
  if (!output || typeof output !== "object" || Array.isArray(output) ||
      !("type" in output) || output.type !== "json" || !Object.hasOwn(output, "value") || !("value" in output)) {
    throw new TypeError("Incomplete program result");
  }
  return completedValue(output.value, expectedCalls);
}
