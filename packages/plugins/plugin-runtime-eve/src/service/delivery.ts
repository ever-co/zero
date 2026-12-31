/**
 * 056 FR-002/003, 059 FR-001/002. This implementation is typechecked against the
 * public SDK. Its types stay private to the adapter and emit no runtime imports.
 */
import {
  SessionRecoveryRequiredError, progressCursor, conversationTextTypes, prepareConversationFiles, describeInteraction, type InteractionPrompt,
  type ConversationControls, type ConversationReply, type ConversationSendOptions, type ConversationObservation,
} from "@ever-zero/core";
import { createHash } from "node:crypto";
import { createTurnConsumer, type TurnConsumer, type TurnReceipt } from "@ever-zero/runtime";
import type { EveEvent, EveSession, EveStreamOptions } from "./eve-client.js";

import type { ClientSession as SessionHandle } from "eve/client";

type Receipt = Awaited<ReturnType<SessionHandle["send"]>>;

type RecoveryPhase = SessionRecoveryRequiredError["phase"];

function sessionFailure(error: unknown, phase: RecoveryPhase): never {
  if (error instanceof Error && "status" in error && error.status === 409 &&
      "code" in error && error.code === "session_stranded") {
    throw new SessionRecoveryRequiredError(phase);
  }
  throw error;
}

// Classify only SDK calls. Host callbacks and independent validation errors
// must keep their original meaning, even after a delivery was accepted.
async function serviceCall<T>(phase: RecoveryPhase, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    return sessionFailure(error, phase);
  }
}

async function* follow<T>(open: () => AsyncIterable<T>) {
  try {
    yield* open();
  } catch (error) {
    sessionFailure(error, "delivery");
  }
}

const outputSchema = {
  type: "object",
  properties: {
    plan: {
      type: "object",
      properties: {
        type: { type: "string", minLength: 1 },
        props: { type: "object" },
        children: { type: "array", items: { type: "object" } },
      },
      required: ["type", "props"],
    },
  },
  required: ["plan"],
};

async function readReply(receipt: Receipt, signal?: AbortSignal): Promise<ConversationReply> {
  const result = await serviceCall("delivery", () => receipt.result({ signal }));
  return {
    receipt: receipt.deliveryId,
    status: result.status,
    text: result.reply,
    ended: result.sessionEnded,
    interactions: result.interactions.map(({ interactionId, turnId, request }) => ({
      id: interactionId, turnId, request,
    })),
  };
}

async function applyControl(receipt: Receipt): Promise<void> {
  const result = await serviceCall("delivery", () => receipt.result());
  if (result.outcome !== "applied" && result.outcome !== "handled") {
    throw new Error("Session control was not applied: " + result.outcome);
  }
}

const mediaTypes = Object.freeze([...conversationTextTypes, "application/pdf", "image/png", "image/jpeg", "image/webp"]);

async function observe(session: SessionHandle, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const projection = ["eve", "events"].join("/");
  const events = await import(/* @vite-ignore */ projection) as typeof import("eve/events");
  const snapshot = await serviceCall("inspection", () => session.snapshot({ signal }));
  signal?.throwIfAborted();
  if (snapshot.session.sessionId !== session.id) throw new Error("Session changed during inspection.");
  const view = events.foldEvents(events.emptySessionView(), snapshot.events);
  function reply(turnId: string) {
    const parts = events.reply(view, turnId)
      .filter(part => part.kind === "text" && !part.interrupted)
      .map(part => part.value)
      .filter((text): text is string => typeof text === "string");
    return parts.length ? parts.join("\n") : undefined;
  }
  return { events, view, reply, snapshot, ended: events.session(view).status === "ended" };
}

function projectDelivery(
  { events, view, snapshot, ended, reply }: Awaited<ReturnType<typeof observe>>, receipt: string,
): ConversationObservation {
  if (typeof receipt !== "string" || !receipt.trim() || receipt.length > 512) throw new Error("Missing delivery receipt.");
  const base = { receipt, toolCalls: 0 };
  const record = events.delivery(view, receipt);
  if (!record || record.deliveryId !== receipt) return { ...base, status: "missing" };
  const turnId = record.turnId;
  const turn = turnId && events.conversation(view).find(item => item.turnId === turnId);
  if (turnId && !turn) return { ...base, status: "missing" };
  if (record.status === "settled") {
    if (record.outcome === "handled" && turn && turn.outcome === "completed") {
      return { receipt, status: "completed", text: reply(turn.turnId) };
    }
    if (record.outcome === "awaiting-input") return { ...base, status: "awaiting-input" };
    if (turn && turn.outcome === "cancelled") return { ...base, status: "cancelled" };
    return { ...base, status: "failed" };
  }
  if (ended) return { ...base, status: "failed" };
  if (!turnId || !turn) return { ...base, status: "queued" };
  if (turn.status !== "running" || events.deliveries(view).some(d => d.turnId === turnId && d.deliveryId !== receipt)) {
    return { ...base, status: "running" };
  }
  // Preview observations lack a turn ID. Establish exclusive root ownership
  // from the original events before showing even a single character.
  const roots = new Set<string>();
  const excluded = new Set<string>();
  for (const event of snapshot.events) {
    if (event.type !== "content.delta" && event.type !== "content.completed") continue;
    const { partId, kind } = event.data;
    if (event.type === "content.completed" || event.scope?.turnId !== turnId ||
        event.scope.taskId || event.scope.changeId || (kind && kind !== "text")) excluded.add(partId);
    else if (kind === "text") roots.add(partId);
  }
  const parts = events.contentPreviews(view).filter(p => p.kind === "text" && roots.has(p.partId) && !excluded.has(p.partId));
  const text = parts.at(-1)?.text;
  const toolCalls = events.calls(view, { turnId, kind: "tool" })
    .filter(c => !c.hidden && !c.taskId && !c.parentCallId).length;
  const preview = text && !/[\ud800-\udfff]/u.test(text) && Buffer.byteLength(text) <= 16_384 ? text : undefined;
  return { receipt, status: "running", preview, toolCalls };
}

type ReplayHandle = (sessionId: string) => SessionHandle;

function controls(session: SessionHandle, tenantId: string, replay?: ReplayHandle): ConversationControls {
  async function submit(
    message: Parameters<SessionHandle["send"]>[0],
    options: ConversationSendOptions = {},
  ) {
    const policy = options.policy;
    if (policy !== undefined && policy !== "queue" && policy !== "steer") throw new Error("Unknown delivery policy.");
    // A keyed HTTP send may refer to a delivery admitted before this handle's cursor.
    // Read from the beginning on a separate handle. Do not retry the POST, reset a
    // concurrent reader or assume that a previous reader still has permission.
    const target = options.idempotencyKey !== undefined && replay && session.state?.streamIndex > 0
      ? replay(session.id) : session;
    if (target.id !== session.id) throw new Error("Session changed during submission.");
    const receipt = await serviceCall("submission", () => target.send(message, {
      signal: options.signal,
      idempotencyKey: options.idempotencyKey,
      turnPolicy: policy ?? "steer",
    }));
    await options.onAccepted?.(receipt.deliveryId);
    return readReply(receipt, options.signal);
  }
  return {
    behavior: Object.freeze({
      queue: "provider", steer: true, defaultPolicy: "steer", detach: true,
      interrupt: "turn", withdrawal: "turn",
    } as const),
    send: submit,
    attachments: {
      mediaTypes,
      async send(message, files, options) {
        options?.signal?.throwIfAborted();
        if (typeof message !== "string" || !message.trim()) throw new Error("Attachments require a message");
        const copies = prepareConversationFiles(files, mediaTypes);
        return submit([
          { type: "text", text: message },
          ...copies.map(({ filename, mediaType, data }) => ({
            type: "file" as const, filename, mediaType,
            data: "data:" + mediaType + ";base64," + Buffer.from(data).toString("base64"),
          })),
        ], options);
      },
    },
    async inspect(signal, options) {
      const observed = await observe(session, signal);
      const { events, view, reply, ended } = observed;
      const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd } = events.usage(view).total;
      const pending = new Map<string, string[]>();
      const prompts = new Map<string, InteractionPrompt[]>();
      for (const item of events.openInteractions(view)) {
        const ids = pending.get(item.turnId) ?? [];
        ids.push(item.interactionId);
        pending.set(item.turnId, ids);
        const prompt = describeInteraction(item.interactionId, item.request);
        if (prompt) {
          const open = prompts.get(item.turnId) ?? [];
          open.push(prompt);
          prompts.set(item.turnId, open);
        }
      }
      const deliveries = new Map<string, Array<ReturnType<typeof events.deliveries>[number]>>();
      for (const item of events.deliveries(view)) {
        if (!item.turnId) continue;
        const batch = deliveries.get(item.turnId) ?? [];
        batch.push(item);
        deliveries.set(item.turnId, batch);
      }
      return {
        ...(options?.observe !== undefined && { observation: projectDelivery(observed, options.observe) }),
        ended, usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd },
        turns: events.conversation(view).map(({ turnId, outcome }) => {
          const batch = deliveries.get(turnId) ?? [];
          const ids = pending.get(turnId) ?? [];
          const parts = batch.flatMap(item => item.parts ?? []);
          const lines = parts.filter(p => p.kind === "text").map(p => p.text);
          return {
            turnId,
            receipts: batch.map(d => d.deliveryId),
            status: outcome ?? (ids.length ? "awaiting-input" as const : "running" as const),
            pending: ids,
            ...(ids.length && !outcome && !ended ? { prompts: prompts.get(turnId) ?? [] } : {}),
            message: lines.length ? lines.join("\n") : undefined,
            text: outcome === "completed" ? reply(turnId) : undefined,
            files: parts.filter(p => p.kind === "file").map(({ filename, mediaType, size }) => ({
              filename, mediaType, size,
            })),
          };
        }),
      };
    },
    async progress(receipt, { after, signal } = {}) {
      if (typeof receipt !== "string" || !receipt.trim() || receipt.length > 512) throw new Error("Missing delivery receipt.");
      const observed = await observe(session, signal);
      const { snapshot } = observed;
      const binding = createHash("sha256").update(JSON.stringify([tenantId, session.id, receipt])).digest("hex");
      const cursor = progressCursor(binding, snapshot.session.streamIndex, after);
      if (!cursor) return;
      const selected = projectDelivery(observed, receipt);
      return selected.status === "running"
        ? { cursor, status: selected.status, preview: selected.preview, toolCalls: selected.toolCalls }
        : { cursor, status: selected.status, toolCalls: 0 };
    },
    async recover(receipt, signal) {
      if (!receipt?.trim()) throw new Error("Missing delivery receipt.");
      const { events, view, reply, ended } = await observe(session, signal);
      const record = events.delivery(view, receipt);
      if (record?.status !== "settled" || record.outcome !== "handled" || !record.turnId ||
          events.conversation(view).find(t => t.turnId === record.turnId)?.outcome !== "completed") return;
      const text = reply(record.turnId);
      if (text !== undefined) return { receipt, status: "completed", interactions: [], text, ended };
    },
    async respond(answers, signal, onAccepted) {
      const invalid = () => new Error("An answer requires an interaction and one choice or text.");
      if (!Array.isArray(answers) || !answers.length || answers.length > 32) throw invalid();
      const seen = new Set<string>();
      const valid = (value: unknown, limit: number): value is string =>
        typeof value === "string" && !!value.trim() && !/[\ud800-\udfff]/u.test(value) && Buffer.byteLength(value) <= limit;
      const checked = Array.from(answers, answer => {
        if (!answer || typeof answer !== "object") throw invalid();
        const { interactionId, optionId, text } = answer;
        if (!valid(interactionId, 256) || seen.has(interactionId)) throw invalid();
        seen.add(interactionId);
        if (optionId === undefined && valid(text, 8192)) return { interactionId, text };
        if (text === undefined && valid(optionId, 128)) return { interactionId, optionId };
        throw invalid();
      });
      const receipt = await serviceCall("submission", () => session.respond(checked, { signal }));
      await onAccepted?.(receipt.deliveryId);
      return readReply(receipt, signal);
    },
    async cancel(turnId) {
      if (!turnId?.trim()) throw new Error("Cancellation requires a turn ID.");
      await applyControl(await serviceCall("submission", () => session.cancel({ turnId })));
    },
    async compact() { await applyControl(await serviceCall("submission", () => session.compact())); },
    async clear() { await applyControl(await serviceCall("submission", () => session.clear())); },
    async prewarm() { await serviceCall("submission", () => session.prewarm()); },
  };
}

/** A read spans whole commits and can include other work. Match both receipt and turn.
 * Only committed reply parts survive retries, forks and aborted model attempts. */
async function* render(session: SessionHandle, opts: EveStreamOptions, tenantId: string): AsyncIterable<EveEvent> {
  const { signal, context } = opts;
  const delivery = await serviceCall("submission", () => session.send(opts.message, {
    signal,
    outputSchema,
    turnPolicy: "queue",
    ...(context === undefined ? {} : { clientContext: { grounding: JSON.stringify(context) } }),
  }));
  const results = new Map<string, unknown>();
  const textParts = new Set<string>();
  // Sequence numbers describe normalized frames. The SDK owns the wire cursor.
  let receipt: TurnReceipt | undefined;
  let consumer: TurnConsumer<unknown> | undefined;
  let sequence = 0;
  let handled = false;
  let reply: readonly string[] | undefined;
  for await (const event of follow(() => delivery.stream({ signal }))) {
    if (signal?.aborted) return;
    if (event.type === "delivery.consumed" && event.data.deliveryId === delivery.deliveryId) {
      if (receipt) throw new Error("Duplicate delivery admission.");
      receipt = {
        version: 1, tenantId, sessionId: session.id,
        turnId: event.data.turnId, deliveryId: delivery.deliveryId,
      };
      consumer = createTurnConsumer(receipt);
    }
    if (event.type === "delivery.settled" && event.data.deliveryId === delivery.deliveryId) {
      handled = event.data.outcome === "handled" && !!receipt && event.data.turnId === receipt.turnId;
    }
    if (!receipt || !consumer) continue;
    const turn = receipt.turnId;
    if (event.type === "turn.settled" && event.data.turnId === turn) {
      if (event.data.outcome === "completed") reply = event.data.reply;
      continue;
    }
    if (event.scope?.turnId !== turn || event.scope.taskId) continue;
    switch (event.type) {
      case "content.delta":
        if (event.data.kind === "text") textParts.add(event.data.partId);
        if (textParts.has(event.data.partId)) {
          const progress = consumer.push({ receipt, sequence: sequence++, kind: "text", text: event.data.delta });
          if (progress?.kind === "text") yield { type: "partial", data: { patch: { text: progress.text } } };
        }
        break;
      case "call.requested":
        if (event.data.capability.kind === "tool" && !event.data.capability.hidden) {
          const progress = consumer.push({ receipt, sequence: sequence++, kind: "tool", name: event.data.capability.name });
          if (progress?.kind === "tool") yield { type: "tool-call", data: { name: progress.name } };
        }
        break;
      case "content.completed":
        if (event.data.kind === "result" && event.data.phase === "reply" && !event.data.interrupted) {
          if (results.has(event.data.partId)) throw new Error("Duplicate reply part.");
          results.set(event.data.partId, event.data.value);
        }
        break;
    }
  }
  if (signal?.aborted) return;
  const parts = reply?.filter((id) => results.has(id));
  if (!handled || !receipt || !consumer || parts?.length !== 1) {
    throw new Error("The agent did not settle with a structured reply.");
  }
  consumer.push({ receipt, sequence: sequence++, kind: "result", value: results.get(parts[0]!) });
  consumer.push({ receipt, sequence, kind: "completed" });
  const result = consumer.finish();
  if (result.kind === "completed") yield { type: "result", data: result.value };
}

export function adaptSession(session: SessionHandle, tenantId: string, replay?: ReplayHandle): EveSession {
  return {
    id: session.id,
    stream: (opts) => render(session, opts, tenantId),
    controls: controls(session, tenantId, replay),
    async dataItems(kind, turnId, signal) {
      const { events, view, ended, snapshot } = await observe(session, signal);
      if (ended || (turnId !== undefined && !events.conversation(view).some(turn => turn.turnId === turnId))) {
        throw new Error("Application data unavailable");
      }
      // Filter before reconciliation. A nested task can reuse a root item's ID,
      // and the provider's general view can retain an item's first position.
      const items = new Map<string | number, import("@ever-zero/core").ApplicationDataItem>();
      for (const event of snapshot.events) {
        if (event.type !== "data.emitted" || event.data.kind !== kind ||
            event.scope?.turnId !== turnId || event.scope?.taskId !== undefined ||
            event.scope?.changeId !== undefined) continue;
        const { id, value } = event.data;
        if (id !== undefined && typeof id !== "string") throw new Error("Invalid application ID");
        const key = id === undefined ? items.size : id;
        items.delete(key);
        items.set(key, { ...(id !== undefined && { id }), value });
        if (items.size > 128) throw new Error("Too many application items");
      }
      return [...items.values()];
    },
    async planPage({ prompt, schema }, signal) {
      const receipt = await serviceCall("submission", () =>
        session.send(prompt, { signal, outputSchema: schema, turnPolicy: "queue" }));
      const result = await serviceCall("delivery", () => receipt.result({ signal }));
      if (result.sessionId !== session.id || result.deliveryId !== receipt.deliveryId ||
          result.outcome !== "handled" || result.status !== "completed" ||
          result.interactions.length || result.data === undefined) throw new Error("Missing page layout");
      return result.data;
    },
    async end() {
      // Read from the pre-submission cursor. A one-shot control read can run
      // before the local worker journals the accepted end.
      const startIndex = session.state.streamIndex;
      const signal = AbortSignal.timeout(15_000);
      const accepted = await serviceCall("submission", () => session.end({ signal }));
      try {
        for await (const event of session.stream({ startIndex, follow: true, signal })) {
          if (event.type !== "delivery.settled" || event.data.deliveryId !== accepted.deliveryId) continue;
          if (event.data.outcome === "applied" || event.data.outcome === "handled") return;
          throw new Error("Session end was not applied: " + event.data.outcome);
        }
        throw new Error("The session end delivery did not settle.");
      } catch (error) {
        // With immediate retention expiry the service can retire its journal
        // between accepting end and the SDK reading the control settlement.
        // Never suppress a rejected submission or a different control/read error.
        if (error instanceof Error && "status" in error && error.status === 410 &&
            "code" in error && error.code === "session_expired") return;
        sessionFailure(error, "delivery");
      }
    },
  };
}
