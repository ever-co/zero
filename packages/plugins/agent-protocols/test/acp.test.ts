/** 068 FR-004. Real ACP v1 clients and agents over paired NDJSON byte streams. */
import { ClientApp, PROTOCOL_VERSION, ndJsonStream } from "@agentclientprotocol/sdk";
import { expect, it, vi } from "vitest";
import { connectEditor, type EditorSession } from "../src/acp.js";

function fixture(beforeOpen?: (signal: AbortSignal) => Promise<void>) {
  const workspace = process.cwd();
  const clientWrites = new TransformStream<Uint8Array>();
  const agentWrites = new TransformStream<Uint8Array>();
  const messages: unknown[] = [];
  let allowed = true;
  const close = vi.fn(async () => {});
  const interrupt = vi.fn(async (_id: string) => {});
  let admitted!: () => void;
  const entered = new Promise<void>(resolve => { admitted = resolve; });
  const send = vi.fn<EditorSession["conversation"]["send"]>(async (input, options) => {
    await options?.onAccepted?.("own-receipt");
    if (input === "private") allowed = false;
    if (input === "long") {
      admitted();
      await new Promise<void>(resolve => options?.signal?.addEventListener("abort", () => resolve(), { once: true }));
    }
    return { status: "completed", ended: false, receipt: "own-receipt", text: "display answer", interactions: [] };
  });
  const server = connectEditor(ndJsonStream(agentWrites.writable, clientWrites.readable), {
    workspace, async open(signal) {
      await beforeOpen?.(signal);
      return { authorized: async () => allowed, conversation: { send }, interrupt, close };
    },
  });
  const client = new ClientApp()
    .onNotification("session/update", ({ params }) => { messages.push(params.update); })
    .connect(ndJsonStream(clientWrites.writable, agentWrites.readable));
  const { agent } = client;
  const init = () => agent.request("initialize", { protocolVersion: PROTOCOL_VERSION });
  const open = async () => (await agent.request("session/new", { cwd: workspace, mcpServers: [] })).sessionId;
  const prompt = (sessionId: string, text: string) =>
    agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
  async function end() {
    client.close();
    server.close();
    await server.drained;
  }
  return { messages, send, close, interrupt, entered, agent, init, open, prompt, end, workspace };
}

it("negotiates text only and never accepts editor authority", async () => {
  const f = fixture();
  try {
    await expect(f.open()).rejects.toThrow();
    const response = await f.init();
    expect(response.protocolVersion).toBe(1);
    expect(response.agentCapabilities?.loadSession).not.toBe(true);
    for (const patch of [
      { cwd: f.workspace + "-foreign" },
      { additionalDirectories: [f.workspace] },
      { mcpServers: [{ name: "foreign", command: "unused", args: [], env: [] }] },
    ]) {
      await expect(f.agent.request("session/new", { cwd: f.workspace, mcpServers: [], ...patch })).rejects.toThrow();
    }
    const sessionId = await f.open();
    await expect(f.prompt("unknown", "private")).rejects.toThrow();
    await expect(f.agent.request("session/prompt", {
      sessionId, prompt: [{ type: "image", data: "QQ==", mimeType: "image/png" }],
    })).rejects.toThrow();
    expect(f.send).not.toHaveBeenCalled();
    expect(await f.prompt(sessionId, "hours")).toMatchObject({ stopReason: "end_turn" });
    expect(f.messages).toEqual([{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "display answer" } }]);
    await f.agent.request("session/close", { sessionId });
    await expect(f.prompt(sessionId, "closed")).rejects.toThrow();
    expect(f.close).toHaveBeenCalledOnce();
  } finally { await f.end(); }
});

it("withholds a late reply after revocation and cleans up on disconnect", async () => {
  const f = fixture();
  try {
    await f.init();
    const id = await f.open();
    await expect(f.prompt(id, "private")).rejects.toThrow();
    await expect(f.prompt(id, "again")).rejects.toThrow();
    expect(f.messages).toEqual([]);
    expect(f.send).toHaveBeenCalledOnce();
  } finally { await f.end(); }
  expect(f.close).toHaveBeenCalledOnce();
});

it("cancels the exact admitted receipt without publishing late text", async () => {
  const f = fixture();
  try {
    await f.init();
    const sessionId = await f.open();
    const waiting = f.prompt(sessionId, "long");
    await f.entered;
    await expect(f.prompt(sessionId, "overlap")).rejects.toThrow();
    await f.agent.notify("session/cancel", { sessionId });
    expect(await waiting).toMatchObject({ stopReason: "cancelled" });
    expect(f.interrupt).toHaveBeenCalledExactlyOnceWith("own-receipt");
    expect(f.messages).toEqual([]);
  } finally { await f.end(); }
});

it("drains sessions that finish opening during disconnect", async () => {
  let began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const f = fixture(async signal => {
    began();
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
  });
  await f.init();
  const open = f.open().catch(() => undefined);
  await started;
  await f.end();
  await open;
  expect(f.close).toHaveBeenCalledOnce();
});
