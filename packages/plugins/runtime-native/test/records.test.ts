/** 073 T001–002. Atomic storage and literal prefix matching. */
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { memoryRecords, sqliteRecords } from "../src/records.js";

const op = (key: string, value: string, expectedVersion: string | null = null) =>
  ({ key, value, expectedVersion });

it("preserves order on one key and independent conflicts on sibling keys", async () => {
  using db = new DatabaseSync(":memory:");
  const records = sqliteRecords(db, "desk");
  const item = await records.cas("pages", null, "before");
  if (!item.ok) throw new Error();
  expect(await records.casMany([])).toEqual([]);
  const results = await records.casMany([
    op("pages", "after", item.version), op("pages", "stale", item.version),
    op("page2", "insert"), op("page2", "duplicate"), op("index", ""),
  ]);
  expect(results.map(r => r.ok)).toEqual([true, false, true, false, true]);
  expect((await records.get("pages"))!.value).toBe("after");
  const current = (await records.get("page2"))!;
  await records.delete("page2");
  await records.delete("page2");
  await records.cas("page2", null, "insert");
  expect(await records.cas("page2", current.version, "old")).toEqual({ ok: false });
});

it("isolates literal prefixes, Unicode order, and namespaces", async () => {
  using db = new DatabaseSync(":memory:");
  const a = sqliteRecords(db, "a");
  const b = sqliteRecords(db, "b");
  await b.cas("x_%🔖", null, "secret");
  const keys = ["x_%🔖", "X_", "x_%界", "x1%界", "x_", "x_%"];
  await a.casMany(keys.map(key => op(key, "")));
  expect(await a.list("x_%")).toEqual(["x_%", "x_%界", "x_%🔖"]);
  expect(await a.list("x_%🔖")).toEqual(["x_%🔖"]);
  await expect(a.deletePrefix("")).rejects.toMatchObject({ code: "invalid" });
  await a.deletePrefix("x_%");
  expect(await a.list("")).toEqual(["X_", "x1%界", "x_"]);
  expect((await b.get("x_%🔖"))?.value).toBe("secret");
});

it("rejects malformed or oversized input before mutation and rolls back a storage failure", async () => {
  using db = new DatabaseSync(":memory:");
  const a = sqliteRecords(db, "a");
  await expect(a.casMany([op("ok", "a"), op("next", "x".repeat(8388609))])).rejects.toMatchObject({ code: "limit" });
  await expect(a.casMany([op("ok", "a"), op("a\0b", "invalid")])).rejects.toMatchObject({ code: "invalid" });
  await expect(a.get("\ud800")).rejects.toMatchObject({ code: "invalid" });
  await expect(a.casMany(Array(1025).fill(op("k", "x")))).rejects.toMatchObject({ code: "limit" });
  db.exec("CREATE TRIGGER interrupt BEFORE INSERT ON zero_record_v1 " +
    "WHEN NEW.value='second' BEGIN SELECT RAISE(ABORT, 'private'); END");
  await expect(a.casMany([op("ok", "first"), op("other", "second")])).rejects.toMatchObject({ code: "unavailable" });
  expect(await a.list("")).toEqual([]);
});

it("keeps memory instances isolated and lists keys by UTF-8 bytes", async () => {
  const a = memoryRecords(), b = memoryRecords();
  const keys = ["a_%📘", "a_%\ue000", "a_界", "aX", "A_%", "a_%"];
  expect(await a.casMany([])).toEqual([]);
  await a.casMany(keys.map(key => op(key, "")));
  expect(await a.list("a_%")).toEqual(["a_%", "a_%\ue000", "a_%📘"]);
  expect(await b.list("")).toEqual([]);
  await expect(a.deletePrefix("")).rejects.toMatchObject({ code: "invalid" });
  await a.deletePrefix("a_%");
  expect(await a.list("")).toEqual(["A_%","aX","a_界"]);
  const original = (await a.get("aX"))!;
  const version = original.version;
  Object.assign(original, { value: "mutated", version: "wrong" });
  expect(await a.get("aX")).toEqual({ value: "", version });
  await a.delete("aX");
  await a.delete("aX");
  const results = await a.casMany([op("aX","new",version), op("aX","new"), op("aX","duplicate"), op("aX","stale",version)]);
  expect(results.map(r => r.ok)).toEqual([false,true,false,false]);
  expect((await a.get("aX"))?.version).not.toBe(version);
});

it("reserves memory by UTF-8 byte and row count without partial publication or eviction", async () => {
  expect(() => memoryRecords({ maxRecords: 10001 })).toThrow();
  expect(() => memoryRecords({ maxBytes: 0 })).toThrow();
  const store = memoryRecords({ maxBytes: 7, maxRecords: 2 });
  await store.cas("a", null, "界");
  const initial = (await store.get("a"))!;
  await expect(store.casMany([op("a","",initial.version),op("b","abcdef")])).rejects.toMatchObject({ code: "limit" });
  await expect(store.casMany([op("a","",initial.version),op("b",""),op("c","")])).rejects.toMatchObject({ code: "limit" });
  await expect(store.casMany([op("a","",initial.version),op("","")])).rejects.toMatchObject({ code: "invalid" });
  expect(await store.list("")).toEqual(["a"]);
  expect(await store.get("a")).toEqual(initial);
  const values = await store.casMany([op("a","",initial.version), op("a","bad",initial.version), op("b","12345")]);
  expect(values.map(v => v.ok)).toEqual([true,false,true]);
  await store.deletePrefix("b");
  expect(await store.cas("c",null,"12345")).toMatchObject({ok:true});
  await store.delete("a");
  expect(await store.cas("d",null,"")).toMatchObject({ok:true});
});
