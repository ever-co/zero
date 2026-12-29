/** 060 FR-007–009 · independent writers, shared ceilings and terminal notices. */
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sqliteQueue } from "@ever-zero/queue/sqlite";
import { afterEach, expect, it, vi } from "vitest";
import {
  createDelegation, sqliteTaskJournal, type BackgroundChild, type ChildGrant,
  type Invocation, type RootGrant, type TaskNotice,
} from "../src/index.js";
import { fixture, ask, output } from "./fixtures.js";

function worker(host: RootGrant, db: DatabaseSync, policy = "review-v1") {
  return createDelegation(async () => host, sqliteTaskJournal(db, policy));
}
function workspace() {
  const dir = mkdtempDisposableSync(join(tmpdir(), "zero-board-"));
  const file = join(dir.path, "tasks.sqlite");
  const a = new DatabaseSync(file);
  const b = new DatabaseSync(file);
  return { file, a, b, [Symbol.dispose]() {
    if (a.isOpen) a.close();
    if (b.isOpen) b.close();
    dir.remove();
  } };
}

afterEach(() => { vi.useRealTimers(); });

it("shares the final reservation, reopens once, and never saves private content", async () => {
  using db = workspace();
  const execute = vi.fn(async () => output);
  const { host } = fixture(execute, { steps: 2, cost: 6 });
  const a = await worker(host, db.a);
  const b = await worker(host, db.b);
  const first = a.assign("private-assignment-id", { ...ask, tools: ["read"] });
  expect(b.tasks.assignment("private-assignment-id")).toMatchObject({
    childId: first.id, agent: "review", tools: ["read"], progress: 0, status: "running",
  });
  expect(() => b.assign("private-assignment-id", ask)).toThrow("(duplicate)");
  await expect(b.run(ask)).rejects.toMatchObject({ code: "budget" });
  expect(b.remaining()).toEqual({ steps: 0, cost: 0 });
  await expect(first.result).resolves.toEqual(output.plan);
  db.a.close();
  db.b.close();
  using next = new DatabaseSync(db.file);
  const reopened = await worker(host, next);
  expect(reopened.tasks.inspect(first.id)).toMatchObject({ status: "completed", progress: 100 });
  expect(() => reopened.assign("private-assignment-id", ask)).toThrow("(duplicate)");
  await expect(reopened.run(ask)).rejects.toMatchObject({ code: "budget" });
  expect(execute).toHaveBeenCalledOnce();
  const data = readFileSync(db.file, "utf8");
  for (const secret of [ask.prompt, "private-assignment-id", "untrusted", host.root.principal]) {
    expect(data).not.toContain(secret);
  }
});

it("binds limits, policy and identity before charging", async () => {
  using db = workspace();
  const { host } = fixture(async () => output);
  const a = await worker(host, db.a);
  for (const patch of [{ deadline: host.deadline + 1 }, { steps: 7 }, { cost: 19 }, { maxDepth: 3 }]) {
    await expect(worker({ ...host, ...patch }, db.b)).rejects.toMatchObject({ code: "grant" });
  }
  await expect(worker(host, db.b, "v2")).rejects.toMatchObject({ code: "grant" });
  for (const bad of ["", " ", "a\0b", "👋".repeat(129)]) {
    expect(() => a.assign(bad, ask)).toThrow("(grant)");
  }
  expect(a.remaining()).toEqual({ steps: 6, cost: 18 });
  const job = a.assign("x", ask);
  const foreign = await worker({ ...host, root: { ...host.root, principal: "guest" } }, db.b);
  expect(foreign.tasks.inspect(job.id)).toBeUndefined();
  expect(foreign.tasks.assignment("x")).toBeUndefined();
  foreign.tasks.cancel(job.id);
  await job.result;
  expect(await foreign.tasks.publishOne(vi.fn())).toBe(false);
  expect(foreign.remaining()).toEqual({ steps: 6, cost: 18 });
});

it("remotely fences a child tree before the next poll and leaves a sibling live", async () => {
  using db = workspace();
  let complete!: (result: typeof output) => void;
  const slow = new Promise<typeof output>(resolve => { complete = resolve; });
  let subtask!: BackgroundChild;
  let sub!: Invocation;
  const { host, execute } = fixture(async call => {
    if (call.prompt === "sibling") return output;
    if (call.grant.depth === 1) subtask = call.children.start({ ...ask, tools: ["read"] });
    else sub = call;
    return slow;
  });
  const a = await worker(host, db.a);
  const b = await worker(host, db.b);
  const parent = a.assign("branch", { ...ask, tools: ["read"] });
  const sibling = b.assign("sibling", { ...ask, prompt: "sibling" });
  sub.report!(30);
  for (const n of [29, 100, -1, 0.1, NaN]) expect(() => sub.report!(n)).toThrow("(grant)");
  expect(b.tasks.inspect(subtask.id!)).toMatchObject({ parent: parent.id, progress: 30, depth: 2 });
  b.tasks.cancel(parent.id);
  expect(a.tasks.inspect(subtask.id!)).toMatchObject({ status: "cancelled", progress: 30 });
  expect(() => sub.report!(31)).toThrow("(cancelled)");
  await expect(sub.options.tools.read!.execute!("late")).rejects.toMatchObject({ code: "cancelled" });
  expect(execute).not.toHaveBeenCalled();
  complete(output);
  for (const pending of [parent, subtask]) await expect(pending.result).rejects.toMatchObject({ code: "cancelled" });
  await expect(sibling.result).resolves.toEqual(output.plan);
  expect(a.tasks.inspect(sibling.id)?.status).toBe("completed");
  expect(a.remaining()).toEqual({ steps: 0, cost: 0 });
});

it("interrupts a waiting executor, prevents new admissions and preserves the cancellation", async () => {
  using db = workspace();
  vi.useFakeTimers();
  let active!: AbortSignal;
  const { host } = fixture(async ({ options }) => {
    active = options.signal;
    return new Promise(() => {});
  });
  const a = await worker(host, db.a);
  const b = await worker(host, db.b);
  const job = a.assign("in-flight", ask);
  b.cancel();
  await vi.advanceTimersByTimeAsync(150);
  await expect(job.result).rejects.toMatchObject({ code: "cancelled" });
  expect(active.aborted).toBe(true);
  await expect(a.run(ask)).rejects.toMatchObject({ code: "cancelled" });
  expect((await worker(host, db.b)).tasks.inspect(job.id)?.status).toBe("cancelled");
});

it("quarantines uncertain work after a crash, never refunds it and expires abandoned siblings", async () => {
  using db = workspace();
  vi.useFakeTimers();
  const { host } = fixture(async () => output);
  const a = sqliteTaskJournal(db.a, "review-v1").open(host);
  const grant: ChildGrant = {
    root: host.root, childId: "a", agent: "review", tools: ["read"], depth: 1,
    steps: 2, cost: 6, deadline: host.deadline,
  };
  a.reserve(grant, undefined, "a");
  a.reserve({ ...grant, childId: "b" }, undefined, "b");
  db.a.close();
  const b = await worker(host, db.b);
  b.tasks.abandon("a");
  expect(() => b.assign("a", ask)).toThrow("(duplicate)");
  expect(b.remaining()).toEqual({ steps: 2, cost: 6 });
  vi.setSystemTime(host.deadline);
  expect(b.tasks.inspect("a")?.status).toBe("indeterminate");
  expect(b.tasks.inspect("b")?.status).toBe("expired");
  expect(() => b.assign("c", ask)).toThrow("(deadline)");
  const messages: TaskNotice[] = [];
  while (await b.tasks.publishOne(async msg => { messages.push(msg); })) {}
  expect(messages.map(m => m.status)).toEqual(["indeterminate", "expired"]);
});

it("retries a lost acknowledgement with one visible effect in a separately authorized queue", async () => {
  using db = workspace();
  using jobs = new DatabaseSync(":memory:");
  const { host } = fixture(async () => output);
  const a = await worker(host, db.a);
  const b = await worker(host, db.b);
  const job = a.assign("done", ask);
  await job.result;
  let allowed = false;
  const sink = sqliteQueue(jobs, {
    scope: { ...host.root, queue: "done" }, allow: () => allowed,
  });
  const post = async (notice: TaskNotice) => {
    await sink.publish({ kind: "task", ref: notice.childId, key: notice.key });
  };
  await expect(a.tasks.publishOne(post)).rejects.toMatchObject({ code: "execution" });
  allowed = true;
  let first!: TaskNotice;
  await expect(a.tasks.publishOne(async msg => {
    first = msg;
    await post(msg);
    throw new Error("lost acknowledgement");
  })).rejects.toMatchObject({ code: "execution" });
  db.a.close();
  expect(await b.tasks.publishOne(async msg => {
    expect(msg).toEqual(first);
    await post(msg);
  })).toBe(true);
  expect(await b.tasks.publishOne(post)).toBe(false);
  const seen: string[] = [];
  expect(await sink.poll(async ({ job }) => { seen.push(job.ref); return "ack"; })).toBe("ack");
  expect(await sink.poll(async () => "ack")).toBe("idle");
  expect(seen).toEqual([job.id]);
});

it("fences stale publishers, redacts provider errors and keeps a stable notification key", async () => {
  using db = workspace();
  const { host } = fixture(async () => { throw new Error("private provider details"); });
  const a = await worker(host, db.a);
  const b = await worker(host, db.b);
  const job = a.assign("error", ask);
  await expect(job.result).rejects.toMatchObject({ code: "execution" });
  await expect(a.tasks.publishOne(async old => {
    expect(old.status).toBe("failed");
    expect(await b.tasks.publishOne(vi.fn())).toBe(false);
    db.b.prepare("UPDATE zero_task_children SET expires=0 WHERE id=?").run(job.id);
    expect(await b.tasks.publishOne(async current => {
      expect(current).toEqual(old);
    })).toBe(true);
  })).rejects.toMatchObject({ code: "execution" });
  expect(await b.tasks.publishOne(vi.fn())).toBe(false);
});

it("withholds the result of a running tool when a second worker cancels its assignment", async () => {
  using db = workspace();
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const called = new Promise<void>(resolve => { entered = resolve; });
  const receive = vi.fn();
  const { host, execute } = fixture(async ({ options }) => {
    receive(await options.tools.read!.execute!("read"));
    return output;
  });
  execute.mockImplementationOnce(async () => { entered(); await waiting; return "private result"; });
  const a = await worker(host, db.a);
  const b = await worker(host, db.b);
  const job = a.assign("fetch", { ...ask, tools: ["read"] });
  await called;
  b.tasks.cancel(job.id);
  release();
  await expect(job.result).rejects.toMatchObject({ code: "cancelled" });
  expect(receive).not.toHaveBeenCalled();
});
