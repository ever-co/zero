import { z } from "zod";
import type { AgentTurn } from "./request.js";
import type { PolicyGateHook } from "./tokens.js";
import { buildToolSet, prepareSelectionStep, stopAfter, type LoopEvent } from "./tool-loop.js";

type ToolSet = ReturnType<typeof buildToolSet>;

const DIRECT = "answer-directly";

/** An opt-in local engine may support a tool grammar and a final schema only in separate requests. */
export function separateSelection(
  turn: AgentTurn,
  tools: ToolSet,
  onEvent: (event: LoopEvent) => void,
  gate: PolicyGateHook,
) {
  const budget = turn.stopWhen;
  if (turn.planStep || turn.prepareStep || (budget && (budget.kind !== "stepCount" || !(budget.n >= 2)))) return;
  const entries = Object.entries(tools);
  if (!entries.length || DIRECT in tools || entries.some(([, tool]) => !tool.execute)) return;

  // A question needs a way to select no project action. Use the same policy and data framing as a tool.
  const direct = buildToolSet([{
    name: DIRECT,
    input: z.object({}).strict().describe("Answer directly when no project action is needed. Reads and changes nothing."),
    invoke: async () => ({ result: "No project action. Answer the user directly." }),
  }], onEvent, gate);

  // The SDK may look up a tool by name even if the request did not offer it. Close execution
  // after the selection batch, including during any validation repair on this same turn.
  let selected = false;
  const gated: ToolSet = {};
  for (const [name, tool] of [...entries, ...Object.entries(direct)]) {
    const execute = tool.execute!;
    gated[name] = {
      ...tool,
      execute: (input, options) => {
        if (selected) throw new Error("Local tool selection has already finished");
        return execute(input, options);
      },
    };
  }
  return {
    tools: gated,
    prepareStep: prepareSelectionStep(() => selected),
    stopWhen: stopAfter(2),
    onStepEnd(step: { toolCalls: readonly unknown[] }) {
      if (selected) return;
      selected = true;
      if (!step.toolCalls.length) throw new Error("Local model did not select a tool or a direct answer");
    },
  };
}
