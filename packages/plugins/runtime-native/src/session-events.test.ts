/** 059 FR-014–016. Atomic state plus independently recoverable hook positions. */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { makeOutput } from "@ever-zero/core";
import {
  journaledSqliteSessionStore, makeNativeRuntime, sharedSqliteSessionStore,
  type NativeSessionStore, type NativeSessionOptions,
} from "./index.js";
import { memoryRecords } from "./records.js";
import { bindSessionHook, type SessionHook } from "./session-hooks.js";
import { sessionEventSchema } from "./event-schema.js";

const scope = { application: "desk", tenant: "north", principal: "reader" };
const handle = { kind: "in-process" } as const;
const id = "loan";
const filename = () => join(mkdtempSync(join(tmpdir(), "zero-events-")), "shared.db");
const stores: NativeSessionStore[] = [];
async function connect(path = filename()) {
  const store = await journaledSqliteSessionStore(path);
  stores.push(store);
  return store;
}
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  vi.useRealTimers();
});
function host(store: NativeSessionStore, options: Partial<NativeSessionOptions> = {}) {
  const generate = vi.fn(async () => makeOutput({
    plan: { type: "text", props: { text: "private answer" } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  }));
  const { sessions } = makeNativeRuntime({ generate, async *stream() {} }, { store, scope: () => scope, ...options });
  return { sessions, generate };
}
const approval = {
  id: "approve", ttlMs: 60_000, request: () => ({ kind: "approval" as const, prompt: "private request" }),
  validate: () => true,
};

it("keeps the active trigger definitions identical across both distributions", () => {
  const sql = readFileSync(new URL("../../../../rust/agent/src/sqlite/events.sql", import.meta.url), "utf8");
  expect(sessionEventSchema.trim()).toBe(sql.replaceAll("\r", "").trim());
});

it("retains a short-lived question, independent cursors and one settlement per receipt", async () => {
  const file = filename();
  const first = await connect(file);
  const { sessions } = host(first, { interactions: approval });
  const a = await sessions.openSession(handle, id);
  const key = { idempotencyKey: "sensitive-key" };
  const pending = await a.conversation.send("private message", key);
  expect(await a.conversation.send("private message", key)).toEqual(pending);
  const page = first.readEvents(scope, id, 0, 2);
  expect(page).toEqual({ cursor: 2, tail: 3, events: [
    { sequence: 1, revision: 1, kind: "session.opened" },
    { sequence: 2, revision: 2, kind: "turn.accepted", turn: 1 },
  ] });
  first.close();
  const next = await connect(file);
  const resumed = host(next, { interactions: approval });
  const b = await resumed.sessions.resumeSession(handle, id);
  const answer = [{ interactionId: pending.interactions[0]!.id, optionId: "approve" }];
  const reply = await b.conversation.respond(answer);
  expect(reply.status).toBe("completed");
  expect(await b.conversation.respond(answer)).toEqual(reply);
  expect(resumed.generate).toHaveBeenCalledOnce();
  await b.conversation.clear();
  await b.conversation.clear();
  await resumed.sessions.closeSession(b);
  expect(next.readEvents(scope, id, page.cursor)).toEqual({ cursor: 7, tail: 7, events: [
    { sequence: 3, revision: 2, kind: "input.requested", turn: 1 },
    { sequence: 4, revision: 3, kind: "input.closed", turn: 1 },
    { sequence: 5, revision: 4, kind: "turn.completed", turn: 1 },
    { sequence: 6, revision: 5, kind: "history.pruned" },
    { sequence: 7, revision: 7, kind: "session.closed" },
  ] });
  expect(next.readEvents(scope, id, 7)).toEqual({ events: [], cursor: 7, tail: 7 });
  expect(() => next.readEvents(scope, id, 8)).toThrow();
  for (const field of ["application", "tenant", "principal"]) {
    expect(() => next.readEvents({ ...scope, [field]: "other" }, id)).toThrow();
  }
  expect(() => next.readEvents(scope, "other")).toThrow();
  using db = new DatabaseSync(file);
  for (const table of ["zero_session_events_v1", "zero_session_heads_v1"]) {
    const data = JSON.stringify(db.prepare("SELECT * FROM " + table).all());
    for (const hidden of ["private", "sensitive", scope.principal, pending.receipt, answer[0]!.interactionId]) {
      expect(data).not.toContain(hidden);
    }
  }
});

it("records cancellation before closure and emits no phantom answer", async () => {
  const journal = await connect();
  const { sessions } = host(journal, { interactions: approval });
  const session = await sessions.openSession(handle, id);
  await session.conversation.send("request");
  await sessions.closeSession(session);
  expect(journal.readEvents(scope, id, 3).events).toEqual([
    { sequence: 4, revision: 3, kind: "input.closed", turn: 1 },
    { sequence: 5, revision: 3, kind: "turn.cancelled", turn: 1 },
    { sequence: 6, revision: 3, kind: "session.closed" },
  ]);
});

it("rolls back failed events and fences an ordinary writer without enrolling its own sessions", async () => {
  const file = filename();
  const journal = await connect(file);
  const plain = await sharedSqliteSessionStore(file);
  stores.push(plain);
  const { sessions, generate } = host(journal);
  const session = await sessions.openSession(handle, id);
  const outside = host(plain);
  const old = await outside.sessions.resumeSession(handle, id);
  await expect(old.conversation.send("bypass")).rejects.toThrow();
  const ordinary = await outside.sessions.openSession(handle, "plain");
  expect((await ordinary.conversation.send("hello")).status).toBe("completed");
  expect(() => journal.readEvents(scope, "plain")).toThrow();
  await expect(sessions.resumeSession(handle, "plain")).rejects.toThrow();
  using db = new DatabaseSync(file);
  db.exec(`CREATE TRIGGER refuse_test BEFORE INSERT ON zero_session_events_v1
    WHEN NEW.kind = 'turn.accepted' BEGIN SELECT RAISE(ABORT, 'fixture diagnostic'); END;`);
  await expect(session.conversation.send("request")).rejects.toThrow("Session journal unavailable");
  expect(generate).not.toHaveBeenCalled();
  expect(session.conversation.transcript().cursor).toBe(0);
  expect(journal.readEvents(scope, id).tail).toBe(1);
  expect(db.prepare("SELECT revision FROM zero_session_heads_v1").get()?.revision).toBe(1);
});

it("blocks stale commits, skips provisional data and validates expiry and sequence gaps", async () => {
  vi.useFakeTimers();
  const file = filename();
  const journal = await connect(file);
  const { sessions } = host(journal, { limits: { lifetimeMs: 5000 } });
  await sessions.openSession(handle, id);
  const fingerprint = journal.fingerprints!;
  const address = fingerprint.address(scope, id);
  const start = journal.load(address, id)!;
  const running = {
    ...start, version: 2, turns: [{ receipt: "r", keyHash: fingerprint.unkeyed(), message: "x", status: "running" as const }],
  };
  expect(journal.compareAndSet(address, id, 1, running)).toBe(true);
  expect(journal.compareAndSet(address, id, 1, running)).toBe(false);
  const progress = { ...running.turns[0]!, progress: { preview: "draft", toolCalls: 1 } };
  expect(journal.compareAndSet(address, id, 2, { ...running, turns: [progress], version: 3 })).toBe(true);
  expect(journal.readEvents(scope, id).tail).toBe(2);
  expect(journal.compareAndSet(address, id, 3, { ...running, version: 4,
    turns: [{ ...running.turns[0]!, status: "failed" }] })).toBe(true);
  expect(journal.readEvents(scope, id).events.at(-1)?.kind).toBe("turn.failed");
  vi.advanceTimersByTime(5001);
  expect(() => journal.readEvents(scope, id)).toThrow();
  vi.useRealTimers();
  using db = new DatabaseSync(file);
  db.exec("UPDATE zero_session_events_v1 SET seq = 5 WHERE seq = 2");
  expect(() => journal.readEvents(scope, id)).toThrow();
});

it("delivers a single correction for a superseded generation and suppresses repeated edits", async () => {
  const store = await connect();
  let calls = 0;
  let received!: (receipt: string) => void;
  const ready = new Promise<string>(resolve => { received = resolve; });
  const { sessions } = makeNativeRuntime({
    async generate() {
      if (++calls === 1) return new Promise<never>(() => {});
      return makeOutput({
        plan: { type: "text", props: { text: "done" } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      });
    },
    async *stream() {},
  }, { store, scope: () => scope, steering: { id: "repeatable", authorize: () => true, repeatable: true } });
  const { conversation } = await sessions.openSession(handle, id);
  const started = conversation.send("first", { onAccepted: received });
  const turn = await ready;
  const amend = () => conversation.steer!(turn, "revised", { idempotencyKey: "edit" });
  expect((await amend()).status).toBe("completed");
  expect((await started).status).toBe("completed");
  expect((await amend()).status).toBe("completed");
  expect(store.readEvents(scope, id).events.map(e => e.kind))
    .toEqual(["session.opened", "turn.accepted", "turn.steered", "turn.completed"]);
});

it("resumes a failed hook independently of a second subscriber and releases concurrent readers", async () => {
  const source = await connect();
  const { sessions } = host(source);
  const session = await sessions.openSession(handle, id);
  await session.conversation.send("hello");
  const records = memoryRecords();
  const seen: string[] = [];
  const config: SessionHook = {
    scope, sessionId: id, name: "audit", records, source, authorize: () => true,
    async handle(event, key) {
      expect(Object.isFrozen(event)).toBe(true);
      seen.push(key);
      if (seen.length === 1) throw new Error("private diagnostic");
      expect(await bindSessionHook(config)()).toBe("busy");
      return "ack" as const;
    },
  };
  const poll = bindSessionHook(config);
  expect(await poll()).toBe("retry");
  expect(await poll()).toBe("ack");
  expect(seen[0]).toBe(seen[1]);
  expect(await poll()).toBe("ack");
  expect(await poll()).toBe("ack");
  expect(await poll()).toBe("idle");
  expect(new Set(seen).size).toBe(3);
  const separate = vi.fn<SessionHook["handle"]>(() => "ack");
  expect(await bindSessionHook({ ...config, name: "inbox", handle: separate })()).toBe("ack");
  expect(separate.mock.calls[0]?.[0].sequence).toBe(1);
  expect(separate.mock.calls[0]?.[1]).not.toBe(seen[0]);
  expect(session.conversation.transcript().cursor).toBe(1);
});

it("reclaims a dead subscriber and fences a late acknowledgement using the same operation", async () => {
  vi.useFakeTimers();
  const source = await connect();
  await host(source).sessions.openSession(handle, id);
  const ids: string[] = [];
  const config: SessionHook = {
    scope, sessionId: id, name: "worker", records: memoryRecords(), source, authorize: () => true,
    async handle(_, key) {
      ids.push(key);
      if (ids.length === 1) {
        vi.advanceTimersByTime(30_001);
        await bindSessionHook(config)();
      }
      return "ack" as const;
    },
  };
  await expect(bindSessionHook(config)()).rejects.toThrow("Session hook unavailable");
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  expect(await bindSessionHook(config)()).toBe("idle");
});

it("checks membership before reads, before invoking and after an effect", async () => {
  vi.useFakeTimers();
  const source = await connect();
  await host(source).sessions.openSession(handle, id);
  let allowed = false;
  const records = memoryRecords();
  const get = vi.fn(records.get);
  const handleEvent = vi.fn<SessionHook["handle"]>(() => { allowed = false; return "ack"; });
  const config: SessionHook = {
    scope, sessionId: id, name: "worker", records: { get, cas: records.cas }, source, authorize: () => allowed, handle: handleEvent,
  };
  const poll = bindSessionHook(config);
  await expect(poll()).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
  allowed = true;
  await expect(bindSessionHook({ ...config, records: { get, async cas(...args) {
    allowed = false; return records.cas(...args);
  } } })()).rejects.toThrow();
  expect(handleEvent).not.toHaveBeenCalled();
  allowed = true;
  vi.advanceTimersByTime(30_001);
  await expect(poll()).rejects.toThrow();
  expect(handleEvent).toHaveBeenCalledOnce();
  allowed = true;
  vi.advanceTimersByTime(30_001);
  const recover = vi.fn<SessionHook["handle"]>(() => "ack");
  expect(await bindSessionHook({ ...config, handle: recover })()).toBe("ack");
  expect(recover.mock.calls[0]?.[1]).toBe(handleEvent.mock.calls[0]?.[1]);
});

async function proposal(source: Awaited<ReturnType<typeof connect>>, name = "review") {
  let request: import("./index.js").FollowUp | undefined;
  const poll = bindSessionHook({
    scope, sessionId: id, name, source, records: memoryRecords(), authorize: () => true,
    handle(event, deliveryKey) {
      if (event.kind === "turn.completed") {
        request = { name, event, deliveryKey, message: "Check the index", throughTurn: 2, authorize: () => true };
      }
      return "ack";
    },
  });
  while (await poll() === "ack") { /* Capture the last completion. */ }
  if (!request) throw new Error("Missing proposal");
  return request;
}

it("reserves one ordinary automated turn and stops at a fixed absolute limit", async () => {
  const store = await connect();
  const { sessions, generate } = host(store);
  const { conversation } = await sessions.openSession(handle, id);
  await conversation.send("Check the book");
  const a = await proposal(store);
  const b = await proposal(store, "another");
  const both = await Promise.all([conversation.continueAfter(a), conversation.continueAfter(b)]);
  expect(both.map(result => result?.status)).toEqual(["completed", undefined]);
  expect(await conversation.continueAfter(a)).toBeUndefined();
  expect(await conversation.continueAfter(await proposal(store))).toBeUndefined();
  expect(conversation.transcript().turns[1]?.message).toBe(
    "[Automated follow-up from review. No person sent this message.]\nCheck the index");
  expect(generate).toHaveBeenCalledTimes(2);
  expect(store.readEvents(scope, id, 3).events.map(e => e.kind)).toEqual(["turn.accepted", "turn.completed"]);
});

it("lets pending human work, pruning and closure win without reviving an old proposal", async () => {
  const store = await connect();
  const { sessions, generate } = host(store);
  const first = await sessions.openSession(handle, id);
  const { conversation } = first;
  await conversation.send("First");
  const request = await proposal(store);
  const human = conversation.send("Second");
  expect(await conversation.continueAfter(request)).toBeUndefined();
  expect((await human).status).toBe("completed");
  const again = { ...await proposal(store), throughTurn: 4 };
  await conversation.clear();
  expect(await conversation.continueAfter(again)).toBeUndefined();
  await conversation.send("Third");
  const final = { ...await proposal(store), throughTurn: 4 };
  await sessions.closeSession(first);
  expect(await conversation.continueAfter(final)).toBeUndefined();
  expect(generate).toHaveBeenCalledTimes(3);
});

it("checks binding, explicit authority and request shape before issuing a fresh approval", async () => {
  const store = await connect();
  const first = host(store);
  const { conversation } = await first.sessions.openSession(handle, id);
  await conversation.send("First");
  const request = await proposal(store);
  const other = await first.sessions.openSession(handle, "other");
  await other.conversation.send("First");
  await expect(other.conversation.continueAfter(request)).rejects.toThrow();
  for (const patch of [
    { name: "unrelated" }, { message: " " }, { throughTurn: 101 }, { throughTurn: Number.NaN },
    { authorize: () => false }, { event: { ...request.event, kind: "turn.failed" as const } },
  ]) await expect(conversation.continueAfter({ ...request, ...patch })).rejects.toThrow();

  let allowed = true;
  const next = host(store, { interactions: { ...approval, request() {
    allowed = false;
    return approval.request();
  } } });
  const session = await next.sessions.resumeSession(handle, id);
  await expect(session.conversation.continueAfter({ ...request, authorize: () => allowed })).rejects.toThrow();
  expect(store.readEvents(scope, id).tail).toBe(3);
  const pending = await session.conversation.continueAfter(request);
  expect(pending?.status).toBe("awaiting-input");
  expect(await session.conversation.continueAfter(request)).toBeUndefined();
  expect(next.generate).not.toHaveBeenCalled();
  expect((await session.conversation.respond([{
    interactionId: pending!.interactions[0]!.id, optionId: "deny",
  }])).status).toBe("cancelled");
  expect(next.generate).not.toHaveBeenCalled();
});

it("loses a reservation race to another worker during the host's approval check", async () => {
  const file = filename();
  const store = await connect(file);
  const first = host(store);
  const { conversation } = await first.sessions.openSession(handle, id);
  await conversation.send("First");
  const request = await proposal(store);
  const second = host(await connect(file), { interactions: {
    ...approval, request() {
      // clear commits synchronously in the other connection.
      void conversation.clear();
      return approval.request();
    },
  } });
  const session = await second.sessions.resumeSession(handle, id);
  await expect(session.conversation.continueAfter(request)).rejects.toThrow("Concurrent session update");
  expect(await session.conversation.continueAfter(request)).toBeUndefined();
  expect(store.readEvents(scope, id, 3).events.map(e => e.kind)).toEqual(["history.pruned"]);
  expect(second.generate).not.toHaveBeenCalled();
});
