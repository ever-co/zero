/** 068 FR-008. Two independent tasks may share a connection policy, never a result. */
import assert from "node:assert/strict";
import { it } from "vitest";
import { unwrap } from "@ever-zero/core";
import { connectTaskPeer, type TaskRequest, type TaskStreamRequest } from "../src/index.js";

const endpoint = "https://desk.example/remote";
const start = { action: "start", messageId: "one", text: "Which shelf?" } as const;
const working = { state: "TASK_STATE_WORKING" };
const task = { task: { id: "work", contextId: "desk", status: working, history: ["secret"] } };
const ids = { taskId: "work", contextId: "desk" };
const question = { statusUpdate: { ...ids, status: {
  state: "TASK_STATE_INPUT_REQUIRED", message: { parts: [{ text: "Which room?" }] },
} } };
const done = { statusUpdate: { ...ids, status: { state: "TASK_STATE_COMPLETED" } } };
const part = (text: string, extra = {}) => ({ artifactUpdate: {
  ...ids, artifact: { artifactId: "one", parts: [{ text }] }, ...extra,
} });

async function fixture(enabled = true, advertised = true) {
  const credentialCalls: string[] = [];
  const operations: { method: string; params: Record<string, unknown> }[] = [];
  const calls: TaskRequest[] = [];
  const config = {
    principal: "reader", grant: true, closed: 0, stall: false, split: false,
    frames: [task, part("Approved"), done] as unknown[],
    rpc: (id: string, result: unknown) => ({ id, jsonrpc: "2.0", result }),
  };
  const peer = await connectTaskPeer({
    endpoint, streaming: enabled,
    async authorize(_, input) {
      calls.push(input);
      if (!config.grant) return;
      return { application: "desk", tenant: "north", principal: config.principal,
        credential: async () => { credentialCalls.push(config.principal); return "fixture"; } };
    },
    async fetch(_, options) {
      const headers = new Headers(options?.headers);
      if (options?.method !== "POST") {
        assert(!headers.has("authorization"));
        return Response.json({ capabilities: { streaming: advertised },
          supportedInterfaces: [{ url: endpoint, protocolBinding: "JSONRPC", protocolVersion: "1.0" }] });
      }
      assert.equal(headers.get("authorization"), "Bearer fixture");
      assert.equal(headers.get("accept"), "text/event-stream");
      assert.equal(headers.get("a2a-version"), "1.0");
      assert.equal(options.redirect, "error");
      const rpc = JSON.parse(String(options.body));
      operations.push(rpc);
      const data = config.frames.map(result =>
        ": heartbeat\r\nid: ignored\r\ndata: " +
        JSON.stringify(config.rpc(rpc.id, result)).replace(',"result":', ',\r\ndata: "result":') + "\r\n\r\n",
      ).join("");
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          const bytes = new TextEncoder().encode(data);
          if (config.split) for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
          else controller.enqueue(bytes);
          if (!config.stall) controller.close();
        },
        cancel() { config.closed++; },
      }), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
    },
  });
  const read = async (input: TaskStreamRequest = start, signal?: AbortSignal) => {
    const updates = [];
    for await (const update of peer.stream!(input, signal)) updates.push(update);
    return updates;
  };
  return { peer, config, calls, credentialCalls, operations, read };
}

it("negotiates streaming separately and discloses only the settled text", async () => {
  assert.equal((await fixture(false)).peer.stream, undefined);
  assert.equal((await fixture(true, false)).peer.stream, undefined);
  const { config, operations, calls, read } = await fixture();
  config.split = true;
  config.frames = [task, part("incorrect"), part("📘"), part(" ", { append: true }),
    part("West", { append: true, lastChunk: true }), done];
  const result = await read();
  assert.deepEqual(result.map(r => r.status), ["working", "completed"]);
  assert(!JSON.stringify(result).includes("secret"));
  assert.equal(unwrap(result[1]!.text!), "📘 West");
  assert.equal(operations[0]?.method, "SendStreamingMessage");
  assert.equal(calls.filter(c => c.action === "get").length, 2);
});

it("resumes through a question and binds the reader, endpoint and task", async () => {
  const { config, operations, credentialCalls, read } = await fixture();
  config.frames = [task, question];
  const paused = (await read()).at(-1)!;
  assert.equal(unwrap(paused.text!), "Which room?");
  const watch = { action: "subscribe", task: paused.ref } as const;
  config.frames = [task, question, part("West"), done];
  assert.deepEqual((await read(watch)).map(t => t.status), ["working", "input", "completed"]);
  assert.equal(operations[1]?.method, "SubscribeToTask");
  assert.deepEqual(operations[1]?.params, { id: "work" });
  config.principal = "other";
  await assert.rejects(read(watch), { code: "denied" });
  assert.equal(credentialCalls.length, 2);
});

it("rejects foreign frames, malformed order, oversized text and EOF without retry", async () => {
  const { config, operations, read } = await fixture();
  const invalid = [
    [done], [task, task], [task, { ...part("text"), ...done }],
    [task, { statusUpdate: { ...done.statusUpdate, taskId: "other" } }],
    [task, { artifactUpdate: { ...part("hidden").artifactUpdate, contextId: "other" } }, done],
    [task, part("missing base", { append: true }), done],
    [task, part("last", { lastChunk: true }), part("again", { append: true }), done],
    [task, part("€".repeat(5500)), done], [task, part("unfinished")],
  ];
  for (const frames of invalid) {
    config.frames = frames;
    await assert.rejects(read(), /^ProtocolError: Agent protocol failed \((invalid|unavailable)\)\.$/);
  }
  config.rpc = (_, result) => ({ id: "other", result, jsonrpc: "2.0" });
  config.frames = [task];
  await assert.rejects(read(), { code: "invalid" });
  assert.equal(operations.length, invalid.length + 1);
});

it("hides private status messages and partial artifacts on failure", async () => {
  const { config, read } = await fixture();
  config.frames = [task, part("secret"), { statusUpdate: { ...ids,
    status: { state: "TASK_STATE_FAILED", message: { parts: [{ text: "secret" }] } } } }];
  const states = await read();
  assert.equal(states.at(-1)?.status, "failed");
  assert(!JSON.stringify(states).includes("secret"));
});

it("fences late results and releases the reader on revocation, abort and early return", async () => {
  for (const stop of ["revoke", "cancel", "break"]) {
    const { config, operations, peer } = await fixture();
    config.stall = true;
    if (stop === "cancel") config.frames = [task];
    const controller = new AbortController();
    const iter = peer.stream!(start, controller.signal)[Symbol.asyncIterator]();
    assert.equal((await iter.next()).value.status, "working");
    if (stop === "break") await iter.return!();
    else {
      config.grant = stop !== "revoke";
      const pending = iter.next();
      if (stop === "cancel") controller.abort();
      await assert.rejects(pending, { code: stop === "cancel" ? "aborted" : "denied" });
    }
    assert.equal(config.closed, 1);
    assert.equal(operations.length, 1);
  }
});

it("waits for the new state when a streaming answer begins with the previous question", async () => {
  const { config, read, operations } = await fixture();
  config.frames = [task, question];
  const ref = (await read()).at(-1)!.ref;
  const answer = { action: "answer", messageId: "two", task: ref, text: "West" } as const;
  const previous = { task: { ...task.task, status: question.statusUpdate.status } };
  config.frames = [previous, part("West"), done];
  const turns = await read(answer);
  assert.deepEqual(turns.map(t => t.status), ["completed"]);
  assert.equal(unwrap(turns[0]!.text!), "West");
  assert.deepEqual(operations[1]!.params.message, {
    role: "ROLE_USER", messageId: "two", ...ids, parts: [{ text: "West" }],
  });
  config.frames = [previous];
  await assert.rejects(read({ ...answer, messageId: "three" }), { code: "unavailable" });
  assert.equal(operations.length, 3);
});
