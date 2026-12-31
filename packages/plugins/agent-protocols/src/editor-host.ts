/** 068 FR-006. Opt-in adapter for the native scoped transcript. */
import { createHash } from "node:crypto";
import type { ConversationControls, RuntimeHandle } from "@ever-zero/core";
import type { InputGate } from "./editor-input.js";
import type { EditorSession } from "./acp.js";

export type EditorAccess = "new" | "resume" | "load" | "prompt";
export type Attachment = Exclude<EditorAccess, "prompt">;
type Transcript = {
  readonly cursor: number;
  readonly activeTurnId?: string;
  readonly turns: readonly { readonly status: string; readonly message: string; readonly text?: string }[];
};
type Native = {
  readonly conversation: Pick<ConversationControls, "send" | "cancel"> & { transcript(): Transcript };
};

export interface NativeEditorHost {
  /** Exact application identity. Never mounted as an editor workspace. */
  readonly workspace: string;
  /** Only approve known, non-sensitive requests from this transport. */
  readonly authorizeInput?: InputGate;
  readonly sessions: {
    openSession(handle: RuntimeHandle, id: string): Promise<Native>;
    resumeSession(handle: RuntimeHandle, id: string): Promise<Native>;
  };
  readonly handle: RuntimeHandle;
  /** Verify the current caller against the original owner. Only load allows history disclosure. */
  authorize(sessionId: string, access: EditorAccess): boolean | Promise<boolean>;
}

export type Chunk = {
  sessionUpdate: "user_message_chunk" | "agent_message_chunk";
  content: { type: "text"; text: string };
};

export interface Attached {
  session: EditorSession;
  allowed(): Promise<boolean>;
  history?: readonly Chunk[];
}

export function validText(value: unknown, limit: number): value is string {
  return typeof value === "string" && !/^[\s\u0085]*$/u.test(value) &&
    !/[\0\ud800-\udfff]/u.test(value) && Buffer.byteLength(value) <= limit;
}

function history({ cursor, turns }: Transcript): Chunk[] {
  if (cursor !== turns.length || turns.length > 128) throw new Error("Cannot replay transcript");
  let remaining = 256 * 1024;
  const chunks: Chunk[] = [];
  function push(sessionUpdate: Chunk["sessionUpdate"], text: string | undefined, limit: number) {
    if (!validText(text, limit) || (remaining -= Buffer.byteLength(text)) < 0) throw new Error("Invalid transcript");
    chunks.push({ sessionUpdate, content: { type: "text", text } });
  }
  for (const turn of turns) {
    push("user_message_chunk", turn.message, 8192);
    if (turn.status === "completed") push("agent_message_chunk", turn.text, 16384);
    else if (turn.status !== "cancelled" && turn.status !== "failed") throw new Error("Invalid transcript");
  }
  return chunks;
}

export function nativeAttachment(host: NativeEditorHost) {
  const { workspace, sessions, handle } = host;
  const authorize = host.authorize.bind(host);
  const authorizeInput = host.authorizeInput?.bind(host);
  return async (id: string, mode: Attachment, signal: AbortSignal): Promise<Attached | undefined> => {
    const allowed = async () => !signal.aborted && await authorize(id, mode) === true && !signal.aborted;
    if (!await allowed()) return;
    const name = "editor-v1:" + createHash("sha256").update("editor-v1\0").update(workspace)
      .update("\0").update(id).digest("hex");
    const { conversation } = mode === "new" ? await sessions.openSession(handle, name)
      : await sessions.resumeSession(handle, name);
    if (!await allowed()) return;
    const snapshot = conversation.transcript();
    if (snapshot.activeTurnId !== undefined) return;
    return {
      allowed: async () => {
        if (!await allowed()) return false;
        const live = conversation.transcript();
        return live.activeTurnId === undefined && live.cursor === snapshot.cursor &&
          live.turns.length === snapshot.turns.length;
      },
      history: mode === "load" ? history(snapshot) : undefined,
      session: {
        conversation, authorizeInput,
        authorized: async () => await authorize(id, "prompt") === true,
        interrupt: receipt => conversation.cancel(receipt),
        // Only the transport lease ends. The session remains under the host's retention policy.
        close: async () => {},
      },
    };
  };
}
