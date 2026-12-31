/** 058 FR-029. Optional one-shot structured planning. Never pass the document to the model. */
import type { PageLayoutPlanner } from "@ever-zero/core";
import { guardModelWindow, requestPageLayout, type ResolvedGateway } from "./gateway.js";
import type { ModelWindow } from "./model-window.js";

/** Bind one explicit model. No implicit routing to another provider on failure. */
export function createPagePlanner(
  gateway: ResolvedGateway,
  options: { model: string; maxTokens: number; timeoutMs?: number; modelWindow?: ModelWindow },
): PageLayoutPlanner {
  const { model, maxTokens, timeoutMs = 30_000, modelWindow } = options;
  if (!model || !gateway.chain.includes(model) || !Number.isSafeInteger(maxTokens) || maxTokens < 1 ||
      maxTokens > 2_147_483_647 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3_600_000) {
    throw new TypeError("Invalid page model configuration");
  }
  return async ({ prompt, schema }, signal) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const abortSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      abortSignal.throwIfAborted();
      // Window refusal is scoped to this request. A later, smaller brief can still fit.
      const window = modelWindow?.(model);
      const route = modelWindow ? guardModelWindow(gateway, () => window) : gateway;
      const limit = Math.min(maxTokens, window?.outputTokens ?? maxTokens);
      return await requestPageLayout(route, model, { prompt, schema }, limit, abortSignal);
    } catch {
      throw new Error("Page model unavailable");
    }
  };
}
