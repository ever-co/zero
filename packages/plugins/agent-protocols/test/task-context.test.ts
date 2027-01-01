/** 068 FR-009. History and new tasks require a separate host grant. */
import assert from "node:assert/strict";
import { it } from "vitest";
import { connectTaskPeer, type TaskContextRequest } from "../src/index.js";

const endpoint = "https://desk.example/agent";
const start = { action: "start" as const, text: "First room", messageId: "first" };
const follow = { text: "Second room", messageId: "second" };
const remote = (id: string, contextId = "library") => ({
  id, contextId, status: { state: "TASK_STATE_COMPLETED", message: { parts: [{ text: "internal" }] } },
  artifacts: [{ parts: [{ text: "private" }] }], history: ["unpublished"],
});

async function fixture(optional = true) {
  const calls: TaskContextRequest[] = [];
  const posts: { method: string; params: Record<string, unknown> }[] = [];
  const host = {
    allowed: true, principal: "reader", credentials: 0, hidden: "", onRead: () => {},
    created: remote("two"), tasks: [remote("two"), remote("one")],
    token: "internal cursor", pageSize: 2,
  };
  const connect = () => connectTaskPeer({
    endpoint,
    ...(optional && {
      async allowContext(_: string, input: TaskContextRequest) {
        assert(Object.isFrozen(input) && Object.isFrozen(input.task));
        calls.push(input);
        return host.allowed;
      },
    }),
    async authorize(_, input) {
      if ("task" in input && host.hidden === input.task.id) return;
      return { application: "desk", tenant: "north", principal: host.principal,
        credential: async () => { host.credentials++; return "fixture"; } };
    },
    async fetch(_, options) {
      if (options?.method !== "POST") return Response.json({
        supportedInterfaces: [{ url: endpoint, protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
      });
      const rpc = JSON.parse(String(options.body));
      posts.push(rpc);
      const result = rpc.method === "ListTasks"
        ? { tasks: host.tasks, nextPageToken: host.token, totalSize: 3, pageSize: host.pageSize }
        : { task: rpc.params.message.contextId ? host.created : remote("one") };
      host.onRead();
      return Response.json({ jsonrpc: "2.0", id: rpc.id, result });
    },
  });
  const peer = await connect();
  const task = (await peer.request({ ...start, returnImmediately: true })).ref;
  return { host, peer, connect, task, posts, calls };
}

it("asks a new question in a context without answering the previous turn", async () => {
  const { task, peer, posts, calls } = await fixture();
  const created = await peer.context!.follow({ ...follow, task, returnImmediately: true });
  assert.equal(created.ref.context, task.context);
  assert.equal(created.ref.id, "two");
  assert.deepEqual(posts[0]!.params.configuration, { historyLength: 0, returnImmediately: true });
  assert.deepEqual(posts[1]!.params, {
    message: { messageId: "second", contextId: "library", role: "ROLE_USER", parts: [{ text: "Second room" }] },
    configuration: { historyLength: 0, returnImmediately: true },
  });
  assert(calls.every(request => request.action === "follow" && request.text === follow.text));
});

it("requires a separate grant and read access before resolving a credential", async () => {
  assert.equal((await fixture(false)).peer.context, undefined);
  const { task, peer, host, posts } = await fixture();
  host.allowed = false;
  await assert.rejects(peer.context!.list({ task }), { code: "denied" });
  await assert.rejects(peer.context!.follow({ task, ...follow }), { code: "denied" });
  host.allowed = true;
  host.hidden = task.id;
  await assert.rejects(peer.context!.follow({ task, ...follow }), { code: "denied" });
  assert.equal(posts.length, 1);
  assert.equal(host.credentials, 1);
});

it("keeps cursors and answer content out of the list and rechecks every page", async () => {
  const { task, host, connect, posts } = await fixture();
  const context = (await connect()).context!;
  const page = await context.list({ task, pageSize: 2, status: "completed" });
  assert.deepEqual(page.tasks.map(t => t.ref.id), ["two", "one"]);
  assert(!/private|internal|unpublished/.test(JSON.stringify(page)));
  assert.deepEqual(posts[1]!.params, {
    contextId: "library", status: "TASK_STATE_COMPLETED", pageSize: 2, historyLength: 0, includeArtifacts: false,
  });
  assert(page.next);
  host.principal = "other";
  await assert.rejects(page.next(), { code: "denied" });
  assert.equal(host.credentials, 2);
  host.principal = "reader";
  host.tasks = [remote("older")];
  const token = host.token;
  host.token = "";
  const last = await page.next();
  assert.equal(last.next, undefined);
  assert.deepEqual(posts[2]!.params, { ...posts[1]!.params, pageToken: token });
  assert.equal(host.credentials, 3);
});

it("rejects a partial grant, cross-context results and revocation during dispatch", async () => {
  const { task, peer, host } = await fixture();
  const read = () => peer.context!.list({ task, pageSize: 2 });
  host.hidden = "two";
  await assert.rejects(read(), { code: "denied" });
  host.hidden = "";
  host.tasks = [remote("one"), remote("two", "other")];
  await assert.rejects(read(), { code: "invalid" });
  host.tasks = [remote("two"), remote("two")];
  await assert.rejects(read(), { code: "invalid" });
  host.tasks = [remote("one")];
  host.onRead = () => { host.allowed = false; };
  await assert.rejects(read(), { code: "denied" });
});

it("rejects cursor cycles, invalid filters, stale handles and task substitution", async () => {
  const { task, peer, host, posts } = await fixture();
  const context = peer.context!;
  for (const pageSize of [0, -1, 1.5, 101]) await assert.rejects(context.list({ task, pageSize }), { code: "invalid" });
  await assert.rejects(context.list({ task: { ...task, context: "other" } }), { code: "denied" });
  assert.equal(posts.length, 1);
  await assert.rejects(context.list({ task, status: "working", pageSize: 2 }), { code: "invalid" });
  const page = await context.list({ task, pageSize: 2 });
  await assert.rejects(page.next!(), { code: "invalid" });
  for (const item of [remote("one"), remote("two", "other")]) {
    host.created = item;
    await assert.rejects(context.follow({ ...follow, task }), { code: "invalid" });
  }
});
