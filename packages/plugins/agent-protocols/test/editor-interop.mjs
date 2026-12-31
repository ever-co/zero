/** 068 FR-006. Use the installed editor SDK against two independent native hosts. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { ClientApp, ndJsonStream } from "@agentclientprotocol/sdk";
import { makeOutput, unwrap } from "@ever-zero/core";
import { makeNativeRuntime, sharedSqliteSessionStore } from "../../runtime-native/dist/index.js";
import { connectNativeEditor } from "../dist/acp.js";

const manifest = fileURLToPath(new URL("../../../../rust/agent/Cargo.toml", import.meta.url));
const workspace = mkdtempSync(join(tmpdir(), "zero-editor-"));
const file = join(workspace, "session.sqlite");
const setup = { cwd: workspace, mcpServers: [] };
let calls = 0;
const question = "Which room? 📘";
const firstAnswer = "The west room.";
const previous = "Previous questions: 1.";

function client(stream) {
  const messages = [];
  const connection = new ClientApp()
    .onNotification("session/update", ({ params }) => { messages.push(params); })
    .connect(stream);
  const { agent } = connection;
  return {
    connection, messages,
    async init() {
      const result = await agent.request("initialize", { protocolVersion: 1 });
      assert.equal(result.agentCapabilities.loadSession, true);
      assert.deepEqual(result.agentCapabilities.sessionCapabilities.resume, {});
    },
    async open() { return (await agent.request("session/new", setup)).sessionId; },
    async load(sessionId) { await agent.request("session/load", { ...setup, sessionId }); },
    async resume(sessionId) { await agent.request("session/resume", { ...setup, sessionId }); },
    async close(sessionId) { await agent.request("session/close", { sessionId }); },
    async ask(sessionId, text) {
      const reply = await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
      assert.equal(reply.stopReason, "end_turn");
    },
    async rejectWorkspace() {
      await assert.rejects(agent.request("session/new", { ...setup, cwd: workspace + "-other" }));
    },
  };
}

async function node(principal, run) {
  const store = await sharedSqliteSessionStore(file);
  const { sessions } = makeNativeRuntime({
    async generate(prompt) {
      calls++;
      if (calls === 2) assert(JSON.stringify(unwrap(prompt)).includes(previous));
      return makeOutput({
        plan: { type: "text", props: { text: calls === 1 ? firstAnswer : "West confirmed." } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      });
    },
    async *stream() { throw new Error("Unexpected inference"); },
  }, { store, scope: () => ({ application: "desk", tenant: "north", principal }) });
  const a = new TransformStream(), b = new TransformStream();
  const server = connectNativeEditor(ndJsonStream(a.writable, b.readable), {
    sessions, workspace, handle: { kind: "in-process" }, authorize: () => true,
  });
  const transport = client(ndJsonStream(b.writable, a.readable));
  try {
    await transport.init();
    return await run(transport);
  } finally {
    transport.connection.close();
    server.close();
    await server.drained;
    store.close();
  }
}

async function rust(run) {
  const child = spawn("cargo", ["run", "--quiet", "--locked", "--manifest-path", manifest,
    "--features", "editor,sqlite", "--example", "editor", "--", file],
    { cwd: workspace, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const finished = once(child, "close");
  const transport = client(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));
  try {
    await transport.init();
    await run(transport);
  } finally {
    child.stdin.end();
    const [exit] = await finished;
    transport.connection.close();
    assert.equal(exit, 0);
  }
}

const chunk = (sessionId, role, text) => ({
  sessionId, update: { sessionUpdate: role + "_message_chunk", content: { type: "text", text } },
});

const id = await node("reader", async peer => {
  const id = await peer.open();
  await peer.ask(id, question);
  assert.deepEqual(peer.messages, [chunk(id, "agent", firstAnswer)]);
  return id; // Drop the transport without an explicit close.
});
await node("other", async peer => {
  await assert.rejects(peer.load(id));
  await assert.rejects(peer.resume(id));
  assert.deepEqual(peer.messages, []);
});
const history = [chunk(id, "user", question), chunk(id, "agent", firstAnswer)];
await rust(async peer => {
  await peer.rejectWorkspace();
  await peer.load(id);
  assert.deepEqual(peer.messages, history);
  await peer.close(id);
  await peer.close(id);
  await peer.resume(id);
  assert.deepEqual(peer.messages, history);
  await peer.ask(id, "Earlier?");
  assert.deepEqual(peer.messages.at(-1), chunk(id, "agent", previous));
  await peer.close(id);
});
history.push(chunk(id, "user", "Earlier?"), chunk(id, "agent", previous));
await node("reader", async peer => {
  await peer.load(id);
  assert.deepEqual(peer.messages, history);
  await peer.ask(id, "Confirm");
  assert.deepEqual(peer.messages.at(-1), chunk(id, "agent", "West confirmed."));
});
await rust(async peer => {
  await peer.resume(id);
  assert.deepEqual(peer.messages, []);
  await peer.ask(id, "Last");
  assert.deepEqual(peer.messages, [chunk(id, "agent", "Previous questions: 3.")]);
});
assert.equal(calls, 2);
console.log("Restored an editor session across Node, Rust, Node and Rust with four prompts and no extra submissions.");
