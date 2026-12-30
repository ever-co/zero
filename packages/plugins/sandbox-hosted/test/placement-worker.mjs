/** 072 T002. Called by rust/agent/tests/sandboxes.rs against the shared test database. */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { sqlitePlacements } from "../dist/sessions.js";

const [, , file, step, generation] = process.argv;
const owner = { installation: "books", tenant: "site", principal: "Zoë", session: "desk-1" };
const db = new DatabaseSync(file);
try {
  const journal = sqlitePlacements(db);
  const begin = request => journal.begin(owner, "local", request, 60000);
  const start = { kind: "start", template: "v2" };
  if (step === "busy") {
    assert.throws(() => begin(start), { code: "busy" });
  } else if (step === "recover") {
    const work = begin(start);
    assert.equal(work.job, "recover");
    assert.equal(work.generation, generation);
    assert.equal(work.template, "v1");
    journal.finish(work, { kind: "ready", machine: "vm1" });
  } else if (step === "wake") {
    assert.equal(begin({ kind: "idle", generation }), undefined);
    const work = begin({ kind: "resume", generation });
    assert.equal(work.job, "attach");
    journal.finish(work, { kind: "ready", machine: "vm1" });
    const close = begin({ kind: "end", generation });
    assert.equal(close.job, "end");
    journal.finish(close, { kind: "failed" });
  } else {
    assert.equal(step, "stale");
    assert.throws(() => begin({ kind: "end", generation }), { code: "stale" });
    const work = begin(start);
    assert.equal(work.machine, "vm2");
    journal.finish(work, { kind: "ready", machine: "vm2" });
  }
} finally {
  db.close();
}
