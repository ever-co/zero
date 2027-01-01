/** 069 FR-005. Exchange one reviewed snapshot with the Rust worker. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Workspace } from "../../../packages/plugins/agent-workspace/dist/index.js";
import { sqliteWorkspace } from "../../../packages/plugins/agent-workspace/dist/sqlite.js";

const { scope, files, calls, review, final } = JSON.parse(readFileSync(
  new URL("../../../docs/specs/069-agent-workspace/workspace-v1.json", import.meta.url), "utf8"));
const [filename, mode] = process.argv.slice(2);
const storage = sqliteWorkspace(filename, scope);
try {
  await assert.rejects(() => storage.load("stranger"), /denied/);
  const loaded = await storage.load(scope);
  if (mode === "change") {
    assert.deepEqual(loaded, files.toSorted((a, b) => a.path < b.path ? -1 : 1));
    const draft = new Workspace({
      files: loaded, scope, calls: 64, signal: new AbortController().signal,
      tools: ["read_file", "write_file", "edit_file", "glob", "grep"],
      authorize: (actor) => actor === scope,
    });
    for (const { request, expected } of calls) assert.deepEqual(draft.call(request.name, request.input), expected);
    assert.deepEqual(draft.review(), review);
    await draft.publish(storage, review);
  } else {
    assert.equal(mode, "reopen");
    assert.deepEqual(loaded, [...final, { path: "z.txt", text: "Updated from Rust." }]);
    assert.equal(await storage.compareExchange(scope, final, files), false);
    assert.deepEqual(await storage.load(scope), loaded);
  }
} finally {
  storage.close();
}
