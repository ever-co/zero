/** 069 FR-005 · opt-in durable private collections. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { sqliteWorkspace } from "../src/sqlite.js";

it("reopens a single scope and rejects stale or malformed data", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "zero-snap-")), "draft");
  const scope = "editor";
  const files = [{ path: "note.txt", text: "遅い 🌕\n" }];
  expect(() => sqliteWorkspace("relative", scope)).toThrow("invalid");
  const first = sqliteWorkspace(file, scope);
  const other = sqliteWorkspace(file, "other");
  try {
    expect(await first.compareExchange(scope, [], files)).toBe(true);
    expect(await other.load("other")).toEqual([]);
    await expect(other.load(scope)).rejects.toThrow("denied");
    await expect(other.compareExchange(scope, files, [])).rejects.toThrow("denied");
  } finally { first.close(); other.close(); }

  const next = sqliteWorkspace(file, scope);
  try {
    expect(await next.load(scope)).toEqual(files);
    expect(await next.compareExchange(scope, [], files)).toBe(false);
    const db = new DatabaseSync(file);
    try { db.exec("UPDATE ever_zero_workspace_v1 SET files='[]'"); }
    finally { db.close(); }
    await expect(next.load(scope)).rejects.toThrow("storage");
    await expect(next.compareExchange(scope, [], files)).rejects.toThrow("indeterminate");
  } finally { next.close(); }
}, 20_000);
