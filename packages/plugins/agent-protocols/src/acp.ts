/** 068 FR-004. One private, text-only ACP v1 agent per local transport. */
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { AgentApp, PROTOCOL_VERSION, RequestError, type Stream } from "@agentclientprotocol/sdk";
import type { ConversationControls } from "@ever-zero/core";

export interface EditorSession {
  readonly conversation: Pick<ConversationControls, "send">;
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
  const { workspace } = host;
  if (!isAbsolute(workspace)) throw new Error("An absolute workspace is required");
  const sessions = new Map<string, Slot>();
  let initialized = false;
  let closed = false;
  const opening = new Set<Promise<void>>();
  const lifetime = new AbortController();
  const app = new AgentApp();
  app.onRequest("initialize", ({ params }) => {
    if (initialized || params.protocolVersion !== PROTOCOL_VERSION) throw RequestError.invalidRequest();
    initialized = true;
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: { sessionCapabilities: { close: {} } },
      authMethods: [],
    };
  });

  app.onRequest("session/new", async ({ params, signal }) => {
    if (!initialized || closed || params.cwd !== workspace || params.additionalDirectories?.length ||
        params.mcpServers.length || params.systemPrompt || params.configOptions?.length ||
        sessions.size + opening.size >= 16) throw RequestError.invalidParams();
    let done!: () => void;
    const pending = new Promise<void>(resolve => { done = resolve; });
    opening.add(pending);
    let slot: Slot | undefined;
    try {
      const session = await host.open(AbortSignal.any([signal, lifetime.signal]));
      if (!session) throw RequestError.authRequired();
      slot = { session };
      if (await session.authorized() !== true || signal.aborted || closed) throw RequestError.authRequired();
      const sessionId = randomUUID();
      sessions.set(sessionId, slot);
      return { sessionId };
    } catch {
      if (slot) await release(slot);
      throw RequestError.authRequired();
    } finally {
      done();
      opening.delete(pending);
    }
  });

  app.onRequest("session/prompt", async ({ params, client, signal }) => {
    const { sessionId, prompt } = params;
    const slot = sessions.get(sessionId);
    if (!slot || slot.active || prompt.length !== 1) throw RequestError.invalidParams();
    const part = prompt[0];
    if (part?.type !== "text" || !part.text.trim() || Buffer.byteLength(part.text) > 8192) {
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
      const reply = await slot.session.conversation.send(part.text, {
        signal: active.abort.signal,
        policy: "queue",
        idempotencyKey: randomUUID(),
        async onAccepted(receipt) {
          active.receipt = receipt;
          if (stopped()) await interrupt(slot, active);
        },
      });
      if (stopped() || reply.status === "cancelled") return { stopReason: "cancelled" };
      if (reply.status !== "completed" || !reply.text || Buffer.byteLength(reply.text) > 16_384) {
        if (reply.status === "awaiting-input") await interrupt(slot, active);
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
    if (slot?.active) await interrupt(slot, slot.active);
  });
  app.onRequest("session/close", async ({ params }) => {
    const slot = sessions.get(params.sessionId);
    if (!slot) throw RequestError.invalidParams();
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
    await Promise.all([...opening, ...slots.map(release)]);
  });
  return { close: () => connection.close(), drained };
}
