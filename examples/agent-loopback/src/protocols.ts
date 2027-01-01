/** 068 FR-001–003. Real loopback services using ephemeral principals. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { unwrap } from "@ever-zero/core";
import { connectTaskPeer } from "@ever-zero/plugin-agent-protocols";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const origin = "http://127.0.0.1:43117";

async function tools(token: string, reader: boolean) {
  const client = new Client({ name: "private-desk", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("/desk/tools", origin), {
    requestInit: { headers: { authorization: "Bearer " + token }, redirect: "error" },
  });
  try {
    await client.connect(transport);
    const list = await client.listTools();
    assert.deepEqual(list.tools.map(t => t.name), reader ? ["hours"] : []);
    if (reader) {
      const result = await client.callTool({ name: "hours", arguments: { room: "reading" } });
      assert(!result.isError);
      assert(JSON.stringify(result.content).includes("09:00"));
      const resources = await client.listResources();
      const uri = "skill://library-hours/SKILL.md";
      assert(resources.resources.some(r => r.uri === uri));
      const skill = await client.readResource({ uri });
      assert(JSON.stringify(skill.contents).includes("opening time in local time"));
    } else {
      const denied = await client.callTool({ name: "hours", arguments: { room: "reading" } })
        .then(result => result.isError === true, () => true);
      assert(denied);
    }
  } finally { await client.close(); }
}

export async function verifyProtocols(credential: (subject: string) => string) {
  const anonymous = await fetch(origin + "/desk/tools", {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(anonymous.status, 401);
  await anonymous.body?.cancel();
  await tools(credential("reader"), true);
  await tools(credential("guest"), false);
  console.log("Published one scoped tool and a public skill over authenticated MCP.");

  let principal = "reader";
  const connect = () => connectTaskPeer({
    async allowContext() { return principal === "reader"; },
    endpoint: origin + "/desk/tasks", loopback: true, streaming: true, timeoutMs: 45_000,
    async authorize() {
      const owner = principal;
      return {
        application: "desk", tenant: "local", principal: owner,
        credential: async () => credential(owner),
      };
    },
  });
  const peer = await connect();
  const start = (text: string) => peer.request({ action: "start", messageId: randomUUID(), text });
  const task = await start("Check the reading room");
  assert.equal(task.status, "completed");
  assert.equal(unwrap(task.text!), "The reading room opens at nine.");
  const recovered = await peer.request({ action: "get", task: task.ref });
  assert.deepEqual(recovered, task);
  principal = "guest";
  await assert.rejects(peer.request({ action: "get", task: task.ref }), { code: "denied" });
  // Exercise the receiving server's membership check independently of our local binding.
  const guest = await fetch(origin + "/desk/tasks", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: {
      "content-type": "application/json", "a2a-version": "1.0", authorization: "Bearer " + credential("guest"),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "GetTask", params: { id: task.ref.id } }),
  });
  const denied = await guest.json() as { error?: { code: number }; result?: unknown };
  assert(denied.error && !denied.result);
  assert(!JSON.stringify(denied).includes("opens at nine"));
  principal = "reader";
  const waiting = await start("choose-library");
  assert.equal(waiting.status, "input");
  assert(unwrap(waiting.text!).includes("Which library?"));
  const answered = await peer.request({
    action: "answer", task: waiting.ref, messageId: randomUUID(), text: "Central",
  });
  assert.equal(answered.status, "completed");
  assert.equal(unwrap(answered.text!), "Central selected.");
  const cancelled = await peer.request({ action: "cancel", task: (await start("choose-library")).ref });
  assert.equal(cancelled.status, "cancelled");
  console.log("Verified private A2A discovery, remote tasks, recovery, input and cancellation.");

  assert(peer.stream);
  const live = (text: string) => peer.stream!({ action: "start", messageId: randomUUID(), text });
  const updates = [];
  for await (const item of live("Check the reading room")) updates.push(item);
  const settled = updates.at(-1)!;
  assert.equal(settled.status, "completed");
  assert.equal(unwrap(settled.text!), "The reading room opens at nine.");
  assert.deepEqual(settled, await peer.request({ action: "get", task: settled.ref }));

  const prompts = [];
  for await (const item of live("choose-library")) prompts.push(item);
  const paused = prompts.at(-1)!;
  assert.equal(paused.status, "input");
  assert(unwrap(paused.text!).includes("Which library?"));
  let confirmed = false;
  const states = [];
  for await (const item of peer.stream({ action: "subscribe", task: paused.ref })) {
    assert.deepEqual(item.ref, paused.ref);
    states.push(item);
    if (item.status === "input") {
      assert(!confirmed);
      confirmed = true;
      const response = await peer.request({
        action: "answer", task: item.ref, messageId: randomUUID(), text: "Central",
      });
      assert.equal(response.status, "completed");
    }
  }
  assert(confirmed);
  assert.equal(states.at(-1)?.status, "completed");
  assert.equal(unwrap(states.at(-1)!.text!), "Central selected.");
  assert(peer.context);
  if (process.env.EVER_ZERO_TEST_RUST_PEER === "1") {
    const { verifyRustPeer } = await import("./rust-peer.js");
    const shared = await start("Check the reading room");
    await verifyRustPeer(peer, shared.ref, () => credential("reader"));
  }
  const follow = await peer.context.follow({
    task: settled.ref, messageId: randomUUID(), text: "When does the garden close?", returnImmediately: true,
  });
  assert.equal(follow.ref.context, settled.ref.context);
  assert.notEqual(follow.ref.id, settled.ref.id);
  const restored = await connect();
  assert(restored.context);
  const deadline = AbortSignal.timeout(15_000);
  let current = follow;
  while (current.status === "working" || current.status === "queued") {
    await new Promise(resolve => setTimeout(resolve, 100));
    current = await restored.request({ action: "get", task: follow.ref }, deadline);
  }
  assert.equal(current.status, "completed");
  assert.equal(unwrap(current.text!), "The garden closes at sunset.");
  const page = await restored.context.list({ task: settled.ref, status: "completed", pageSize: 1 });
  assert.deepEqual(page.tasks, [{ ref: follow.ref, status: "completed" }]);
  assert(page.next);
  const older = await page.next();
  assert.deepEqual(older.tasks, [{ ref: settled.ref, status: "completed" }]);
  assert.equal(older.next, undefined);
  assert.deepEqual(await restored.request({ action: "get", task: settled.ref }), settled);
  console.log("Verified private follow-up, nonblocking admission and two context pages on a fresh worker.");

  const next = await start("choose-library");
  assert.equal(next.status, "input");
  const replyStream = peer.stream({
    action: "answer", task: next.ref, messageId: randomUUID(), text: "Central",
  });
  const replyStates = [];
  for await (const item of replyStream) {
    assert.equal(item.ref.id, next.ref.id);
    assert.notEqual(item.status, "input");
    replyStates.push(item);
  }
  assert.equal(replyStates.at(-1)?.status, "completed");
  assert.equal(unwrap(replyStates.at(-1)!.text!), "Central selected.");
  console.log("Verified a live remote answer, streaming continuation and a separate subscription through human input.");
}
