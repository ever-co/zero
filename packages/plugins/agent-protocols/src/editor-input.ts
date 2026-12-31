/** 068 FR-007. One host-reviewed question or one-time decision, no ambient authority. */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { describeInteraction, type ConversationReply, type InteractionPrompt } from "@ever-zero/core";
import { validText } from "./editor-host.js";
import type { EditorSession } from "./acp.js";

export interface EditorInput {
  readonly sessionId: string;
  readonly interactionId: string;
  readonly phase: "display" | "submit";
  readonly kind: "question" | "approval";
  readonly prompt: string;
  readonly choices: readonly string[];
}
export type InputGate = (input: EditorInput) => boolean | Promise<boolean>;
type Request = (method: "session/request_permission" | "elicitation/create", params: object,
  signal: AbortSignal) => Promise<unknown>;

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function presentable(text: string, limit: number) {
  return validText(text, limit) && !/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]|https?:\/\//i.test(text);
}

async function current(session: EditorSession, reply: ConversationReply, signal: AbortSignal) {
  if (reply.interactions.length !== 1 || reply.ended || signal.aborted) return;
  const item = reply.interactions[0]!;
  const snapshot = await session.conversation.inspect?.(signal);
  const matches = snapshot?.turns.filter(turn => turn.receipts.includes(reply.receipt));
  if (snapshot?.ended || matches?.length !== 1) return;
  const [turn] = matches;
  if (!turn || turn.turnId !== item.turnId || turn.status !== "awaiting-input" ||
      turn.pending.length !== 1 || turn.pending[0] !== item.id || turn.prompts?.length !== 1 ||
      turn.prompts[0]?.id !== item.id) return;
  return describeInteraction(item.id, turn.prompts[0]);
}

async function ask(id: string, item: InteractionPrompt, request: Request, signal: AbortSignal) {
  if (item.kind === "approval") {
    const result = await request("session/request_permission", {
      sessionId: id, toolCall: { toolCallId: randomUUID(), title: item.prompt, kind: "other", status: "pending" },
      options: [
        { optionId: "once", kind: "allow_once", name: "Allow once" },
        { optionId: "stop", kind: "reject_once", name: "Deny" },
      ],
    }, signal);
    const outcome = record(record(result)?.outcome);
    if (outcome?.outcome === "selected" && outcome.optionId === "once") return { optionId: "approve" };
    return;
  }
  const choices = item.options.map(({ label }, i) => ({ const: String(i), title: label }));
  const result = record(await request("elicitation/create", {
    sessionId: id, mode: "form", message: item.prompt,
    requestedSchema: { type: "object", required: ["answer"], properties: {
      answer: { type: "string", ...(item.allowFreeform ? { minLength: 1, maxLength: 4096 } : { oneOf: choices }) },
    } },
  }, signal));
  const content = record(result?.content);
  if (result?.action !== "accept" || !content || Object.keys(content).length !== 1 ||
      !Object.hasOwn(content, "answer") || !validText(content.answer, 4096)) return;
  if (item.allowFreeform) return { text: content.answer };
  const index = choices.findIndex(o => o.const === content.answer);
  if (index >= 0) return { optionId: item.options[index]!.id };
}

export async function collectInput(session: EditorSession, id: string, reply: ConversationReply, form: boolean,
  request: Request, cancelled: AbortSignal) {
  if (cancelled.aborted || !session.authorizeInput || !session.conversation.respond) return;
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(60_000)]);
  let stop!: () => void;
  const stopped = new Promise<undefined>(resolve => { stop = () => resolve(undefined); });
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([stopped, exchange(session, id, reply, form, request, signal)]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

async function exchange(session: EditorSession, id: string, reply: ConversationReply, form: boolean,
  request: Request, signal: AbortSignal) {
  const authorize = session.authorizeInput!.bind(session);
  const item = await current(session, reply, signal);
  if (!item || (item.kind !== "question" && item.kind !== "approval") || !presentable(item.prompt, 4096)) return;
  const { kind, options } = item;
  if (options.length > 16 || options.some(o => !presentable(o.label, 512)) ||
      new Set(options.map(o => o.label)).size !== options.length) return;
  if (kind === "question" && (!form || item.allowFreeform === (options.length > 0))) return;
  if (kind === "approval" && (options.length !== 2 ||
      !["approve", "deny"].every(key => options.some(o => o.id === key)))) return;
  const allowed = async (phase: EditorInput["phase"]) => !signal.aborted && await authorize({
    phase, sessionId: id, interactionId: item.id, kind, prompt: item.prompt, choices: options.map(o => o.label),
  }) === true && !signal.aborted && await session.authorized() === true && !signal.aborted;
  if (!await allowed("display") || !isDeepStrictEqual(item, await current(session, reply, signal)) || signal.aborted) return;
  const answer = await ask(id, item, request, signal);
  if (!answer || !await allowed("submit") || !isDeepStrictEqual(item, await current(session, reply, signal)) ||
      signal.aborted || await session.authorized() !== true || signal.aborted) return;
  return { interactionId: item.id, ...answer };
}
