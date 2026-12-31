/** Invoked by the Rust selection test. No network, loader may only run on a miss. */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { toolMountPrefix } from "../dist/mounts.js";
import { createSelectionCache } from "../dist/selection.js";
import { sqliteRecords } from "../dist/records.js";

const [, , path, action] = process.argv;
const db = new DatabaseSync(path);
const records = sqliteRecords(db, "inputs");
const cache = createSelectionCache(records, "blue");
const ctx = {
  scope: { application: 'desk "東"', tenant: "north", principal: "reader 📘" },
  sessionId: "s", turnId: "one", signal: new AbortController().signal,
};
const key = { name: "books", revision: "a", lifetime: "session" };
const turn = { ...key, name: "current", lifetime: "turn" };
const tools = ["atlas", "loans"].map(namespace => ({ namespace, tool: { name: "lookup" } }));
const mount = { name: "staff", extension: "books", revision: "v1" };
const bookmark = toolMountPrefix(ctx, mount) + "bookmark";
const miss = () => { throw Error("Unexpected repeated lookup"); };
try {
  if (action === "write") {
    assert.ok((await records.cas(bookmark, null, "chapter-1")).ok);
    const data = await cache.read(ctx, key, ({ operation }) => ({ operation, area: "北", open: true }));
    assert.match(data.operation, /^[a-f0-9]{64}$/);
    await cache.read(ctx, turn, () => 1);
    const offered = await cache.catalog(ctx, key, tools, () => ["atlas.lookup"]);
    assert.deepEqual(offered, [tools[0]]);
  } else {
    assert.equal(action, "read");
    assert.equal((await records.get(bookmark)).value, "chapter-2");
    assert.equal(await records.get(toolMountPrefix(ctx, { ...mount, name: "public" }) + "bookmark"), undefined);
    const next = { ...ctx, turnId: "two" };
    const rotated = { ...key, revision: "b" };
    assert.deepEqual(await cache.read(next, rotated, miss), { entries: [42, null, "🚲"] });
    assert.equal(await cache.read(next, turn, miss), 2);
    assert.deepEqual(await cache.catalog(next, rotated, tools, miss), [tools[1]]);
  }
  assert.equal((await records.list("selection:v1:")).length, 3);
} finally { db.close(); }
