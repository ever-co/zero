/** 059 FR-004. Independent Node worker sharing the Rust scheduler's SQLite file. */
import assert from "node:assert/strict";
import { sqliteScheduleProvider } from "../dist/scheduler.js";
import { nativeCadence } from "../dist/cadence.js";

const [, , filename, mode, expected] = process.argv;
const owner = { application: "desk", tenant: "north", principal: "Zoë" };
const start = Date.UTC(2026, 2, 7, 14);
const once = { id: "pickup", message: 'Ready 📚\n"North"', when: { kind: "once", at: start } };
const local = { id: "open", message: "Open", when: nativeCadence("0 9 * * *", start, "America/New_York") };
let time = start;
const seen = [];
const scheduler = await sqliteScheduleProvider({
  filename, application: owner.application, leaseMs: 100, retryMs: 20,
  now: () => time,
  async dispatch(job) {
    seen.push({ owner: job.scope, source: job.source, schedule: job.schedule,
      occurrence: job.occurrenceId, attempt: job.attempt, due: job.dueAt, renewed: job.renew() });
    if (mode === "fail") throw new Error("dispatch lost");
  },
});
try {
  const facet = scheduler.forCaller(() => owner);
  if (mode === "fail") {
    assert.equal(facet.create(once), true);
    const tick = await scheduler.tick();
    assert.equal(tick[0].status, "retry");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].attempt, 1);
    process.stdout.write(tick[0].occurrenceId);
  } else if (mode === "pause") {
    assert.equal(facet.pause("pickup"), true);
  } else if (mode === "resume") {
    assert.equal(facet.entries()[0].status, "paused");
    assert.equal(facet.resume("pickup"), true);
  } else if (mode === "takeover") {
    assert.equal(facet.create(once), false);
    assert.equal(scheduler.declare(owner, local), false);
    assert.equal(facet.entries().find(x => x.id === "pickup").status, "completed");
    assert.equal(facet.cancel(local.id), false);
    time += 169;
    assert.deepEqual(await scheduler.tick(), []);
    time++;
    assert.deepEqual(await scheduler.tick(), [{ occurrenceId: expected, status: "delivered" }]);
    assert.deepEqual(seen, [{ owner, schedule: local, source: "static", occurrence: expected,
      due: start, attempt: 2, renewed: true }]);
    assert.equal(facet.entries().find(x => x.id === local.id).dueAt, Date.UTC(2026, 2, 8, 13));
  } else {
    assert.equal(mode, "cancel");
    assert.equal(scheduler.retire(owner, local.id), true);
    assert.equal(facet.entries().find(x => x.id === local.id).status, "cancelled");
  }
} finally { scheduler.close(); }
