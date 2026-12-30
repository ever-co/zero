/** 073 T001–002. Atomic storage and literal prefix matching. */
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { sqliteRecords } from "../src/records.js";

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
