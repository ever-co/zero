/** 059 FR-019–021. Exercise real callers, storage conflicts and concurrent session work. */
import { expect, it, vi } from "vitest";
import { makeOutput, type Prompt } from "@ever-zero/core";
import {
  bindSessionData, makeNativeRuntime, memorySessionStore, type DataAccess,
  type SessionDataOptions, type SessionValue,
} from "./index.js";
import { memoryRecords } from "./records.js";

const scope = { application: "desk", tenant: "north", principal: "reader" };
const target = { scope, sessionId: "loan", available: () => true };
const handle = { kind: "in-process" } as const;
const progress = { key: "attempt", id: "index", expected: 0, value: { title: "Building", ratio: 0.125 } };
function config(overrides: Partial<SessionDataOptions> = {}): SessionDataOptions {
  return {
    records: memoryRecords(), kind: "report", authorize: () => true, validate: () => true, ...overrides,
  };
}
function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(finish => { resolve = finish; });
  return { promise, resolve };
}
function fixture() {
  let actor = scope;
  const prompts: Prompt[] = [];
  const start = latch();
  const done = latch();
  const host = makeNativeRuntime({
    async generate(prompt) {
      prompts.push(prompt);
      start.resolve();
      await done.promise;
      return makeOutput({
        plan: { type: "text", props: { text: "ready" } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      });
    },
    async *stream() {},
  }, { scope: () => actor, store: memorySessionStore() });
  return { host, start, done, prompts, actAs(name: string) { actor = { ...scope, principal: name }; } };
}

it("publishes while a model is blocked, isolates readers and hides pruned turns", async () => {
  const { host: { sessions }, start, done, prompts, actAs } = fixture();
  const options = config();
  const original = await sessions.openSession(handle, "loan");
  const { conversation } = original;
  const reply = conversation.send("Review");
  await start.promise;
  const turnId = conversation.transcript().activeTurnId!;
  const turn = conversation.data({ ...options, turnId });
  const session = conversation.data(options);
  try {
    expect(await turn.emit(progress)).toEqual({ sequence: 1, replayed: false });
    expect(await session.items()).toEqual([]);
    await session.emit({ key: "app", value: "private application data" });
    actAs("second");
    await expect(turn.latest()).rejects.toMatchObject({ code: "unavailable" });
    const other = await sessions.openSession(handle, "loan");
    expect(await other.conversation.data(options).items()).toEqual([]);
    actAs("reader");
    const fresh = await sessions.resumeSession(handle, "loan");
    expect((await fresh.conversation.data({ ...options, turnId }).latest())?.value).toEqual(progress.value);
    await expect(conversation.data({ ...options, turnId: "missing" }).read()).rejects.toThrow();
  } finally { done.resolve(); }
  expect((await reply).status).toBe("completed");
  await conversation.send("Next");
  expect(JSON.stringify(prompts)).not.toMatch(/Building|private application data/);
  expect(JSON.stringify(await conversation.inspect!())).not.toMatch(/Building|private application data/);
  await conversation.clear();
  await expect(turn.emit(progress)).rejects.toThrow();
  await expect(turn.items()).rejects.toThrow();
  expect((await session.latest())?.value).toBe("private application data");
  await sessions.closeSession(original);
  await expect(session.read()).rejects.toThrow();
});

it("retains all occurrences while reconciling IDs and distinguishing missing from null", async () => {
  const options = config();
  const data = bindSessionData(target, options);
  await data.emit(progress);
  await data.emit({ key: "anonymous", value: null });
  await data.emit({ key: "next", id: "index", expected: 1, value: [true, "完了", { total: 3 }] });
  await data.emit({ key: "last", value: "done" });
  expect(await data.emit({ ...progress, value: { ratio: 0.125, title: "Building" } })).toEqual({ sequence: 1, replayed: true });
  await expect(data.emit({ ...progress, expected: 1 })).rejects.toMatchObject({ code: "conflict" });
  await expect(data.emit({ ...progress, value: 1 })).rejects.toMatchObject({ code: "conflict" });
  await expect(data.emit({ ...progress, key: "late", expected: 1 })).rejects.toMatchObject({ code: "conflict" });
  const page = await data.read(0, 2);
  expect(page).toEqual({ events: [
    { sequence: 1, id: "index", value: progress.value }, { sequence: 2, value: null },
  ], tail: 4, cursor: 2 });
  expect((await data.read(page.cursor)).events.map(e => e.sequence)).toEqual([3, 4]);
  expect((await data.items()).map(e => e.sequence)).toEqual([2, 3, 4]);
  expect((await data.latest("index"))?.sequence).toBe(3);
  expect(await data.latest("missing")).toBeUndefined();
  expect((await data.latest())?.value).toBe("done");
  expect(await data.read(4)).toEqual({ events: [], tail: 4, cursor: 4 });
  await expect(data.read(5)).rejects.toThrow();
  await expect(data.read(0, 101)).rejects.toThrow();
  expect(await bindSessionData(target, { ...options, kind: "other" }).items()).toEqual([]);
});

it("settles concurrent creates once and retries a lost reply across handles", async () => {
  const store = memoryRecords();
  const a = bindSessionData(target, config({ records: store }));
  const b = bindSessionData(target, config({ records: store }));
  const both = await Promise.all([a.emit(progress), b.emit(progress)]);
  expect(both.map(result => result.replayed).sort()).toEqual([false, true]);
  const racing = await Promise.allSettled([a.emit({ ...progress, key: "a", expected: 1 }),
    b.emit({ ...progress, key: "b", expected: 1 })]);
  expect(racing.filter(p => p.status === "fulfilled")).toHaveLength(1);
  const lost = bindSessionData(target, config({
    records: { get: store.get, async cas(...args) { await store.cas(...args); throw Error("secret"); } },
  }));
  const request = { key: "lost", value: "private" };
  await expect(lost.emit(request)).rejects.toThrow("Application data unavailable");
  expect(await b.emit(request)).toEqual({ sequence: 3, replayed: true });
  expect((await a.read()).tail).toBe(3);
});

it("checks independent grants, the schema, and revocation during storage", async () => {
  const records = memoryRecords();
  let granted = true;
  const authorize = vi.fn((access: DataAccess) => granted && access.action === "write");
  const feed = bindSessionData(target, config({ records, authorize, validate: value => value === 1 }));
  await expect(feed.emit(progress)).rejects.toMatchObject({ code: "invalid" });
  await feed.emit({ key: "ok", value: 1 });
  await expect(feed.read()).rejects.toThrow();
  const check = vi.fn(() => true);
  const reader = bindSessionData(target, config({
    authorize: () => granted, validate: check,
    records: { cas: records.cas, async get(key) { granted = false; return records.get(key); } },
  }));
  await expect(reader.items()).rejects.toThrow();
  expect(check).not.toHaveBeenCalled();
  await expect(bindSessionData(target, config({ records, validate: () => false })).read()).rejects.toThrow();
  expect(authorize.mock.calls[0]![0]).toMatchObject({ scope, sessionId: "loan", kind: "report", action: "write" });
});

it("refuses unsupported JSON and malformed records, bounds the log and permits a retry when full", async () => {
  const store = memoryRecords();
  const data = bindSessionData(target, config({ records: store }));
  const get = vi.fn(() => "x");
  const poisoned = Object.defineProperty({}, "private", { enumerable: true, get });
  let nested: SessionValue = 0;
  for (let i = 0; i < 13; i++) nested = [nested];
  for (const value of [nested, poisoned, new Array(2), Number.NaN, Infinity, 2 ** 53, new Date(),
    undefined, "\ud800", "字".repeat(2800), { k: () => null }]) {
    await expect(data.emit({ key: "x", value: value as SessionValue })).rejects.toThrow();
  }
  expect(get).not.toHaveBeenCalled();
  await expect(data.emit({ key: "x", expected: 0, value: 1 })).rejects.toThrow();
  for (let n = 0; n < 128; n++) await data.emit({ key: String(n), value: n });
  await expect(data.emit({ key: "extra", value: "" })).rejects.toMatchObject({ code: "limit" });
  expect(await data.emit({ key: "0", value: 0 })).toEqual({ sequence: 1, replayed: true });
  const [key] = await store.list("session-data:");
  const row = await store.get(key!);
  const [digest, rows] = JSON.parse(row!.value);
  expect(await store.cas(key!, row!.version, JSON.stringify([digest, [rows[0], rows[0]]]))).toMatchObject({ ok: true });
  await expect(data.items()).rejects.toThrow();
});
