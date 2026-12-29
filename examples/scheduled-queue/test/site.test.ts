import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sqlite from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NativeSessionScope } from "@ever-zero/runtime-native";
import { sqliteJournal, sqliteQueue } from "@ever-zero/queue/sqlite";
import { openSite } from "../src/site.js";

const { Database } = sqlite as typeof sqlite & { Database: typeof sqlite.DatabaseSync };
const north = { application: "site", tenant: "north", principal: "publisher" };
const south = { ...north, tenant: "south" };
const at = Date.UTC(2026, 11, 1, 0, 0);
const interval = { kind: "interval", startAt: at, everyMs: 60_000 } as const;
let filename: string;
beforeEach(() => {
  filename = join(mkdtempSync(join(tmpdir(), "zero-refresh-")), "test.db");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
});
afterEach(() => { vi.useRealTimers(); });

function allowed(scope: NativeSessionScope) {
  return ["north", "south"].includes(scope.tenant) && scope.principal === north.principal;
}

async function connect(authorize = allowed) {
  const host = await openSite({ filename, application: north.application, now: Date.now, authorize });
  return { ...host, [Symbol.dispose]: host.close };
}

function pausedRender() {
  let entered!: () => void;
  let release!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const pending = new Promise<void>(resolve => { release = resolve; });
  return {
    ready, release,
    render: async () => { entered(); await pending; return "slow"; },
  };
}

describe("native scheduling with durable queue handoff", () => {
  it("restarts after enqueue and commits once across two independent workers", async () => {
    {
      using source = await connect();
      const page = source.forOwner(north);
      expect(page.schedule({ kind: "once", at })).toBe(true);
      const [tick] = await source.tick();
      expect(tick?.status).toBe("delivered");
      expect(page.page()).toBeUndefined();
      expect(page.effects()[0]?.state).toBe("pending");
    }
    {
      using first = await connect();
      using second = await connect();
      expect(await first.tick()).toEqual([]);
      const render = vi.fn(async () => "first page");
      const results = await Promise.all([
        first.forOwner(north).poll(render), second.forOwner(north).poll(render),
      ]);
      expect(results.sort()).toEqual(["ack", "idle"]);
      expect(render).toHaveBeenCalledOnce();
    }
    using reader = await connect();
    expect(reader.forOwner(north).page()).toEqual({ due: at, body: "first page" });
    expect(reader.forOwner(north).effects()).toHaveLength(1);
  });

  it("reconciles an accepted enqueue when the scheduler loses its lease before completion", async () => {
    using observer = new Database(filename);
    const published = () => observer.prepare(
      "SELECT name FROM sqlite_master WHERE name = 'zero_queue_jobs'",
    ).get() && observer.prepare("SELECT 1 FROM zero_queue_jobs").get();
    const source = await openSite({
      filename, application: north.application, authorize: allowed,
      // Move only the producer clock once the enqueue is durable, before tick can finish.
      now: () => published() ? at + 60_001 : at,
    });
    let occurrence: string;
    try {
      source.forOwner(north).schedule({ kind: "once", at });
      const [lost] = await source.tick();
      expect(lost?.status).toBe("lease-lost");
      occurrence = lost!.occurrenceId;
    } finally { source.close(); }

    using retry = await connect();
    const page = retry.forOwner(north);
    const render = vi.fn(async () => "reconciled");
    expect(await page.poll(render)).toBe("retry");
    expect(render).not.toHaveBeenCalled();
    vi.setSystemTime(at + 60_001);
    expect(await retry.tick()).toEqual([{ occurrenceId: occurrence, status: "delivered" }]);
    expect(await page.poll(render)).toBe("ack");
    expect(await page.poll(render)).toBe("idle");
    expect(render).toHaveBeenCalledOnce();
    expect(page.effects()).toMatchObject([{ state: "published", attempt: 2 }]);
  });

  it("isolates identical schedule names and rejects an occurrence forged for another owner", async () => {
    using host = await connect();
    for (const owner of [{ ...north, tenant: "unknown" }, { ...north, principal: "admin" },
      { ...north, application: "other" }]) expect(() => host.forOwner(owner)).toThrow(/denied/);
    const a = host.forOwner(north);
    const b = host.forOwner(south);
    a.schedule({ kind: "once", at });
    const [tick] = await host.tick();
    const render = vi.fn(async () => "south page");
    expect(await b.poll(render)).toBe("idle");

    using db = new Database(filename);
    const forged = sqliteQueue(db, {
      scope: { ...south, queue: "scheduled-rebakes" }, allow: () => true,
    });
    await forged.publish({ kind: "rebake", ref: "site:home", key: tick!.occurrenceId });
    expect(await b.poll(render)).toBe("quarantined");
    expect(render).not.toHaveBeenCalled();
    b.schedule({ kind: "once", at });
    await host.tick();
    await b.poll(render);
    expect(a.page()).toBeUndefined();
    await a.poll(async () => "north page");
    expect(a.page()?.body).toBe("north page");
    expect(b.page()?.body).toBe("south page");
  });

  it("keeps a newer version when an earlier occurrence finishes late", async () => {
    using first = await connect();
    using second = await connect();
    const page = first.forOwner(north);
    page.schedule(interval);
    await first.tick();
    const slow = pausedRender();
    const pending = page.poll(slow.render);
    await slow.ready;
    vi.setSystemTime(at + 60_000);
    await second.tick();
    expect(await second.forOwner(north).poll(async () => "new")).toBe("ack");
    slow.release();
    expect(await pending).toBe("ack");
    expect(page.page()).toEqual({ due: at + 60_000, body: "new" });
    expect(page.effects().map(x => x.state)).toEqual(["superseded", "published"]);
  });

  it("fences an expired attempt that finishes after takeover of the same occurrence", async () => {
    using first = await connect();
    using second = await connect();
    const page = first.forOwner(north);
    page.schedule({ kind: "once", at });
    await first.tick();
    const slow = pausedRender();
    const pending = page.poll(slow.render);
    await slow.ready;
    vi.setSystemTime(at + 300_001);
    expect(await second.forOwner(north).poll(async () => "replacement")).toBe("ack");
    slow.release();
    await expect(pending).rejects.toThrow(/lease/);
    expect(page.page()?.body).toBe("replacement");
    expect(page.effects()).toMatchObject([{ state: "published", attempt: 2 }]);
  });

  it("observes the committed effect after a crash before journal acknowledgement", async () => {
    using source = await connect();
    const page = source.forOwner(north);
    page.schedule({ kind: "once", at });
    await source.tick();
    using db = new Database(filename);
    sqliteJournal(db);
    db.exec(`CREATE TRIGGER lose_first_ack BEFORE UPDATE ON zero_queue_receipts
      WHEN NEW.status = 'ack' AND NEW.attempt = 1 BEGIN SELECT RAISE(FAIL, 'lost ack'); END`);
    const render = vi.fn(async () => "persistent");
    await expect(page.poll(render)).rejects.toThrow(/lost ack/);
    expect(page.page()?.body).toBe("persistent");
    vi.setSystemTime(at + 300_001);
    using retry = await connect();
    expect(await retry.forOwner(north).poll(render)).toBe("ack");
    expect(render).toHaveBeenCalledOnce();
    expect(page.effects()).toHaveLength(1);
  });

  it("discards a late render when the owner retires the schedule", async () => {
    using host = await connect();
    const page = host.forOwner(north);
    page.schedule(interval);
    await host.tick();
    const slow = pausedRender();
    const pending = page.poll(slow.render);
    await slow.ready;
    expect(page.retire()).toBe(true);
    slow.release();
    expect(await pending).toBe("ack");
    expect(page.page()).toBeUndefined();
    expect(page.effects()[0]?.state).toBe("retired");
  });

  it("checks the live grant again at commit and recovers after access returns", async () => {
    let permit = true;
    using host = await connect(scope => permit && allowed(scope));
    const page = host.forOwner(north);
    page.schedule({ kind: "once", at });
    await host.tick();
    expect(await page.poll(async () => { permit = false; return "discard"; })).toBe("retry");
    expect(() => page.page()).toThrow(/denied/);
    permit = true;
    expect(page.page()).toBeUndefined();
    vi.setSystemTime(at + 30_001);
    expect(await page.poll(async () => "recovered")).toBe("ack");
    expect(page.page()?.body).toBe("recovered");
  });
});
