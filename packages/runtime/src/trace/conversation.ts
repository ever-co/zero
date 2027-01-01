/**
 * 059 FR-006. Explicit projections only. A span never receives the request,
 * provider payload, receipt, caller, pending interaction or original error.
 */
import type { ConversationControls, ConversationReply, ConversationSnapshot } from "@ever-zero/core";
import type { Span, Telemetry } from "./telemetry.js";

function emit(fn: () => void) {
  try {
    // A JS exporter may return a rejected promise despite the synchronous API.
    void Promise.resolve(fn()).catch(() => {});
  } catch { /* Exporting diagnostics cannot settle a conversation. */ }
}

function delivery(span: Span, result?: ConversationReply) {
  if (!result) return span.setAttribute("outcome", "missing");
  const status = result.status;
  return span.setAttribute("outcome",
    status === "completed" || status === "cancelled" || status === "failed" || status === "awaiting-input"
      ? status : "unknown");
}

function snapshot(span: Span, result: ConversationSnapshot) {
  emit(() => span.setAttribute("outcome", "ok"));
  const usage = result.usage;
  if (!usage) return;
  for (const key of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "costUsd"] as const) {
    const n = usage[key];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER &&
        (key === "costUsd" || Number.isInteger(n))) {
      emit(() => span.setAttribute("snapshot." + key, n));
    }
  }
}

/** Decorate shared controls only. Retain the original session for lifecycle operations. */
export function traceConversation(controls: ConversationControls, telemetry?: Telemetry): ConversationControls {
  if (!telemetry) return controls;
  const sink = telemetry;
  async function run<T>(
    name: string, operation: () => Promise<T>,
    record: (span: Span, result: T) => void = span => span.setAttribute("outcome", "ok"),
  ): Promise<T> {
    let span: Span;
    try {
      span = sink.startSpan("conversation." + name);
    } catch {
      return operation();
    }
    try {
      const result = await operation();
      emit(() => record(span, result));
      return result;
    } catch (error) {
      emit(() => span.setAttribute("outcome", "error"));
      throw error;
    } finally {
      emit(() => span.end());
    }
  }

  const files = controls.attachments;
  return {
    ...(controls.behavior && { behavior: controls.behavior }),
    ...(controls.withdraw && { withdraw: id => run("withdraw", () => controls.withdraw!(id)) }),
    send: (...args) => run("send", () => controls.send(...args), delivery),
    respond: (...args) => run("respond", () => controls.respond(...args), delivery),
    cancel: id => run("cancel", () => controls.cancel(id)),
    ...(files && { attachments: {
      mediaTypes: files.mediaTypes,
      send: (message, data, options) => run("sendFiles", () => files.send(message, data, options), delivery),
    } }),
    ...(controls.inspect && { inspect: (...args) => run("inspect", () => controls.inspect!(...args), snapshot) }),
    ...(controls.progress && { progress: (...args) => run("progress", () => controls.progress!(...args)) }),
    ...(controls.recover && { recover: (id, signal) => run("recover", () => controls.recover!(id, signal), delivery) }),
    ...(controls.clear && { clear: () => run("clear", () => controls.clear!()) }),
    ...(controls.compact && { compact: () => run("compact", () => controls.compact!()) }),
    ...(controls.prewarm && { prewarm: () => run("prewarm", () => controls.prewarm!()) }),
  };
}
