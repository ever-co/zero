/** 059 FR-006. Opt-in conversation spans stay separate from the privileged audit. */
import { expect, it, vi } from "vitest";
import type { ConversationControls, ConversationReply } from "@ever-zero/core";
import { traceConversation, type Telemetry } from "../src/index.js";

const privateValue = "private-user-answer";
const reply: ConversationReply = {
  status: "completed", ended: false, text: privateValue, receipt: privateValue,
  interactions: [{ id: privateValue, turnId: privateValue, request: privateValue }],
};
const failure = new Error(privateValue);

function fixture(): ConversationControls {
  return {
    async send(_message, options) {
      await options?.onAccepted?.(reply.receipt);
      return reply;
    },
    async respond() { return { ...reply, status: "awaiting-input" }; },
    async cancel() { throw failure; },
  };
}

it("records only known fields from controls and reports session totals only on inspect", async () => {
  const end = vi.fn(), recordException = vi.fn();
  const events: unknown[] = [];
  const controls = fixture();
  const wrapped = traceConversation({
    ...controls,
    attachments: { mediaTypes: ["text/plain"], async send() { return reply; } },
    async progress() { return { cursor: privateValue, preview: privateValue, toolCalls: 9, status: "running" }; },
    async recover() { return undefined; },
    async inspect() {
      return { ended: false, turns: [], usage: {
        inputTokens: 50, outputTokens: 8, cacheReadTokens: -1, cacheWriteTokens: Infinity, costUsd: 0.02,
        extra: privateValue,
      } };
    },
    async clear() {}, async compact() {}, async prewarm() {},
  }, {
    startSpan(...args) {
      events.push(args);
      return { setAttribute(...args) { events.push(args); }, end, recordException };
    },
  });
  const accepted = vi.fn();
  expect(await wrapped.send(privateValue, { onAccepted: accepted, idempotencyKey: privateValue })).toBe(reply);
  expect(accepted).toHaveBeenCalledWith(privateValue);
  await wrapped.respond([{ interactionId: privateValue, text: privateValue }]);
  await expect(wrapped.cancel(privateValue)).rejects.toBe(failure);
  expect((await wrapped.progress!(privateValue, { after: privateValue }))?.preview).toBe(privateValue);
  expect(await wrapped.recover!(privateValue)).toBeUndefined();
  expect(await wrapped.attachments?.send(privateValue, [{
    filename: privateValue, mediaType: "text/plain", data: new TextEncoder().encode(privateValue),
  }])).toBe(reply);
  await wrapped.inspect!();
  await wrapped.clear!();
  await wrapped.compact!();
  await wrapped.prewarm!();
  expect(events).toEqual([
    ["conversation.send"], ["outcome", "completed"],
    ["conversation.respond"], ["outcome", "awaiting-input"],
    ["conversation.cancel"], ["outcome", "error"],
    ["conversation.progress"], ["outcome", "ok"],
    ["conversation.recover"], ["outcome", "missing"],
    ["conversation.sendFiles"], ["outcome", "completed"],
    ["conversation.inspect"], ["outcome", "ok"],
    ["snapshot.inputTokens", 50], ["snapshot.outputTokens", 8], ["snapshot.costUsd", 0.02],
    ["conversation.clear"], ["outcome", "ok"],
    ["conversation.compact"], ["outcome", "ok"],
    ["conversation.prewarm"], ["outcome", "ok"],
  ]);
  expect(end.mock.calls).toEqual(Array.from({ length: 10 }, () => []));
  expect(recordException).not.toHaveBeenCalled();
});

it("does not export an unrecognized provider status or add unsupported methods", async () => {
  const setAttribute = vi.fn();
  const provider = { ...fixture(), async send() { return { ...reply, status: privateValue } as unknown as ConversationReply; } };
  expect(traceConversation(provider)).toBe(provider);
  const wrapped = traceConversation(provider, { startSpan: () => ({ setAttribute, end: vi.fn(), recordException: vi.fn() }) });
  expect(Object.keys(wrapped).sort()).toEqual(["cancel", "respond", "send"]);
  expect((await wrapped.send("question")).status).toBe(privateValue);
  expect(setAttribute.mock.calls).toEqual([["outcome", "unknown"]]);
});

it("does not repeat work or change an exception when the exporter fails", async () => {
  const broken = () => { throw new Error("exporter"); };
  const brokenAsync = async () => broken();
  const exporters: Telemetry[] = [
    { startSpan: broken },
    { startSpan: () => ({ setAttribute: broken, recordException: broken, end: broken }) },
    { startSpan: () => ({ setAttribute: brokenAsync, recordException: brokenAsync, end: brokenAsync }) },
  ];
  for (const exporter of exporters) {
    const controls = fixture();
    const send = vi.spyOn(controls, "send");
    const wrapped = traceConversation(controls, exporter);
    expect(await wrapped.send("question")).toBe(reply);
    expect(send).toHaveBeenCalledOnce();
    await expect(wrapped.cancel("turn")).rejects.toBe(failure);
  }
});
