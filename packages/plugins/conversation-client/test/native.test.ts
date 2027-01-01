/** 067 FR-002–004. A browser request adapter over actual authorized native sessions. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { makeOutput, type ConversationControls } from "@ever-zero/core";
import { createConversationEndpoint, createMemoryActionLedger } from "@ever-zero/runtime";
import { memoryRecords } from "@ever-zero/runtime-native/records";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { actionTransport, createConversationStore } from "../src/index.js";

const origin = "https://library.test";
const url = origin + "/ask";
const operation = "op-1";

async function setup(pause = false, steering = false) {
  const store = memorySessionStore();
  const work = Promise.withResolvers<void>();
  let attempts = 0;
  const generate = vi.fn(async () => {
    const attempt = ++attempts;
    if (pause && attempt === 1) await work.promise;
    return makeOutput({
      plan: { type: "text", props: { text: attempt === 1 ? "done" : "revised" } },
      schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
    });
  });
  const runtime = makeNativeRuntime({ generate, async *stream() {} }, {
    store, scope: () => ({ application: "app", principal: "reader", tenant: "org" }),
    steering: steering ? { id: "reader-v1", repeatable: true, authorize: () => true } : undefined,
    interactions: pause ? undefined : {
      id: "v1", ttlMs: 30000,
      request: () => ({ kind: "approval", prompt: "Submit to assistant?" }),
      validate: () => true,
    },
  });
  const handle = { kind: "in-process" } as const;
  const session = await runtime.sessions.openSession(handle);
  const receipts = new Map<string, string>();
  const access = { actor: "reader", csrf: "verified", origin, grants: ["ask", "ask.view", "ask.respond", "ask.cancel"] };
  const shared = { value: false };
  const extraRead = vi.fn();
  const mode: { read: "single" | "legacy" | "foreign" } = { read: "single" };
  const records = memoryRecords();
  const report = (turnId: string) => session.conversation.data({
    records, kind: "report", turnId, validate: () => true,
    authorize: request => request.action === "write" || access.grants.includes("read-report"),
  });
  const endpoint = createConversationEndpoint({
    card: { id: "index", reader: (_, turnId) => report(turnId) },
    url, binding: "desk", action: "ask", steering, ledger: createMemoryActionLedger(),
    authenticate: () => ({ tenantId: "org", principalId: access.actor, grants: access.grants }),
    verifyCsrf: token => token === "verified",
    audit() {}, invalidateControl() {}, invalidate() {},
    accepted(actor, id) { receipts.set(actor.principalId + "/" + actor.idempotencyKey, id); },
    async receipts(actor, op) {
      const id = receipts.get(actor.principalId + "/" + op);
      return id ? [id] : undefined;
    },
    continued() { throw new Error("Native continuations retain their receipt"); },
    async resolve(actor): Promise<ConversationControls | undefined> {
      if (actor.principalId !== "reader") return;
      const { conversation } = await runtime.sessions.resumeSession(handle, session.id);
      if (!shared.value) return { ...conversation,
        async inspect(signal, options) {
          const snapshot = await conversation.inspect!(signal, mode.read === "legacy" ? undefined : options);
          if (mode.read === "foreign" && snapshot.observation) {
            return { ...snapshot, observation: { ...snapshot.observation, receipt: "other" } };
          }
          return snapshot;
        },
        async recover(...args) { extraRead(); return conversation.recover!(...args); },
        async progress(...args) { extraRead(); return conversation.progress!(...args); },
      };
      return { ...conversation, async inspect() {
        const view = await conversation.inspect!();
        return { ...view, turns: view.turns.map(t => ({ ...t, receipts: [...t.receipts, "second"] })) };
      } };
    },
  });
  const transport = actionTransport({
    url, csrf: () => access.csrf, controls: ["view", "respond", "cancel", "steer", "card"],
    async fetch(request) {
      request.headers.set("origin", access.origin);
      const response = await endpoint(request);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      return response;
    },
  });
  const open = () => createConversationStore(transport, { pollMs: 100 });
  return { report, endpoint, access, work, store, session, receipts, transport, open, generate, shared, extraRead, mode };
}

it("resumes a single private approval with a fresh store, refuses stale input and rechecks every grant", async () => {
  const { open, transport, access, receipts, session, store, generate, extraRead } = await setup();
  const first = open();
  await first.send("private question", operation);
  expect(first.getSnapshot().status).toBe("awaiting-input");
  first.dispose();
  const next = open();
  access.actor = "other";
  await next.resume(operation);
  expect(next.getSnapshot().status).toBe("missing");
  access.actor = "reader";
  access.csrf = "other";
  await next.resume(operation);
  expect(next.getSnapshot().status).toBe("denied");
  access.csrf = "verified";
  access.origin = "https://different.test";
  await next.resume(operation);
  expect(next.getSnapshot().status).toBe("denied");
  access.origin = origin;
  await next.resume(operation);
  const state = next.getSnapshot();
  if (state.status !== "awaiting-input") throw new Error("Missing approval");
  expect(state.prompts[0]?.kind).toBe("approval");
  expect(JSON.stringify(state)).not.toContain(receipts.get("reader/" + operation)!);
  const answer = { interactionId: state.prompts[0]!.id, optionId: "approve" };
  const signal = AbortSignal.timeout(10000);
  await expect(transport.respond!(operation, { ...answer, optionId: "invalid" }, "bogus", signal))
    .rejects.toMatchObject({ code: "conflict" });
  access.grants = ["ask", "ask.view"];
  await next.respond(answer, "decision");
  expect(next.getSnapshot().status).toBe("denied");
  expect(generate).not.toHaveBeenCalled();
  access.grants.push("ask.respond");
  await next.resume(operation);
  await next.respond(answer, "decision");
  expect(next.getSnapshot()).toEqual({ operation, status: "completed", text: "done" });
  expect(extraRead).not.toHaveBeenCalled();
  expect((await transport.respond!(operation, answer, "decision", signal)).status).toBe("completed");
  await expect(transport.respond!(operation, answer, "new", signal)).rejects.toMatchObject({ code: "conflict" });
  access.grants = [];
  await expect(transport.respond!(operation, answer, "decision", signal)).rejects.toMatchObject({ code: "denied" });
  expect(generate).toHaveBeenCalledOnce();
  expect((await session.conversation.inspect!()).turns).toHaveLength(1);
  next.dispose();
  store.close();
});

it("detaches without interruption and cancels only a separately authorized exclusive running turn", async () => {
  const { open, transport, shared, work, generate, session, store } = await setup(true);
  const client = open();
  try {
    const sending = client.send("hello", operation);
    await vi.waitFor(() => expect(client.getSnapshot().status).toBe("running"), { timeout: 5000 });
    client.detach();
    await sending;
    expect((await session.conversation.inspect!()).turns[0]?.status).toBe("running");
    shared.value = true;
    const signal = AbortSignal.timeout(10000);
    await expect(transport.cancel!(operation, "bad", signal)).rejects.toMatchObject({ code: "conflict" });
    expect((await transport.view!(operation, signal)).status).toBe("missing");
    shared.value = false;
    const other = open();
    const resuming = other.resume(operation);
    await vi.waitFor(() => expect(other.getSnapshot().status).toBe("running"), { timeout: 5000 });
    await other.cancel("stop");
    await resuming;
    expect(other.getSnapshot().status).toBe("cancelled");
    expect(generate).toHaveBeenCalledOnce();
    other.dispose();
  } finally {
    work.resolve();
    client.dispose();
    await Promise.resolve();
    store.close();
  }
});

it("corrects a private question through its original operation and never exposes the two receipts", async () => {
  const { open, transport, shared, work, generate, access, session, store } = await setup(true, true);
  const client = open(), reopened = open();
  try {
    const first = client.send("books", operation);
    const signal = AbortSignal.timeout(15000);
    const edit = (key = "edit", message = "fiction") => transport.steer!(operation, message, key, signal);
    await vi.waitFor(() => expect(client.getSnapshot()).toMatchObject({
      status: "running", canSteer: true, operation,
    }), { timeout: 5000 });
    await expect(edit()).rejects.toMatchObject({ code: "denied" });
    access.grants.push("ask.steer");
    await expect(edit(operation)).rejects.toMatchObject({ code: "conflict" });
    access.actor = "stranger";
    await expect(edit("other")).rejects.toMatchObject({ code: "denied" });
    access.actor = "reader";
    shared.value = true;
    await expect(edit("foreign")).rejects.toMatchObject({ code: "conflict" });
    shared.value = false;
    await client.steer!("fiction", "edit");
    await first;
    expect(client.getSnapshot()).toEqual({ operation, status: "completed", text: "revised" });
    work.resolve();
    await reopened.resume(operation);
    expect(reopened.getSnapshot()).toEqual(client.getSnapshot());
    expect(await edit()).toEqual({ status: "completed", text: "revised" });
    await expect(edit("edit", "new")).rejects.toMatchObject({ code: "conflict" });
    await expect(edit("stale")).rejects.toMatchObject({ code: "conflict" });
    await expect(client.steer!("late")).rejects.toMatchObject({ code: "conflict" });
    access.grants.pop();
    await expect(edit()).rejects.toMatchObject({ code: "denied" });
    expect(await transport.view!("edit", signal)).toEqual({ status: "missing" });
    await expect(transport.cancel!("edit", "stop", signal)).rejects.toMatchObject({ code: "denied" });
    shared.value = true;
    expect(await transport.view!(operation, signal)).toEqual({ status: "missing" });
    const { turns } = await session.conversation.inspect!();
    expect(turns).toHaveLength(1);
    expect(turns[0]?.message).toBe("books\nfiction");
    expect(turns[0]?.receipts).toHaveLength(2);
    expect(generate).toHaveBeenCalledTimes(2);
  } finally {
    work.resolve();
    client.dispose();
    reopened.dispose();
    store.close();
  }
}, 20000);

it("does not offer corrections for an ordinary client or an unmounted control", async () => {
  const client = createConversationStore(actionTransport({ url, csrf: () => "token", controls: ["steer"] }));
  expect(client.steer).toBeUndefined();
  client.dispose();
  const { open, work, store } = await setup(true);
  const ordinary = open();
  try {
    const sent = ordinary.send("books", operation);
    await vi.waitFor(() => expect(ordinary.getSnapshot().status).toBe("running"), { timeout: 5000 });
    await expect(ordinary.steer!("fiction")).rejects.toMatchObject({ code: "conflict" });
    work.resolve();
    await sent;
    expect(ordinary.getSnapshot()).toEqual({ status: "completed", text: "done", operation });
  } finally {
    work.resolve();
    ordinary.dispose();
    store.close();
  }
}, 15000);

it("falls back only for a provider that omits observations and refuses a mismatched receipt", async () => {
  const { open, transport, mode, extraRead, store } = await setup();
  const client = open();
  try {
    await client.send("books", operation);
    const current = client.getSnapshot();
    if (current.status !== "awaiting-input") throw new Error("Missing approval");
    await client.respond({ interactionId: current.prompts[0]!.id, optionId: "approve" }, "decision");
    expect(client.getSnapshot().status).toBe("completed");
    const view = () => transport.view!(operation, AbortSignal.timeout(10000));
    mode.read = "foreign";
    expect(await view()).toEqual({ status: "missing" });
    expect(extraRead).not.toHaveBeenCalled();
    mode.read = "legacy";
    expect(await view()).toEqual({ status: "completed", text: "done" });
    expect(extraRead).toHaveBeenCalledOnce();
  } finally { client.dispose(); store.close(); }
});

const projections = JSON.parse(readFileSync(new URL(
  "../../../../docs/specs/067-conversation-clients/progress-cards-v1.json", import.meta.url,
), "utf8")) as { input: import("@ever-zero/core").ApplicationValue; output?: unknown }[];

it("reads a fresh authorized card through an operation without delivering another turn", async () => {
  const { open, transport, report, endpoint, receipts, access, session, store, generate } = await setup();
  const client = open();
  const signal = new AbortController().signal;
  const read = () => transport.card!(operation, signal);
  try {
    await client.send("Review", operation);
    expect(client.getSnapshot().status).toBe("awaiting-input");
    await expect(read()).rejects.toMatchObject({ code: "denied" });
    access.grants = ["ask.card", "read-report"];
    expect(await read()).toEqual({ status: "missing" });
    const data = report(receipts.get("reader/" + operation)!);
    expect(projections).toHaveLength(23);
    for (const [i, { input, output }] of projections.entries()) {
      await data.emit({ key: String(i), id: "index", value: input });
      if (output) expect(await read()).toEqual(output);
      else await expect(read()).rejects.toMatchObject({ code: "denied" });
    }
    await data.emit({ key: "final", id: "index", value: projections[0]!.input });
    access.grants = ["ask.card"];
    await expect(read()).rejects.toMatchObject({ code: "denied" });
    access.grants.push("read-report");
    access.actor = "other";
    expect(await read()).toEqual({ status: "missing" });
    access.actor = "reader";
    expect(await read()).toEqual(projections[0]!.output);
    const bad = await endpoint(new Request(url + "/card", {
      method: "POST", headers: { origin, "content-type": "application/json",
        "x-csrf-token": "verified", "idempotency-key": "x" },
      body: JSON.stringify({ operation, turnId: "foreign" }),
    }));
    expect(bad.status).toBe(422);
    expect(generate).not.toHaveBeenCalled();
    expect(receipts.size).toBe(1);
    const snapshot = await session.conversation.inspect!();
    expect(snapshot.turns).toHaveLength(1);
    expect(snapshot.turns[0]!.status).toBe("awaiting-input");
    await session.conversation.cancel(snapshot.turns[0]!.turnId);
    await session.conversation.clear();
    expect(await read()).toEqual({ status: "missing" });
  } finally { client.dispose(); store.close(); }
});

it("validates direct and wrapped card replies and drops late results after abort", async () => {
  const controller = new AbortController();
  const missing = { status: "missing" };
  let reply: unknown = missing, abort = false;
  const transport = actionTransport({
    url, controls: ["card"], csrf: () => "test",
    async fetch(request) {
      expect(request.url).toBe(url + "/card");
      expect(await request.json()).toEqual({ operation });
      if (abort) controller.abort();
      return Response.json(reply);
    },
  });
  const read = () => transport.card!(operation, controller.signal);
  expect(actionTransport({ url, csrf: () => "test" }).card).toBeUndefined();
  expect(await read()).toEqual(missing);
  for (const { input, output } of projections) {
    const raw = { status: "available", ...(input as object) };
    for (reply of [raw, { data: raw }]) {
      if (output) {
        const card = await read();
        expect(card).toEqual(output);
        expect(Object.isFrozen(card)).toBe(true);
      } else await expect(read()).rejects.toMatchObject({ code: "invalid" });
    }
  }
  abort = true;
  reply = missing;
  await expect(read()).rejects.toMatchObject({ code: "unavailable" });
});
