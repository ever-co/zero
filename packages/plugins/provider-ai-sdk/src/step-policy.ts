/** 063 FR-006–009. Project a host decision onto one SDK call. */
import { isModelRef, modelRefToString, type ModelRef, type ModelStepPlan } from "@ever-zero/core";
import type { ResolvedGateway } from "./gateway.js";

export type CacheOptions = (preference: "prefer" | "avoid") =>
  Record<string, Record<string, boolean | string | number>>;

export function modelId(model: ModelRef) {
  if (!isModelRef(model)) throw new Error("Invalid model selection");
  const id = modelRefToString(model);
  if (id.length > 512 || /[\s\u0000-\u001f\u007f]/u.test(id)) throw new Error("Invalid model selection");
  return id;
}

/** Never silently route a private pinned turn to a different configured model. */
export function bindModel(gateway: ResolvedGateway, model?: ModelRef): ResolvedGateway {
  return model === undefined ? gateway : { chain: [modelId(model)], model: id => gateway.model(id) };
}

export function validateStepPlan(plan: ModelStepPlan, maximum: number | undefined) {
  const { maxTokens, reasoning, keepToolSteps: keep, cache } = plan;
  if ((maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 1 ||
      (maximum !== undefined && maxTokens > maximum))) ||
      (reasoning !== undefined && !["none", "minimal", "low", "medium", "high"].includes(reasoning)) ||
      (cache !== undefined && cache !== "prefer" && cache !== "avoid") ||
      (keep !== undefined && (!Number.isSafeInteger(keep) || keep < 0 || keep > 64))) {
    throw new Error("Invalid model step");
  }
}

/** Keep an assistant message with all its parallel tool results. The only user message is
 * the adapter's initial prompt. Unknown shapes require a new adapter, never a lossy edit. */
export function toolGroups<T extends { role: string }>(messages: T[]) {
  const result: T[][] = [];
  for (const message of messages.slice(1)) {
    if (message.role === "assistant") result.push([message]);
    else if (message.role === "tool" && result.length) result.at(-1)!.push(message);
    else throw new Error("Unsupported conversation layout");
  }
  return result;
}
