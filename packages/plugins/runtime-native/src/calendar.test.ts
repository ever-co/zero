/** 059 FR-004. Shared local calendar cases and legacy worker compatibility. */
import { readFileSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it, expect } from "vitest";
import { dueTime, normalizeCadence } from "./cadence.js";
import { nativeCadence, sqliteScheduleProvider, type NativeCadence } from "./index.js";

const cases = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/059-agent-operations/cadence-v1.json", import.meta.url), "utf8",
)) as { name: string; when: NativeCadence; completed?: number; invalid?: boolean; due?: number | null }[];

for (const test of cases) {
  it("shared calendar " + test.name, () => {
    const run = () => dueTime(normalizeCadence(test.when), test.completed);
    if (test.invalid) expect(run).toThrow();
    else expect(run()).toBe(test.due);
  });
}

it("isolates named calendars from legacy UTC workers and preserves natural local times", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "schedule-"));
  const filename = join(dir.path, "timing.db");
  const owner = { application: "desk", tenant: "north", principal: "pat" };
  const time = Date.UTC(2026, 2, 7, 14);
  const seen: string[] = [];
  const scheduler = await sqliteScheduleProvider({
    filename, application: owner.application, now: () => time,
    async dispatch(delivery) {
      expect(delivery.scope).toEqual(owner);
      seen.push(delivery.schedule.id);
    },
  });
  const reader = new DatabaseSync(filename);
  try {
    const facet = scheduler.forCaller(() => owner);
    const zone = "America/New_York";
    const when = nativeCadence("0 9 * * *", time, zone);
    facet.create({ id: "local", message: "open", when });
    facet.create({ id: "utc", message: "utc", when: nativeCadence("0 14 * * *", time, "UTC") });
    expect(facet.list()).toContainEqual({ name: "dynamic/local", cron: "0 9 * * *", timezone: zone });
    const legacy = reader.prepare("SELECT definition FROM ever_zero_schedules WHERE app = ?").all(owner.application);
    expect(legacy).toEqual([{ definition: JSON.stringify({
      id: "utc", message: "utc", when: { kind: "cron", startAt: time, cron: "0 14 * * *" },
    }) }]);
    expect(() => nativeCadence("every 1h", time, zone)).toThrow();
    expect((await scheduler.tick()).map(x => x.status)).toEqual(["delivered", "delivered"]);
    expect(seen.sort()).toEqual(["local", "utc"]);
    expect(facet.entries().find(x => x.id === "local")?.dueAt).toBe(Date.UTC(2026, 2, 8, 13));
    expect(facet.cancel("local")).toBe(true);
  } finally { reader.close(); scheduler.close(); }
});

it("revalidates the creator on retry, skips a denied occurrence and resumes recurring work", async () => {
  const owner = { tenant: "north", application: "app", principal: "pat" };
  let now = 100;
  const attempts: string[] = [];
  const delivered: string[] = [];
  const scheduler = await sqliteScheduleProvider({
    application: owner.application, filename: ":memory:", retryMs: 20, now: () => now,
    async authorize(check) {
      attempts.push(check.occurrenceId);
      if (attempts.length === 1) throw new Error("temporary identity outage");
      return attempts.length > 2 && check.scope.principal === owner.principal;
    },
    async dispatch(job) { delivered.push(job.occurrenceId); },
  });
  try {
    const own = scheduler.forCaller(() => owner);
    own.create({ id: "nudge", message: "private", when: nativeCadence("every 1s", now) });
    expect((await scheduler.tick())[0]?.status).toBe("retry");
    now += 20;
    expect((await scheduler.tick())[0]?.status).toBe("denied");
    expect(delivered).toEqual([]);
    expect(attempts[0]).toBe(attempts[1]);
    expect(own.entries()[0]?.dueAt).toBe(1100);
    now = 1100;
    expect((await scheduler.tick())[0]?.status).toBe("delivered");
    expect(delivered).toEqual([attempts[2]]);
    expect(attempts[2]).not.toBe(attempts[1]);
  } finally { scheduler.close(); }
});

it("fences an in-flight lookup and never revives a cancelled schedule", async () => {
  const owner = { tenant: "north", application: "app", principal: "pat" };
  let pause = () => false;
  let dispatched = 0;
  const scheduler = await sqliteScheduleProvider({
    application: owner.application, filename: ":memory:", now: () => 10,
    async authorize() { return pause(); },
    async dispatch() { dispatched++; },
  });
  try {
    const own = scheduler.forCaller(() => owner);
    const other = scheduler.forCaller(() => ({ ...owner, principal: "other" }));
    own.create({ id: "nudge", message: "private", when: { kind: "once", at: 10 } });
    expect(other.pause("nudge")).toBe(false);
    pause = () => own.pause("nudge");
    expect((await scheduler.tick())[0]?.status).toBe("lease-lost");
    expect(own.entries()[0]?.status).toBe("paused");
    expect(other.resume("nudge")).toBe(false);
    expect(await scheduler.tick()).toEqual([]);
    expect(own.resume("nudge")).toBe(true);
    expect(own.pause("nudge")).toBe(true);
    expect(own.cancel("nudge")).toBe(true);
    expect(own.resume("nudge")).toBe(false);
    expect(dispatched).toBe(0);
  } finally { scheduler.close(); }
});
