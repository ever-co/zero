/** 060 FR-010. Built local adapter, launched by the Rust integration test. */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createDelegation, sqliteTaskJournal } from "../dist/index.js";

const db = new DatabaseSync(process.argv[2], { timeout: 5000 });
const dispatch = await createDelegation(async () => ({
  root: { application: "desk", tenant: "小組", principal: "reader", runId: "run" },
  deadline: Number(process.argv[3]), steps: 4, cost: 12, maxDepth: 2,
  gate: { async check() { return { allow: true }; } },
  tools: {
    read: {
      name: "read", source: "wired",
      inputSchema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      execute: async value => value,
    },
  },
  agents: {
    review: {
      tools: ["read"], maxSteps: 2, costPerStep: 3,
      async executor({ report }) {
        report(55);
        return new Promise(() => {});
      },
    },
  },
}), sqliteTaskJournal(db, "test-v1"));
const first = dispatch.tasks.assignment("rust");
assert.equal(first.progress, 20);
assert.deepEqual(first.tools, ["read"]);
dispatch.tasks.cancel(first.childId);
let key;
await assert.rejects(dispatch.tasks.publishOne(async msg => {
  key = msg.key;
  throw new Error("simulate acknowledgement loss");
}), { code: "execution" });
const other = dispatch.assign("typescript", { agent: "review", tools: ["read"], prompt: "review" });
assert.deepEqual(dispatch.remaining(), { steps: 0, cost: 0 });
const timeout = setTimeout(() => { throw new Error("Rust worker did not cancel"); }, 15_000);
console.log(key);
await assert.rejects(other.result, { code: "cancelled" });
clearTimeout(timeout);
db.close();
