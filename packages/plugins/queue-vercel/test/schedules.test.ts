/** 061 FR-009–010. Installed management SDK with a local wire and real durable consumer. */
import sqlite from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { sqliteQueue } from "@ever-zero/queue/sqlite";
import { scheduleNamespace, type ScheduleIntent } from "@ever-zero/queue/schedules";
import { vercelSchedules, vercelScheduledRoute, type VercelSchedulesOptions } from "../src/schedules.js";

const { Database } = sqlite as typeof sqlite & { Database: typeof sqlite.DatabaseSync };
const scope = { application: "desk", tenant: "north", principal: "reader", queue: "refresh" };
const namespace = scheduleNamespace(scope);
const saved = { id: "sched_one", name: "opening" };
const input = { name: saved.name, binding: "rev1",
  when: { kind: "cron" as const, cron: "0 9 * * 1-5", timezone: "America/New_York" } };
const row = { scheduleId: saved.id, name: saved.name, namespace, ownerId: "team_a", projectId: "prj_desk",
  source: "dynamic", target: { type: "queue", topic: "calendar" }, state: "active",
  expression: { type: "cron", cron: input.when.cron }, timezone: input.when.timezone, createdAt: 1, updatedAt: 2 };
const secret = vi.fn(() => "local-fixture");
const config: VercelSchedulesOptions = {
  scope, projectId: row.projectId, ownerId: row.ownerId, topic: row.target.topic, allow: () => true, secret,
};

function wire(reply: (request: Request, body: unknown) => Response) {
  const calls: { method: string; url: URL; body: unknown; redirect: string }[] = [];
  vi.stubGlobal("fetch", async (input: string | Request | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const text = await request.text();
    const body: unknown = text ? JSON.parse(text) : undefined;
    calls.push({ method: request.method, url: new URL(request.url), body, redirect: request.redirect });
    if (request.headers.get("authorization") !== "Bearer local-fixture") throw new Error("Missing test credential");
    return reply(request, body);
  });
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("routes all managed operations through the same deployment, account and destination", async () => {
  const until = Date.now() + 60_000;
  const calls = wire(request => {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/v1/schedules") return Response.json({ data: [row], cursor: null });
    if (path.endsWith("/payload")) return Response.json({ binding: input.binding });
    if (path.endsWith("/enable")) return Response.json({ ...row, activeUntil: until });
    if (path.endsWith("/disable")) return Response.json({ ...row, state: "inactive" });
    if (request.method === "DELETE" || path.endsWith("/invoke")) return new Response(null, { status: 204 });
    return Response.json(row);
  });
  const approvals: ScheduleIntent[] = [];
  const api = vercelSchedules({ ...config, allow(_, intent) { approvals.push(intent); return true; } });
  const entry = await api.create({ ...input, jitterMinutes: 5 });
  expect(entry).toEqual({ ...saved, when: input.when, state: "active" });
  expect(await api.list(10, "page-two")).toEqual({ entries: [entry], cursor: null });
  expect(await api.inspect(saved)).toEqual(entry);
  expect(await api.binding(saved)).toBe("rev1");
  expect(await api.update(saved, { binding: "rev2", jitterMinutes: null })).toEqual(entry);
  expect((await api.pause(saved)).state).toBe("paused");
  expect(await api.resume(saved, until)).toMatchObject({ state: "active", activeUntil: until });
  await api.invoke(saved);
  await api.retire(saved);
  expect(approvals.every(a => Object.isFrozen(a))).toBe(true);
  expect(new Set(approvals.map(i => i.action)).size).toBe(9);
  expect(secret).toHaveBeenCalledTimes(9);
  expect(calls[0]?.body).toEqual({
    namespace, name: saved.name, target: row.target, payload: { binding: "rev1" },
    expression: row.expression, timezone: row.timezone, jitter: 5,
  });
  expect(calls[1]?.url.searchParams.get("cursor")).toBe("page-two");
  expect(calls.find(c => c.method === "PATCH")?.body).toEqual({ payload: { binding: "rev2" }, jitter: null });
  expect(calls.filter(c => c.method !== "GET").map(c => c.method))
    .toEqual(["POST", "PATCH", "POST", "POST", "POST", "DELETE"]);
  for (const [i, call] of calls.entries()) {
    expect(call.url.origin).toBe("https://vercel-schedules.com");
    expect(call.redirect).toBe("error");
    if (i !== 0) expect(call.url.searchParams.get("namespace")).toBe(namespace);
    expect(JSON.stringify(call.body ?? {})).not.toContain("reader");
  }
});

it("checks policy before lookup, after credential resolution, before mutation and before disclosure", async () => {
  let allowed = false;
  const calls = wire(() => { allowed = false; return Response.json(row); });
  const api = vercelSchedules({ ...config, allow: () => allowed });
  await expect(api.invoke(saved)).rejects.toMatchObject({ code: "permission" });
  expect(secret).not.toHaveBeenCalled();
  allowed = true;
  const revoked = vercelSchedules({ ...config, allow: () => allowed,
    secret: async () => { allowed = false; return "local-fixture"; } });
  await expect(revoked.create(input)).rejects.toThrow();
  expect(calls).toHaveLength(0);
  allowed = true;
  await expect(api.retire(saved)).rejects.toThrow();
  allowed = true;
  await expect(api.inspect(saved)).rejects.toMatchObject({ code: "permission" });
  expect(calls.map(c => c.method)).toEqual(["GET", "GET"]);
});

it.each([
  { scheduleId: "replacement" }, { name: "other" }, { projectId: "other" }, { ownerId: "other" },
  { source: "static" }, { namespace: scheduleNamespace({ ...scope, tenant: "south" }) },
  { target: { type: "queue", topic: "other" } }, { target: { type: "function", function: "other" } },
])("rejects a changed route before mutating %#", async changed => {
  const calls = wire(() => Response.json({ ...row, ...changed }));
  await expect(vercelSchedules(config).pause(saved)).rejects.toMatchObject({ code: "mismatch" });
  expect(calls.map(c => c.method)).toEqual(["GET"]);
});

it("does not retry or disclose remote diagnostics on uncertain invocation", async () => {
  const calls = wire(request => {
    if (request.method !== "GET") throw new Error("private diagnostic");
    return Response.json(row);
  });
  await expect(vercelSchedules(config).invoke(saved)).rejects.toMatchObject({ code: "indeterminate" });
  expect(calls.map(c => c.method)).toEqual(["GET", "POST"]);
});

it("does not accept an invalid date, ambiguous management name or a change of calendar kind", async () => {
  const calls = wire(() => Response.json(row));
  const api = vercelSchedules(config);
  const once = { kind: "once" as const, at: "2027-02-29T09:00", timezone: "UTC" };
  await expect(api.create({ ...input, when: once })).rejects.toThrow();
  await expect(api.inspect({ ...saved, name: "../a" })).rejects.toThrow();
  for (const cron of ["60 9 * * *", "*/0 * * * *", "0 0 2 * 1", "0 0 * 13 *", "1 5-2 * * *"]) {
    await expect(api.create({ ...input, when: { ...input.when, cron } })).rejects.toMatchObject({ code: "configuration" });
  }
  await expect(api.list(101)).rejects.toThrow();
  await expect(api.resume(saved, 0)).rejects.toThrow();
  await expect(api.update(saved, {})).rejects.toThrow();
  expect(calls).toHaveLength(0);
  await expect(api.update(saved, { when: { ...once, at: "2028-02-29T09:00" } })).rejects.toThrow();
  expect(calls.map(c => c.method)).toEqual(["GET"]);
});

it("normalizes local one-time dates and withholds a binding if the ID changed during the read", async () => {
  const expression = { type: "single", at: "2028-02-29T09:00:00" };
  let reads = 0;
  const calls = wire(request => {
    if (request.url.includes("/payload")) return Response.json({ binding: "rev1" });
    if (request.method === "GET" && ++reads > 1) return Response.json({ ...row, scheduleId: "replacement" });
    return Response.json({ ...row, expression });
  });
  const api = vercelSchedules(config);
  const entry = await api.create({ ...input, when: { kind: "once", at: expression.at, timezone: row.timezone } });
  expect(entry.when).toEqual({ kind: "once", at: "2028-02-29T09:00", timezone: row.timezone });
  expect(calls[0]?.body).toMatchObject({ expression: { type: "single", at: "2028-02-29T09:00" } });
  await expect(api.binding(saved)).rejects.toMatchObject({ code: "mismatch" });
});

it("requires confirmation of a pause or the requested end of a resume window", async () => {
  wire(() => Response.json(row));
  const api = vercelSchedules(config);
  await expect(api.pause(saved)).rejects.toMatchObject({ code: "indeterminate" });
  await expect(api.resume(saved, Date.now() + 60_000)).rejects.toMatchObject({ code: "indeterminate" });
});

it("deduplicates authenticated occurrences and never selects a job from message content", async () => {
  const db = new Database(":memory:");
  try {
    const queue = sqliteQueue(db, { scope, allow: () => true });
    const job = { kind: "rebake" as const, ref: "page:home" };
    for (const key of Object.keys(scope)) {
      expect(() => vercelScheduledRoute({ ...saved, binding: input.binding, scope: { ...scope, [key]: "other" }, job },
        queue, async () => true)).toThrow(/mismatch/);
    }
    let allowed = true;
    const accept = vercelScheduledRoute({ ...saved, binding: input.binding, scope, job }, queue, async () => allowed);
    const event = { scheduleId: saved.id, name: saved.name, namespace, source: "dynamic" as const,
      executionId: "run1", scheduledAt: "2027-01-08T14:00:00Z", expression: input.when.cron, payload: { binding: "rev1" } };
    for (const change of [{ payload: { binding: "rev2" } }, { source: "static" as const },
      { scheduleId: "other" }, { namespace: "other" }, { payload: { binding: "rev1", ref: "private" } }]) {
      await expect(accept({ ...event, ...change })).rejects.toMatchObject({ code: "mismatch" });
    }
    expect(await queue.poll(async () => "ack")).toBe("idle");
    const first = await accept(event);
    expect(await accept(event)).toEqual(first);
    allowed = false;
    await expect(accept(event)).rejects.toMatchObject({ code: "permission" });
    const log: string[] = [];
    expect(await queue.poll(async delivery => {
      log.push(delivery.operationId);
      expect(delivery.job).toMatchObject(job);
      return "ack";
    })).toBe("ack");
    expect(await queue.poll(async () => "reject")).toBe("idle");
    expect(log).toEqual([first.operationId]);
  } finally { db.close(); }
});
