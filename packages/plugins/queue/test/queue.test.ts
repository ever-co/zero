import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sqlite from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JobHandler, QueueGrant } from "../src/index.js";
import { sqliteJournal, sqliteQueue } from "../src/sqlite.js";

// Node 26 exposes Database. The current declaration package still uses its older type name.
const { Database } = sqlite as typeof sqlite & { Database: typeof sqlite.DatabaseSync };
const grant: QueueGrant = {
  scope: { application: "site", tenant: "north", principal: "worker", queue: "jobs" },
  allow: () => true, retrySeconds: 2, maxAttempts: 2,
};
const job = { kind: "rebake", ref: "pages:home", key: "revision-4" } as const;

afterEach(() => { vi.useRealTimers(); });

describe("durable queue", () => {
  it("recovers file-backed jobs and suppresses duplicate publishes across restarts", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "zero-queue-")), "worker.db");
    const producer = new Database(path);
    const outbox = sqliteQueue(producer, grant);
    const receipt = await outbox.publish(job);
    producer.close();
    const worker = new Database(path);
    const inbox = sqliteQueue(worker, grant);
    expect(await inbox.publish(job)).toEqual(receipt);
    const handle = vi.fn<JobHandler>(async () => "ack");
    expect(await inbox.poll(handle)).toBe("ack");
    expect(handle).toHaveBeenCalledWith({ job, attempt: 1, ...receipt });
    worker.close();
    const next = new Database(path);
    const recovered = sqliteQueue(next, grant);
    await recovered.publish(job);
    expect(await recovered.poll(handle)).toBe("idle");
    expect(handle).toHaveBeenCalledOnce();
    next.close();
  });

  it.each(["tenant", "application", "principal", "queue"])("partitions by %s", async key => {
    using db = new Database(":memory:");
    const one = sqliteQueue(db, grant);
    const other = sqliteQueue(db, { ...grant, scope: { ...grant.scope, [key]: "different" } });
    const first = await one.publish(job);
    expect(await other.poll(async () => "ack")).toBe("idle");
    expect(await other.publish(job)).not.toEqual(first);
    expect(await one.poll(async () => "ack")).toBe("ack");
    expect(await other.poll(async () => "ack")).toBe("ack");
  });

  it("keeps claims and publication out of a host transaction", async () => {
    using db = new Database(":memory:");
    const queue = sqliteQueue(db, grant);
    db.exec("BEGIN");
    await expect(queue.publish(job)).rejects.toThrow(/configuration/);
    db.exec("COMMIT");
    await queue.publish(job);
    db.exec("BEGIN");
    await expect(queue.poll(async () => "ack")).rejects.toThrow(/configuration/);
    db.exec("COMMIT");
    expect(await queue.poll(async () => "ack")).toBe("ack");
  });

  it("quarantines a stored operation whose key changed", async () => {
    using db = new Database(":memory:");
    const queue = sqliteQueue(db, grant);
    await queue.publish(job);
    db.exec("UPDATE zero_queue_jobs SET body = json_set(body, '$.job.key', 'other')");
    const handle = vi.fn<JobHandler>(async () => "ack");
    expect(await queue.poll(handle)).toBe("quarantined");
    expect(handle).not.toHaveBeenCalled();
    expect(db.prepare("SELECT reason FROM zero_queue_receipts").get()).toEqual({ reason: "malformed" });
  });

  it("denies incomplete grants, arbitrary payloads, and revoked permissions", async () => {
    using db = new Database(":memory:");
    expect(() => sqliteQueue(db, { ...grant, scope: { ...grant.scope, tenant: " " } }))
      .toThrow(/configuration/);
    const allow = vi.fn(() => false);
    const queue = sqliteQueue(db, { ...grant, allow });
    await expect(queue.publish(job)).rejects.toThrow(/permission/);
    const unsafe = { ...job, source: "embedded code" };
    await expect(queue.publish(unsafe)).rejects.toThrow(/message/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'zero_queue_%'").all()).toEqual([]);
    allow.mockReturnValueOnce(true);
    await queue.publish(job);
    const handle = vi.fn<JobHandler>(async () => "ack");
    await expect(queue.poll(handle)).rejects.toThrow(/permission/);
    allow.mockReturnValueOnce(true);
    await expect(queue.poll(handle)).rejects.toThrow(/permission/);
    expect(handle).not.toHaveBeenCalled();
  });

  it("delays retries and quarantines exhausted jobs without retaining the failure text", async () => {
    vi.useFakeTimers();
    using db = new Database(":memory:");
    const queue = sqliteQueue(db, grant);
    const receipt = await queue.publish({ ...job, kind: "task" });
    const handle = vi.fn<JobHandler>(async () => { throw new Error("private provider details"); });
    expect(await queue.poll(handle)).toBe("retry");
    vi.advanceTimersByTime(1999);
    expect(await queue.poll(handle)).toBe("idle");
    vi.advanceTimersByTime(1);
    expect(await queue.poll(handle)).toBe("quarantined");
    expect(await queue.poll(handle)).toBe("idle");
    expect(handle.mock.calls.map(([delivery]) => delivery.attempt)).toEqual([1, 2]);
    const entry = db.prepare("SELECT operation, status, reason FROM zero_queue_receipts").get();
    expect(entry).toEqual({ operation: receipt.operationId, status: "quarantined", reason: "exhausted" });
  });

  it("fences an expired worker after another consumer has reclaimed the lease", async () => {
    vi.useFakeTimers();
    const path = join(mkdtempSync(join(tmpdir(), "zero-leases-")), "worker.db");
    using one = new Database(path);
    using two = new Database(path);
    const first = sqliteQueue(one, grant);
    const second = sqliteQueue(two, grant);
    await first.publish(job);
    let release!: () => void;
    let entered!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const old = first.poll(async () => { entered(); await pending; return "ack"; });
    await ready;
    expect(await second.poll(async () => "ack")).toBe("idle");
    vi.advanceTimersByTime(300_001);
    const current = vi.fn<JobHandler>(async () => "ack");
    expect(await second.poll(current)).toBe("ack");
    expect(current.mock.calls[0]![0].attempt).toBe(2);
    release();
    await expect(old).rejects.toThrow(/lease/);
    expect(await first.poll(current)).toBe("idle");
  });

  it("serializes concurrent claims by operation across separate journal instances", async () => {
    using db = new Database(":memory:");
    const one = sqliteJournal(db);
    const two = sqliteJournal(db);
    const receipt = { partition: "partition", operationId: "operation", attempt: 1 };
    const effect = vi.fn(async () => ({ status: "ack" as const }));
    const first = one.once(receipt, effect);
    const competing = two.once(receipt, effect);
    expect(await competing).toBe("retry");
    expect(await first).toBe("ack");
    expect(await two.once(receipt, effect)).toBe("duplicate");
    expect(effect).toHaveBeenCalledOnce();
  });

  it("suppresses replay after a crash between journal persistence and final acknowledgement", async () => {
    using db = new Database(":memory:");
    const queue = sqliteQueue(db, grant);
    await queue.publish(job);
    const handle = vi.fn<JobHandler>(async () => "ack");
    await queue.poll(handle);
    db.exec("UPDATE zero_queue_jobs SET settled = 0, available = 0");
    expect(await queue.poll(handle)).toBe("duplicate");
    expect(handle).toHaveBeenCalledOnce();
  });

  it.each(["malformed", "foreign", "rejected"])("persists a %s dead letter before moving on", async reason => {
    using db = new Database(":memory:");
    const queue = sqliteQueue(db, grant);
    await queue.publish(job);
    if (reason !== "rejected") {
      const bad = reason === "malformed" ? "{" : JSON.stringify({ v: 1, partition: "another", job });
      db.prepare("UPDATE zero_queue_jobs SET body = ?").run(bad);
    }
    const handle = vi.fn<JobHandler>(async () => "reject");
    expect(await queue.poll(handle)).toBe("quarantined");
    expect(handle).toHaveBeenCalledTimes(reason === "rejected" ? 1 : 0);
    expect(db.prepare("SELECT reason FROM zero_queue_receipts").get()).toEqual({ reason });
    expect(await queue.poll(handle)).toBe("idle");
  });
});
