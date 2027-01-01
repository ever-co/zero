/** 035/059 FR-004. Credential-free tests against real, independent SQLite connections. */
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  makeNativeRuntime, nativeCadence, sqliteScheduleProvider, withNativeSchedules,
  type NativeSchedule, type ScheduleDelivery,
} from "./index.js";

const owner = { application: "app", tenant: "org", principal: "caller" };
const once: NativeSchedule = { id: "digest", message: "private", when: { kind: "once", at: 100 } };
const options = { application: owner.application, filename: ":memory:", now: () => 100, dispatch: async () => {} };

describe("native scheduling", () => {
  it("adds only caller operations and preserves request-only behavior without opt-in", async () => {
    const scheduler = await sqliteScheduleProvider(options);
    const agent = {
      async generate(): Promise<never> { throw new Error("not used"); },
      async *stream(): AsyncGenerator<never> { throw new Error("not used"); },
    };
    const base = makeNativeRuntime(agent);
    let viewer = owner;
    const runtime = withNativeSchedules(base, scheduler, () => viewer);
    const facet = runtime.schedules;
    try {
      expect(runtime.requestFacet({ kind: "in-process" })).toBe(agent);
      expect(runtime.capabilities.schedules.provided).toBe(true);
      expect(base.capabilities.schedules.provided).toBe(false);
      expect(() => withNativeSchedules(runtime, scheduler, () => viewer)).toThrow(/already/);
      expect(facet).not.toHaveProperty("tick");
      expect(facet).not.toHaveProperty("retire");
      expect(facet).not.toHaveProperty("declare");
      const daily = { ...once, when: nativeCadence("daily", 0) };
      expect(scheduler.declare(owner, daily)).toBe(true);
      expect(scheduler.declare(owner, daily)).toBe(false);
      expect(facet.cancel(once.id)).toBe(false);
      expect(facet.create(once)).toBe(true);
      expect(facet.create(once)).toBe(false);
      expect(() => facet.create({ ...once, message: "changed" })).toThrow(/conflict/);
      expect(facet.list()).toEqual([{ name: "static/digest", cron: "0 0 * * *" }]);
      expect(facet.entries()).toHaveLength(2);
      for (const other of [{ ...owner, tenant: "org/sub" }, { ...owner, principal: "caller2" }]) {
        viewer = other;
        expect(facet.entries()).toEqual([]);
        expect(facet.cancel(once.id)).toBe(false);
        expect(facet.create(once)).toBe(true);
      }
      viewer = { ...owner, application: "app2" };
      expect(() => facet.entries()).toThrow(/application/);
      viewer = owner;
      expect(facet.cancel(once.id)).toBe(true);
      expect(facet.create(once)).toBe(false);
      expect(scheduler.retire(owner, daily.id)).toBe(true);
      expect(facet.list()).toEqual([]);
      expect(facet.entries().map(row => row.status)).toEqual(["cancelled", "cancelled"]);
      expect(await scheduler.tick()).toHaveLength(2);
    } finally { scheduler.close(); }
  });

  it("scopes dispatch to the application, isolates sources and bounds backlog work", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-schedule-"));
    const filename = join(dir.path, "db");
    let time = 99;
    const deliveries: ScheduleDelivery[] = [];
    const config = {
      ...options, filename, now: () => time,
      dispatch: async (job: ScheduleDelivery) => { deliveries.push(job); },
    };
    const a = await sqliteScheduleProvider(config);
    const b = await sqliteScheduleProvider({ ...config, application: "second" });
    try {
      expect(a.durable).toBe(true);
      a.declare(owner, once);
      a.forCaller(() => owner).create(once);
      b.declare({ ...owner, application: "second" }, once);
      expect(await a.tick()).toEqual([]);
      time = 100;
      expect(await a.tick(1)).toHaveLength(1);
      expect(await a.tick()).toHaveLength(1);
      expect(await a.tick()).toEqual([]);
      expect(deliveries.map(job => job.source).sort()).toEqual(["dynamic", "static"]);
      expect(deliveries.every(job => job.scope.application === "app")).toBe(true);
      expect(await b.tick()).toHaveLength(1);
      expect(new Set(deliveries.map(job => job.occurrenceId)).size).toBe(3);
      expect(deliveries[2]?.scope).toEqual({ ...owner, application: "second" });
    } finally { a.close(); b.close(); }
  });

  it("retries after an external effect with the same idempotency key across restarts", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-schedule-"));
    let time = 100;
    const effects = new Set<string>();
    const config = {
      ...options, filename: join(dir.path, "db"), now: () => time, retryMs: 2000,
      dispatch: async ({ occurrenceId, attempt }: ScheduleDelivery) => {
        if (effects.has(occurrenceId)) return;
        effects.add(occurrenceId);
        if (attempt === 1) throw new Error("remote acknowledged but reply was lost");
      },
    };
    const first = await sqliteScheduleProvider(config);
    const original = first.forCaller(() => owner);
    let key: string;
    try {
      original.create(once);
      const [delivery] = await first.tick();
      expect(delivery?.status).toBe("retry");
      key = delivery!.occurrenceId;
      expect(original.entries()[0]?.dueAt).toBe(100);
    } finally { first.close(); }
    const second = await sqliteScheduleProvider(config);
    try {
      time = 2099;
      expect(await second.tick()).toEqual([]);
      time++;
      expect(await second.tick()).toEqual([{ occurrenceId: key, status: "delivered" }]);
      expect(effects.size).toBe(1);
      const resumed = second.forCaller(() => owner);
      expect(resumed.entries()[0]?.status).toBe("completed");
      expect(resumed.create(once)).toBe(false);
      expect(await second.tick()).toEqual([]);
    } finally { second.close(); }
  });

  it("fences stale workers after lease renewal, expiry and takeover", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "zero-schedule-"));
    let time = 100;
    const config = { ...options, filename: join(dir.path, "db"), now: () => time, leaseMs: 100 };
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const attempts: ScheduleDelivery[] = [];
    const a = await sqliteScheduleProvider({
      ...config, async dispatch(job) { attempts.push(job); await hold; },
    });
    const b = await sqliteScheduleProvider({
      ...config, async dispatch(job) { attempts.push(job); },
    });
    try {
      a.declare(owner, once);
      const pending = a.tick(1);
      const first = attempts[0]!;
      time = 199;
      expect(first.renew()).toBe(true);
      time = 200;
      expect(await b.tick(1)).toEqual([]);
      time = 299;
      expect(first.renew()).toBe(false);
      const occurrenceId = first.occurrenceId;
      expect(await b.tick(1)).toEqual([{ occurrenceId, status: "delivered" }]);
      expect(attempts[1]).toMatchObject({ occurrenceId, dueAt: 100, attempt: 2 });
      release();
      expect(await pending).toEqual([{ occurrenceId, status: "lease-lost" }]);
      expect(await a.tick()).toEqual([]);
      expect(first.renew()).toBe(false);
    } finally { release(); a.close(); b.close(); }
  });

  it("coalesces missed intervals and fences cancellation during delivery", async () => {
    let time = 5599;
    const attempts: ScheduleDelivery[] = [];
    const scheduler = await sqliteScheduleProvider({
      ...options, now: () => time, async dispatch(job) { attempts.push(job); },
    });
    try {
      const facet = scheduler.forCaller(() => owner);
      facet.create({ ...once, when: nativeCadence("every 1s", 100) });
      expect(await scheduler.tick()).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ dueAt: 100, attempt: 1 });
      expect(facet.entries()[0]?.dueAt).toBe(6100);
      time = 6100;
      const active = scheduler.tick();
      expect(facet.cancel(once.id)).toBe(true);
      expect((await active)[0]?.status).toBe("lease-lost");
      expect(attempts[1]).toMatchObject({ dueAt: 6100, attempt: 1 });
      expect(attempts[1]?.occurrenceId).not.toBe(attempts[0]?.occurrenceId);
      expect(facet.entries()[0]?.status).toBe("cancelled");
    } finally { scheduler.close(); }
  });

  it("rejects malformed or oversized inputs and invalid clocks, limits and leases", async () => {
    await expect(sqliteScheduleProvider({ ...options, leaseMs: 0 })).rejects.toThrow(/duration/);
    const scheduler = await sqliteScheduleProvider({ ...options, now: () => NaN });
    try {
      for (const invalid of [
        { ...once, id: "" }, { ...once, message: "😀".repeat(2049) },
        { ...once, when: { kind: "once", at: -1 } as const },
        { ...once, when: { kind: "interval", startAt: 0, everyMs: 10 } as const },
      ]) expect(() => scheduler.declare(owner, invalid)).toThrow();
      expect(() => scheduler.declare({ ...owner, tenant: "a\0b" }, once)).toThrow();
      await expect(scheduler.tick(101)).rejects.toThrow(/limit/);
      await expect(scheduler.tick()).rejects.toThrow(/UTC/);
    } finally { scheduler.close(); }
  });
});
