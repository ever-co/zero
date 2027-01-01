/** 063 FR-018–022. Check real conditional reads, including a concurrent winner. */
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { createSelectionCache, selectionPrefix, type SelectionKey } from "./selection.js";
import { memoryRecords, sqliteRecords } from "./records.js";

const ctx = {
  scope: { application: "desk", tenant: "north", principal: "reader" },
  sessionId: "s", turnId: "first", signal: new AbortController().signal,
};
const key: SelectionKey = { name: "books", revision: "a", lifetime: "session" };
const message = "Selection input unavailable";
const databases: DatabaseSync[] = [];
function fixture() {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  const records = sqliteRecords(db, "inputs");
  return { records, cache: createSelectionCache(records, "blue") };
}
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

it("detaches inputs, partitions all identities and rotates one slot per definition", async () => {
  const { records, cache } = fixture();
  const raw = { entries: ["card"] };
  const loader = vi.fn(() => raw);
  const first = await cache.read(ctx, key, loader);
  raw.entries.push("changed");
  expect(first).toEqual({ entries: ["card"] });
  (first as typeof raw).entries.push("later");
  const second = { ...ctx, turnId: "second" };
  expect(await cache.read(second, key, loader)).toEqual({ entries: ["card"] });
  expect(loader).toHaveBeenCalledOnce();
  const byTurn = { ...key, lifetime: "turn" } as const;
  await cache.read(ctx, byTurn, loader);
  await cache.read(ctx, byTurn, loader);
  await cache.read(second, byTurn, loader);
  await cache.read(second, { ...byTurn, revision: "b" }, loader);
  await createSelectionCache(records, "green").read(second, { ...byTurn, revision: "b" }, loader);
  expect(loader).toHaveBeenCalledTimes(5);
  expect(await records.list("")).toHaveLength(1);
  for (const part of ["tenant", "principal", "application"]) {
    await cache.read({ ...ctx, scope: { ...ctx.scope, [part]: "other" } }, key, loader);
  }
  await cache.read({ ...ctx, sessionId: "other" }, key, loader);
  await cache.read(ctx, { ...key, name: "volumes" }, loader);
  await cache.catalog(ctx, key, [], () => ["desk.open"]);
  const slots = await records.list("");
  expect(slots).toHaveLength(7);
  expect(slots.every(s => /^selection:v1:[0-9a-f]{64}:[0-9a-f]{64}$/.test(s))).toBe(true);
  expect(await records.list(selectionPrefix(ctx))).toHaveLength(3);
  expect(await records.list(selectionPrefix({ ...ctx, sessionId: "other" }))).toHaveLength(1);
});

it("keeps the committed value, including null, on contention and stops on revision drift", async () => {
  const { cache, records } = fixture();
  const worker = createSelectionCache(records, "blue");
  const read = vi.fn(async () => {
    await worker.read(ctx, key, () => null);
    return "lost result";
  });
  expect(await cache.read(ctx, key, read)).toBeNull();
  expect(await cache.read(ctx, key, read)).toBeNull();
  expect(read).toHaveBeenCalledOnce();
  await expect(cache.read(ctx, { ...key, revision: "b" }, async () => {
    await worker.read(ctx, { ...key, revision: "c" }, () => "newer");
    return "old";
  })).rejects.toThrow(message);
  expect(await cache.read(ctx, { ...key, revision: "c" }, () => "unexpected")).toBe("newer");
});

it("checks the portable data bounds and never stores malformed or failed results", async () => {
  const { cache, records } = fixture();
  let deep: unknown = null;
  for (let i = 0; i < 33; i++) deep = [deep];
  const getter = vi.fn();
  const accessor = Object.defineProperty({}, "read", { get: getter, enumerable: true });
  for (const bad of [deep, accessor, new Date(), undefined, "\ud800", 1.5, 2 ** 53, Infinity, NaN,
    new Array(1), Array(16384).fill(1), "x".repeat(1_048_575), "界".repeat(349526), { toJSON() { return 3; } }]) {
    await expect(cache.read(ctx, key, () => bad)).rejects.toThrow(message);
  }
  expect(getter).not.toHaveBeenCalled();
  for (const list of [["wrong"], ["a.b","a.b"], ["a.b.c"], Array.from({ length: 129 }, (_, n) => "a.b" + n)]) {
    await expect(cache.catalog(ctx, key, [], () => list)).rejects.toThrow(message);
  }
  await expect(cache.read(ctx, key, () => { throw Error("secret"); })).rejects.toThrow(message);
  await expect(cache.read(ctx, { ...key, name: "a b" }, () => true)).rejects.toThrow(message);
  const aborted = new AbortController();
  await expect(cache.read({ ...ctx, signal: aborted.signal }, key, () => {
    aborted.abort(); return "discard";
  })).rejects.toThrow(message);
  expect(await records.list("")).toHaveLength(0);
  expect(await cache.read(ctx, key, () => "x".repeat(1_048_574))).toHaveLength(1_048_574);
});

it("fails closed on corrupted records without leaking storage or invoking the loader", async () => {
  const { cache, records } = fixture();
  const loader = vi.fn(() => "private");
  await cache.read(ctx, key, loader);
  const [slot] = await records.list("");
  const record = (await records.get(slot!))!;
  await records.cas(slot!, record.version, "private malformed data");
  await expect(cache.read(ctx, key, loader)).rejects.toThrow(message);
  expect(loader).toHaveBeenCalledOnce();
});

it("reuses a selection in one process without opening a database", async () => {
  const records = memoryRecords();
  const read = vi.fn(() => ["atlas.lookup"]);
  await createSelectionCache(records, "blue").read(ctx, key, read);
  expect(await createSelectionCache(records, "blue").read(ctx, key, read)).toEqual(["atlas.lookup"]);
  expect(read).toHaveBeenCalledOnce();
  await createSelectionCache(memoryRecords(), "blue").read(ctx, key, read);
  expect(read).toHaveBeenCalledTimes(2);
});
