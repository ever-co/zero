/** 068 FR-004. One private, text-only ACP v1 agent per local transport. */
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { AgentApp, PROTOCOL_VERSION, RequestError, type Stream } from "@agentclientprotocol/sdk";
import type { ConversationControls } from "@ever-zero/core";
import { collectInput, type InputGate } from "./editor-input.js";
export type { EditorInput, InputGate } from "./editor-input.js";
import { nativeAttachment, validText, type Attached, type Attachment, type Chunk, type NativeEditorHost } from "./editor-host.js";
export type { EditorAccess, NativeEditorHost } from "./editor-host.js";

export interface EditorSession {
  readonly conversation: Pick<ConversationControls, "send"> &
    Partial<Pick<ConversationControls, "inspect" | "respond" | "withdraw">>;
  readonly authorizeInput?: InputGate;
  /** Recheck this session's original identity and current grant. */
  authorized(): Promise<boolean>;
  /** Resolve the exact receipt to its own turn. Never interrupt an unrelated active turn. */
  interrupt(receipt: string): Promise<void>;
  close(): Promise<void>;
}

export interface EditorHost {
  /** The preselected absolute workspace. The editor cannot change this or mount a path. */
  readonly workspace: string;
  /** Authenticate the transport owner and allocate a private session. */
  open(signal: AbortSignal): Promise<EditorSession | undefined>;
}

type Active = { abort: AbortController; receipt?: string; interrupted?: Promise<void> };
type Slot = { session: EditorSession; active?: Active };

function interrupt(slot: Slot, active: Active) {
  active.abort.abort();
  if (active.receipt && !active.interrupted) {
    const receipt = active.receipt;
    active.interrupted = Promise.resolve().then(() => slot.session.interrupt(receipt)).catch(() => undefined);
  }
  return active.interrupted;
}

async function release(slot: Slot) {
  if (slot.active) await interrupt(slot, slot.active);
  await Promise.resolve().then(() => slot.session.close()).catch(() => undefined);
}

export function connectEditor(stream: Stream, host: EditorHost) {
  return connect(stream, host.workspace, false, async (_, __, signal) => {
    const session = await host.open(signal);
    if (session) return { session, allowed: () => session.authorized() };
  });
}

/** Release transport resources on close. A retained native session can be resumed on a different worker. */
export function connectNativeEditor(stream: Stream, host: NativeEditorHost) {
  return connect(stream, host.workspace, true, nativeAttachment(host));
}

interface Setup {
  cwd: string;
  sessionId?: string;
  mcpServers?: readonly unknown[];
  additionalDirectories?: readonly string[];
  systemPrompt?: unknown;
  configOptions?: readonly unknown[];
}

function connect(stream: Stream, workspace: string, retained: boolean,
  bind: (id: string, mode: Attachment, signal: AbortSignal) => Promise<Attached | undefined>) {
  if (!validText(workspace, 4096) || !isAbsolute(workspace)) throw new Error("An absolute workspace is required");
  const sessions = new Map<string, Slot>();
  let initialized = false;
  let form = false;
  let closed = false;
  const opening = new Map<string, { abort: AbortController; pending: Promise<void> }>();
  const lifetime = new AbortController();
  const app = new AgentApp();
  app.onRequest("initialize", ({ params }) => {
    if (initialized || params.protocolVersion !== PROTOCOL_VERSION) throw RequestError.invalidRequest();
    initialized = true;
    form = params.clientCapabilities?.elicitation?.form != null;
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: retained ? { loadSession: true, sessionCapabilities: { close: {}, resume: {} } }
        : { sessionCapabilities: { close: {} } },
      authMethods: [],
    };
  });

  async function attach(mode: Attachment, params: Setup, request: AbortSignal,
    notify?: (sessionId: string, update: Chunk) => Promise<void>) {
    const id = mode === "new" ? randomUUID() : params.sessionId;
    if (!initialized || closed || params.cwd !== workspace || params.additionalDirectories?.length ||
        params.mcpServers?.length || params.systemPrompt != null || params.configOptions?.length ||
        !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
        sessions.has(id) || opening.has(id) || sessions.size + opening.size >= 16) throw RequestError.invalidParams();
    let done!: () => void;
    const pending = new Promise<void>(resolve => { done = resolve; });
    const abort = new AbortController();
    const signal = AbortSignal.any([request, lifetime.signal, abort.signal]);
    opening.set(id, { pending, abort });
    let slot: Slot | undefined;
    try {
      const bound = await bind(id, mode, signal);
      if (!bound) throw RequestError.authRequired();
      slot = { session: bound.session };
      for (const chunk of bound.history ?? []) {
        if (!notify || await bound.allowed() !== true || signal.aborted) throw RequestError.authRequired();
        await notify(id, chunk);
      }
      if (await bound.allowed() !== true || signal.aborted || closed) throw RequestError.authRequired();
      sessions.set(id, slot);
      return id;
    } catch {
      if (slot) await release(slot);
      throw RequestError.authRequired();
    } finally {
      done();
      opening.delete(id);
    }
  }

  app.onRequest("session/new", async ({ params, signal }) =>
    ({ sessionId: await attach("new", params, signal) }));
  if (retained) {
    app.onRequest("session/load", async ({ params, client, signal }) => {
      await attach("load", params, signal,
        (sessionId, update) => client.notify("session/update", { sessionId, update }));
      return {};
    });
    app.onRequest("session/resume", async ({ params, signal }) => {
      await attach("resume", params, signal);
      return {};
    });
  }

  app.onRequest("session/prompt", async ({ params, client, signal }) => {
    const { sessionId, prompt } = params;
    const slot = sessions.get(sessionId);
    if (!slot || slot.active || prompt.length !== 1) throw RequestError.invalidParams();
    const part = prompt[0];
    if (part?.type !== "text" || !validText(part.text, 8192)) {
      throw RequestError.invalidParams();
    }
    const active: Active = { abort: new AbortController() };
    slot.active = active;
    const cancel = () => { void interrupt(slot, active); };
    signal.addEventListener("abort", cancel, { once: true });
    const stopped = () => signal.aborted || active.abort.signal.aborted || sessions.get(sessionId) !== slot;
    try {
      if (await slot.session.authorized() !== true) throw RequestError.authRequired();
      if (stopped()) return { stopReason: "cancelled" };
      let reply = await slot.session.conversation.send(part.text, {
        signal: active.abort.signal,
        policy: "queue",
        idempotencyKey: randomUUID(),
        async onAccepted(receipt) {
          active.receipt = receipt;
          if (stopped()) await interrupt(slot, active);
        },
      });
      if (!stopped() && reply.status === "awaiting-input" && slot.session.authorizeInput &&
          slot.session.conversation.respond && reply.receipt === active.receipt) {
        const answer = await collectInput(slot.session, sessionId, reply, form, (method, params, cancellationSignal) =>
          client.request(method, params, { cancellationSignal, stopWaitingOnCancel: true }),
        active.abort.signal).catch(() => undefined);
        if (stopped()) return { stopReason: "cancelled" };
        const pending = reply;
        if (answer) {
          // A failed submission might have been admitted. Never retry it or cancel a later turn.
          reply = await slot.session.conversation.respond([answer], active.abort.signal, async receipt => {
            active.receipt = receipt;
            if (stopped()) await interrupt(slot, active);
          }).catch(() => pending);
        }
        if (stopped()) return { stopReason: "cancelled" };
        if (reply === pending && pending.interactions.length === 1 && slot.session.conversation.withdraw) {
          const item = pending.interactions[0]!;
          const live = await slot.session.conversation.inspect?.(active.abort.signal);
          if (!live?.ended && live?.turns.some(turn =>
            turn.turnId === item.turnId && turn.receipts.includes(pending.receipt) &&
            turn.status === "awaiting-input" && turn.pending.length === 1 && turn.pending[0] === item.id)) {
            await slot.session.conversation.withdraw(item.id).catch(() => undefined);
          }
          return { stopReason: "refusal" };
        }
      }
      if (stopped() || reply.status === "cancelled") return { stopReason: "cancelled" };
      if (reply.status !== "completed" || !validText(reply.text, 16_384)) {
        if (reply.status === "awaiting-input") {
          active.receipt ??= reply.receipt;
          await interrupt(slot, active);
        }
        return { stopReason: "refusal" };
      }
      if (await slot.session.authorized() !== true) throw RequestError.authRequired();
      if (stopped()) return { stopReason: "cancelled" };
      await client.notify("session/update", {
        sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply.text } },
      });
      return { stopReason: "end_turn" };
    } catch {
      if (stopped()) return { stopReason: "cancelled" };
      throw RequestError.internalError();
    } finally {
      signal.removeEventListener("abort", cancel);
      await active.interrupted;
      slot.active = undefined;
    }
  });

  app.onNotification("session/cancel", async ({ params }) => {
    const slot = sessions.get(params.sessionId);
    opening.get(params.sessionId)?.abort.abort();
    if (slot?.active) await interrupt(slot, slot.active);
  });
  app.onRequest("session/close", async ({ params }) => {
    const slot = sessions.get(params.sessionId);
    if (!initialized) throw RequestError.invalidRequest();
    const openingSlot = opening.get(params.sessionId);
    if (openingSlot) {
      openingSlot.abort.abort();
      await openingSlot.pending;
    }
    if (!slot) return {};
    sessions.delete(params.sessionId);
    await release(slot);
    return {};
  });
  const connection = app.connect(stream);
  const drained = connection.closed.finally(async () => {
    closed = true;
    lifetime.abort();
    const slots = [...sessions.values()];
    sessions.clear();
    await Promise.all([...Array.from(opening.values(), item => item.pending), ...slots.map(release)]);
  });
  return { close: () => connection.close(), drained };
}
