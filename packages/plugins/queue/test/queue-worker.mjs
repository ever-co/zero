/** 061 FR-012. A separate TypeScript queue process launched by the Rust conformance suite. */
import assert from "node:assert/strict";
import { Database } from "node:sqlite";
import { sqliteQueue } from "@ever-zero/queue/sqlite";
import { bindScheduledRoute, scheduleNamespace } from "@ever-zero/queue/schedules";

const [, , file, mode, expected] = process.argv;
const scope = { application: "desk", tenant: "north", principal: "reader", queue: "refresh" };
const db = new Database(file);
try {
  const queue = sqliteQueue(db, { scope, allow: () => true });
  const identity = { id: "sched_one", name: "opening", binding: "rev1" };
  if (mode === "publish") {
    const route = { ...identity, scope, job: { kind: "rebake", ref: "page:home" } };
    const admit = bindScheduledRoute(route, queue, async () => true);
    const result = await admit({ ...identity, namespace: scheduleNamespace(scope), execution: expected });
    process.stdout.write(result.operationId);
  } else {
    const received = [];
    const result = await queue.poll(async message => {
      received.push(message);
      return mode === "retry" ? "retry" : "ack";
    });
    assert.equal(result, mode);
    if (mode === "ack" || mode === "retry") {
      assert.equal(received.length, 1);
      assert.equal(received[0].operationId, expected);
      assert.equal(received[0].job.ref, "page:home");
      assert.equal(received[0].job.kind, "rebake");
      process.stdout.write(String(received[0].attempt));
    } else {
      assert.equal(received.length, 0);
    }
  }
} finally {
  db.close();
}
