/** 068 FR-006 and FR-007. Use the installed editor SDK against two independent native hosts. */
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

function client(stream, interactive) {
  const messages = [], requested = [];
  let decide;
  function respond({ params }) {
    requested.push(params);
    return decide(params);
  }
  const connection = new ClientApp()
    .onRequest("session/request_permission", respond)
    .onRequest("elicitation/create", respond)
    .onNotification("session/update", ({ params }) => { messages.push(params); })
    .connect(stream);
  const { agent } = connection;
  return {
    connection, messages, requested, agent,
    decide(fn) { decide = fn; },
    async init() {
      const result = await agent.request("initialize", {
        protocolVersion: 1, ...(interactive === "form" && { clientCapabilities: { elicitation: { form: {} } } }),
      });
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

const interactions = {
  id: "library-v1", ttlMs: 90_000,
  request({ message }) {
    switch (message) {
      case "review": return { kind: "approval", prompt: "Review the index?" };
      case "revoke": return { kind: "approval", prompt: "Withdraw permission?" };
      case "choose": return { kind: "question", prompt: "Which shelf?",
        choices: ["East", "West"].map(label => ({ id: "private-" + label, label })) };
      case "write": return { kind: "question", prompt: "Book title?" };
      case "account": return { kind: "sign-in", prompt: "Sign in", connection: "library" };
      case "budget": return { kind: "budget", prompt: "Raise budget?", maxTokens: 10 };
      default: return null;
    }
  },
  validate({ answer }) {
    return ["approve", "private-East", "private-West"].includes(answer.optionId) || answer.text === "Atlas";
  },
};
let interactiveCalls = 0;
async function node(principal, run, interactive) {
  const store = await sharedSqliteSessionStore(file);
  const { sessions } = makeNativeRuntime({
    async generate(prompt) {
      let text;
      const data = JSON.stringify(unwrap(prompt));
      if (interactive) {
        interactiveCalls++;
        text = data.includes("West") ? "West" : data.includes("Atlas") ? "Atlas" : "Approved";
      } else {
        calls++;
        if (calls === 2) assert(data.includes(previous));
        text = calls === 1 ? firstAnswer : "West confirmed.";
      }
      return makeOutput({
        plan: { type: "text", props: { text } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      });
    },
    async *stream() { throw new Error("Unexpected inference"); },
  }, { store, ...(interactive && { interactions }), scope: () => ({ application: "desk", tenant: "north", principal }) });
  const a = new TransformStream(), b = new TransformStream();
  const server = connectNativeEditor(ndJsonStream(a.writable, b.readable), {
    sessions, workspace, handle: { kind: "in-process" }, authorize: () => true,
    ...(interactive && { authorizeInput: ({ prompt, phase }) =>
      ["Review the index?", "Which shelf?", "Book title?"].includes(prompt) ||
        (prompt === "Withdraw permission?" && phase === "display") }),
  });
  const transport = client(ndJsonStream(b.writable, a.readable), interactive);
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

async function rust(run, interactive) {
  const child = spawn("cargo", ["run", "--quiet", "--locked", "--manifest-path", manifest,
    "--features", "editor,sqlite", "--example", "editor", "--", file, ...(interactive ? ["--input-demo"] : [])],
    { cwd: workspace, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const finished = once(child, "close");
  const transport = client(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)), interactive);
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


const selected = optionId => ({ outcome: { outcome: "selected", optionId } });
const accepted = answer => ({ action: "accept", content: { answer } });
const submit = (peer, sessionId, text) =>
  peer.agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] });

async function scenario(peer, text, response, expected) {
  const id = await peer.open();
  const start = peer.requested.length;
  const count = peer.messages.length;
  peer.decide(() => response);
  const result = await submit(peer, id, text).catch(error => {
    throw new Error("Editor prompt failed for " + text, { cause: error });
  });
  assert.equal(result.stopReason, expected ? "end_turn" : "refusal", text);
  assert.deepEqual(peer.messages.slice(count), expected ? [chunk(id, "agent", expected)] : []);
  await peer.close(id);
  await peer.resume(id); // A rejected input must not strand the thread in a busy state.
  await peer.close(id);
  assert.equal(peer.requested.length, start + Number(Boolean(response)), text);
  if (!response) return;
  const request = peer.requested[start];
  assert.equal(request.sessionId, id);
  assert(!JSON.stringify(request).includes("private-"));
  return request;
}

async function verifyInput(peer) {
  const approval = await scenario(peer, "review", selected("once"), "Approved");
  assert.equal(approval.toolCall.title, "Review the index?");
  assert.deepEqual(approval.options.map(o => [o.kind, o.optionId]),
    [["allow_once", "once"], ["reject_once", "stop"]]);
  await scenario(peer, "review", selected("stop"));
  await scenario(peer, "review", selected("always"));
  await scenario(peer, "revoke", selected("once"));
  await scenario(peer, "account");
  await scenario(peer, "budget");
  const question = await scenario(peer, "choose", accepted("1"), "West");
  assert.equal(question.mode, "form");
  assert.deepEqual(question.requestedSchema.properties.answer.oneOf,
    [{ const: "0", title: "East" }, { const: "1", title: "West" }]);
  await scenario(peer, "choose", accepted("private-West"));
  await scenario(peer, "choose", { action: "decline" });
  await scenario(peer, "write", accepted("Denied by the host"));
  await scenario(peer, "write", { action: "accept", content: { answer: "Atlas", other: true } });

  const entered = Promise.withResolvers(), late = Promise.withResolvers();
  const id = await peer.open();
  peer.decide(() => { entered.resolve(); return late.promise; });
  const count = peer.messages.length;
  const waiting = submit(peer, id, "review");
  await Promise.race([entered.promise, waiting.then(() => assert.fail("Expected editor input"))]);
  await peer.agent.notify("session/cancel", { sessionId: id });
  try {
    assert.equal((await waiting).stopReason, "cancelled");
  } finally {
    late.resolve(selected("once"));
  }
  await peer.close(id);
  const title = await scenario(peer, "write", accepted("Atlas"), "Atlas");
  assert.equal(title.requestedSchema.properties.answer.maxLength, 4096);
  assert.equal(peer.messages.length, count + 1);
}
async function withoutForms(peer) {
  await scenario(peer, "write");
  await scenario(peer, "review", selected("once"), "Approved");
}
await node("reader", verifyInput, "form");
await rust(verifyInput, "form");
await node("reader", withoutForms, "permissions");
await rust(withoutForms, "permissions");
assert.equal(interactiveCalls, 4);
console.log("Verified private editor questions, one-time permissions, refusals and cancellation on both native hosts.");
