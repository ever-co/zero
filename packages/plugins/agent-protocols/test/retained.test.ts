/** 068 FR-006. The real client negotiates each recovery mode separately. */
import { ClientApp, ndJsonStream } from "@agentclientprotocol/sdk";
import { expect, it, vi } from "vitest";
import { connectNativeEditor, type EditorAccess } from "../src/acp.js";

function fixture() {
  const workspace = process.cwd();
  const messages: unknown[] = [];
  const snapshot = {
    cursor: 1, activeTurnId: undefined as string | undefined,
    turns: [{ status: "completed", message: "Question", text: "Answer", receipt: "hidden" }],
  };
  const names = new Set<string>();
  const conversation = {
    transcript: () => snapshot,
    cancel: vi.fn(async () => {}),
    send: vi.fn(async () => ({
      status: "completed" as const, ended: false, receipt: "hidden", text: "new", interactions: [],
    })),
  };
  const openSession = vi.fn(async (_: unknown, name: string) => {
    names.add(name);
    return { conversation };
  });
  const resumeSession = vi.fn(async (_: unknown, name: string) => {
    if (!names.has(name)) throw new Error("private diagnostic");
    return { conversation };
  });
  const grants = new Set<EditorAccess>(["new", "load", "resume", "prompt"]);
  let remaining = Infinity;
  const writers = new TransformStream<Uint8Array>();
  const readers = new TransformStream<Uint8Array>();
  const server = connectNativeEditor(ndJsonStream(readers.writable, writers.readable), {
    workspace, handle: { kind: "in-process" }, sessions: { openSession, resumeSession },
    authorize: (_, mode) => grants.has(mode) && (mode !== "load" || --remaining >= 0),
  });
  const client = new ClientApp()
    .onNotification("session/update", ({ params }) => { messages.push(params.update); })
    .connect(ndJsonStream(writers.writable, readers.readable));
  const { agent } = client;
  const base = { cwd: workspace, mcpServers: [] };
  const close = (sessionId: string) => agent.request("session/close", { sessionId });
  return {
    snapshot, grants, messages, openSession, resumeSession, conversation, agent, close, base,
    limit(n: number) { remaining = n; },
    async open() {
      const init = await agent.request("initialize", { protocolVersion: 1 });
      expect(init.agentCapabilities).toMatchObject({ loadSession: true, sessionCapabilities: { resume: {} } });
      const { sessionId } = await agent.request("session/new", { cwd: workspace, mcpServers: [] });
      await close(sessionId);
      await close(sessionId);
      return sessionId;
    },
    async end() { client.close(); server.close(); await server.drained; },
  };
}

it("retains the original workspace address and requires explicit replay permission", async () => {
  const f = fixture();
  try {
    const sessionId = await f.open();
    const params = { ...f.base, sessionId };
    expect(f.openSession.mock.calls[0]![1]).toMatch(/^editor-v1:[0-9a-f]{64}$/);
    for (const change of [{ cwd: f.base.cwd + "-other" }, { sessionId: "private-name" },
      { additionalDirectories: [f.base.cwd] }]) {
      await expect(f.agent.request("session/load", { ...params, ...change })).rejects.toThrow();
    }
    expect(f.resumeSession).not.toHaveBeenCalled();
    f.grants.delete("load");
    await expect(f.agent.request("session/load", params)).rejects.toThrow();
    await f.agent.request("session/resume", params);
    expect(f.messages).toEqual([]);
    await expect(f.agent.request("session/resume", params)).rejects.toThrow();
    f.grants.delete("prompt");
    await expect(f.agent.request("session/prompt", {
      sessionId, prompt: [{ type: "text", text: "blocked" }],
    })).rejects.toThrow();
    await f.close(sessionId);
    f.grants.add("load");
    await f.agent.request("session/load", params);
    expect(f.messages).toEqual([
      { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Question" } },
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Answer" } },
    ]);
    expect(f.openSession).toHaveBeenCalledOnce();
    expect(f.resumeSession.mock.calls.every(([, name]) => f.openSession.mock.calls[0]![1] === name)).toBe(true);
    expect(f.conversation.send).not.toHaveBeenCalled();
  } finally { await f.end(); }
});

it("checks a complete transcript before starting replay and rechecks access before every part", async () => {
  const f = fixture();
  try {
    const sessionId = await f.open();
    const params = { ...f.base, sessionId };
    const load = () => f.agent.request("session/load", params);
    f.snapshot.activeTurnId = "active";
    await expect(load()).rejects.toThrow();
    await expect(f.agent.request("session/resume", params)).rejects.toThrow();
    f.snapshot.activeTurnId = undefined;
    f.snapshot.cursor = 2;
    await expect(load()).rejects.toThrow();
    f.snapshot.cursor = 1;
    f.snapshot.turns[0]!.text = "x".repeat(16385);
    await expect(load()).rejects.toThrow();
    expect(f.messages).toEqual([]);
    f.snapshot.turns[0]!.text = "Answer";
    f.limit(3);
    await expect(load()).rejects.toThrow();
    expect(f.messages).toEqual([{ sessionUpdate: "user_message_chunk", content: { type: "text", text: "Question" } }]);
    await f.agent.request("session/resume", params);
    expect(f.messages).toHaveLength(1);
  } finally { await f.end(); }
});
