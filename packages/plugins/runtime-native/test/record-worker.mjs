/** 073 T002. Called by the Rust test using a dedicated temporary database. */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { sqliteRecords } from "../dist/records.js";

const [, , file, version] = process.argv;
const db = new DatabaseSync(file);
try {
  const store = sqliteRecords(db, "desk");
  const key = "lines:書架/1";
  assert.deepEqual(await store.get(key), { version, value: "rust" });
  const result = await store.casMany([
    { key, expectedVersion: version, value: "TypeScript" },
    { key, expectedVersion: version, value: "obsolete" },
    { key: "lines:書架/2", expectedVersion: null, value: "new" },
  ]);
  assert.deepEqual(result.map(r => r.ok), [true, false, true]);
  process.stdout.write(result[0].version);
} finally {
  db.close();
}
