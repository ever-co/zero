/**
 * 056 FR-002/003, 059 FR-001/002. This implementation is typechecked against the
 * public SDK. Its types stay private to the adapter and emit no runtime imports.
 */
import type { ConversationControls, ConversationReply } from "@ever-zero/core";
import type { EveEvent, EveSession, EveStreamOptions } from "./eve-client.js";

import type { SessionHandle } from "./eve-client.js";
type Receipt = Awaited<ReturnType<SessionHandle["send"]>>;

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
  const result = await receipt.result({ signal });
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
  const result = await receipt.result();
  if (result.outcome !== "applied" && result.outcome !== "handled") {
    throw new Error("Session control was not applied: " + result.outcome);
  }
}

function controls(session: SessionHandle): ConversationControls {
  return {
    async send(message, options = {}) {
      return readReply(await session.send(message, {
        signal: options.signal,
        idempotencyKey: options.idempotencyKey,
        turnPolicy: options.policy,
      }), options.signal);
    },
    async respond(answers, signal) {
      if (!answers.length || answers.some((a) => !a.interactionId || (!a.optionId && !a.text))) {
        throw new Error("An answer requires an interaction and a choice or text.");
      }
      return readReply(await session.respond(answers, { signal }), signal);
    },
    async cancel(turnId) {
      if (!turnId?.trim()) throw new Error("Cancellation requires a turn ID.");
      await applyControl(await session.cancel({ turnId }));
    },
    async compact() { await applyControl(await session.compact()); },
    async clear() { await applyControl(await session.clear()); },
    async prewarm() { await session.prewarm(); },
  };
}

/** A read spans whole commits and can include other work. Match both receipt and turn.
 * Only committed reply parts survive retries, forks and aborted model attempts. */
async function* render(session: SessionHandle, opts: EveStreamOptions): AsyncIterable<EveEvent> {
  const { signal, context } = opts;
  const delivery = await session.send(opts.message, {
    signal,
    outputSchema,
    turnPolicy: "queue",
    ...(context === undefined ? {} : { clientContext: { grounding: JSON.stringify(context) } }),
  });
  const results = new Map<string, unknown>();
  const textParts = new Set<string>();
  let turn: string | undefined;
  let handled = false;
  let reply: readonly string[] | undefined;
  for await (const event of delivery.stream({ signal })) {
    if (signal?.aborted) return;
    if (event.type === "delivery.consumed" && event.data.deliveryId === delivery.deliveryId) {
      turn = event.data.turnId;
    }
    if (event.type === "delivery.settled" && event.data.deliveryId === delivery.deliveryId) {
      handled = event.data.outcome === "handled" && !!turn && event.data.turnId === turn;
    }
    if (!turn) continue;
    if (event.type === "turn.settled" && event.data.turnId === turn) {
      if (event.data.outcome === "completed") reply = event.data.reply;
      continue;
    }
    if (event.scope?.turnId !== turn || event.scope.taskId) continue;
    switch (event.type) {
      case "content.delta":
        if (event.data.kind === "text") textParts.add(event.data.partId);
        if (textParts.has(event.data.partId)) {
          yield { type: "partial", data: { patch: { text: event.data.delta } } };
        }
        break;
      case "call.requested":
        if (event.data.capability.kind === "tool" && !event.data.capability.hidden) {
          yield { type: "tool-call", data: { name: event.data.capability.name } };
        }
        break;
      case "content.completed":
        if (event.data.kind === "result" && event.data.phase === "reply" && !event.data.interrupted) {
          results.set(event.data.partId, event.data.value);
        }
        break;
    }
  }
  if (signal?.aborted) return;
  const part = reply?.findLast((id) => results.has(id));
  if (!handled || !part) throw new Error("The agent did not settle with a structured reply.");
  yield { type: "result", data: results.get(part) };
}

export function adaptSession(session: SessionHandle): EveSession {
  return {
    id: session.id,
    stream: (opts) => render(session, opts),
    controls: controls(session),
    async end() { await applyControl(await session.end()); },
  };
}
