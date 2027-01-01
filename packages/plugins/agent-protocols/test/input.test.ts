/** 068 FR-007. Check both application gates, the retained turn and the editor envelope. */
import { expect, it, vi } from "vitest";
import type { ConversationReply, InteractionPrompt } from "@ever-zero/core";
import type { EditorSession } from "../src/acp.js";
import { collectInput } from "../src/editor-input.js";

function fixture() {
  const item: InteractionPrompt = {
    id: "local", kind: "question", prompt: "Which shelf?", allowFreeform: false,
    options: [{ id: "internal", label: "West" }],
  };
  const turn = {
    turnId: "turn", receipts: ["receipt"], status: "awaiting-input" as const, pending: [item.id],
    files: [], prompts: [item],
  };
  const reply: ConversationReply = {
    status: "awaiting-input", ended: false, receipt: "receipt",
    interactions: [{ id: item.id, turnId: turn.turnId, request: { secret: true } }],
  };
  const authorized = vi.fn(async () => true);
  const gate = vi.fn<NonNullable<EditorSession["authorizeInput"]>>(() => true);
  const session: EditorSession = {
    authorized, authorizeInput: gate, interrupt: vi.fn(), close: vi.fn(),
    conversation: { send: vi.fn(), respond: vi.fn(), inspect: async () => ({ ended: false, turns: [turn] }) },
  };
  const result = { action: "accept", content: { answer: "0" } };
  const request = vi.fn(async () => result);
  const controller = new AbortController();
  const run = () => collectInput(session, "session", reply, true, request, controller.signal);
  return { item, turn, gate, request, run, authorized, result, controller };
}

it("returns a private option only for the same retained question and permission", async () => {
  const { request, gate, run } = fixture();
  expect(await run()).toEqual({ interactionId: "local", optionId: "internal" });
  expect(gate.mock.calls.map(([input]) => input.phase)).toEqual(["display", "submit"]);
  expect(request).toHaveBeenCalledOnce();
  expect(JSON.stringify(request.mock.calls)).not.toMatch(/internal|secret|receipt|local/);
});

it.each([
  { prompt: "go to HTTPS://example.org" },
  { prompt: "📚".repeat(1025) },
  { kind: "sign-in" }, { kind: "budget" }, { kind: "approval" }, { allowFreeform: true },
  { options: [{ id: "a", label: "West" }, { id: "b", label: "West" }] },
])("rejects ambiguous or private controls (%#)", async fields => {
  const { item, run, request } = fixture();
  Object.assign(item, fields);
  expect(await run()).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it("checks for replacement after the display gate before sending anything", async () => {
  const { gate, run, request, turn } = fixture();
  gate.mockImplementationOnce(() => { turn.receipts = ["replacement"]; return true; });
  expect(await run()).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it("does not apply an accepted selection to new option ids", async () => {
  const { run, request, turn, item, result } = fixture();
  request.mockImplementationOnce(async () => {
    turn.prompts = [{ ...item, options: [{ id: "changed", label: "West" }] }];
    return result;
  });
  expect(await run()).toBeUndefined();
});

it("rejects revoked owner access after a valid answer", async () => {
  const { run, request, authorized, result } = fixture();
  request.mockImplementationOnce(async () => { authorized.mockResolvedValue(false); return result; });
  expect(await run()).toBeUndefined();
});

it("releases a stalled policy on interruption and cannot send a late prompt", async () => {
  const { gate, request, run, controller } = fixture();
  let resume!: (allowed: boolean) => void;
  const entered = new Promise<void>(resolve => {
    gate.mockImplementationOnce(() => new Promise<boolean>(accept => { resume = accept; resolve(); }));
  });
  const result = run();
  await entered;
  controller.abort();
  expect(await result).toBeUndefined();
  resume(true);
  await Promise.resolve();
  expect(request).not.toHaveBeenCalled();
});
