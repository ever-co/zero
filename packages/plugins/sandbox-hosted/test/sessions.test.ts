/** 072 T001. Crash recovery and generation checks across independent SQLite connections. */
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import {
  SessionFailure, sandboxSessions, sandboxSlot, sqlitePlacements,
  type SessionDriver, type WorkspaceConnection,
} from "../src/sessions.js";

const owner = { installation:"books",tenant:"site",principal:"Zoë",session:"desk-1" };
function driver() {
  const close = vi.fn(async () => {});
  const stub = {close} as unknown as WorkspaceConnection;
  const service = {
    backend:"local",network:"deny-all",
    prepare: vi.fn(async () => "image1"),
    create: vi.fn(async () => "vm1"),
    locate: vi.fn(async ():Promise<string | undefined> => "vm1"),
    attach: vi.fn(async () => stub),
    pause: vi.fn(async () => {}),
    end: vi.fn(async () => {}),
  } satisfies SessionDriver;
  return {service,close};
}

it("admits one private start across workers, pins a template and fences stale owners", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(),"zero-placement-"));
  const file = join(dir.path,"db");
  using first = new DatabaseSync(file);
  using second = new DatabaseSync(file);
  let now = 100;
  const a = sqlitePlacements(first,()=>now), b = sqlitePlacements(second,()=>now);
  const start = {kind:"start",template:"image1"} as const;
  const work = a.begin(owner,"local",start,1000)!;
  expect(work.job).toBe("create");
  expect(()=>b.begin(owner,"local",start,1000)).toThrow(/busy/);
  now += 1000;
  const reclaimed = b.begin(owner,"local",{...start,template:"image2"},1000)!;
  expect(reclaimed).toMatchObject({job:"recover",template:"image1",generation:work.generation});
  expect(()=>a.finish(work,{kind:"ready",machine:"old"})).toThrow(/stale/);
  b.finish(reclaimed,{kind:"ready",machine:"vm1"});
  expect(()=>a.begin(owner,"different",start,1000)).toThrow(/policy/);
  const again = a.begin(owner,"local",start,1000)!;
  expect(again).toMatchObject({job:"attach",machine:"vm1"});
  expect(()=>a.finish(again,{kind:"ready",machine:"another"})).toThrow(/invalid/);
  a.finish(again,{kind:"failed"});
  expect(()=>a.finish(again,{kind:"failed"})).toThrow(/stale/);
  for (const key of Object.keys(owner)) {
    const other = {...owner,[key]:"other"};
    expect(sandboxSlot(other)).not.toBe(work.slot);
    expect(()=>a.begin(other,"local",{kind:"resume",generation:work.generation},1000)).toThrow(/unavailable/);
  }
  expect(JSON.stringify(first.prepare("SELECT * FROM zero_sandbox_v1").all())).not.toContain(owner.principal);
});

it("distinguishes process detachment, idle, resume, uncertain shutdown and replacement", async () => {
  using db = new DatabaseSync(":memory:");
  const {service,close} = driver();
  const host = sandboxSessions(sqlitePlacements(db),service);
  const request = {kind:"start"} as const;
  await host.idle(owner);
  await host.end(owner);
  const {generation,connection} = await host.open(owner,request);
  await connection.close();
  expect(close).toHaveBeenCalledOnce();
  expect(service.pause).not.toHaveBeenCalled();
  await host.idle(owner,generation);
  await host.idle(owner);
  expect(service.pause).toHaveBeenCalledOnce();
  const resume = {kind:"resume",generation} as const;
  expect((await host.open(owner,resume)).generation).toBe(generation);
  expect(service.create).toHaveBeenCalledOnce();
  service.end.mockRejectedValueOnce(new Error("provider details"));
  await expect(host.end(owner)).rejects.toMatchObject({code:"unavailable"});
  await expect(host.open(owner,request)).rejects.toMatchObject({code:"uncertain"});
  await host.end(owner);
  await host.end(owner,generation);
  expect(service.end).toHaveBeenCalledTimes(2);
  await expect(host.open(owner,resume)).rejects.toMatchObject({code:"gone"});
  expect((await host.open(owner,request)).generation).not.toBe(generation);
  await expect(host.end(owner,generation)).rejects.toMatchObject({code:"stale"});
  expect(service.end).toHaveBeenCalledTimes(2);
});

it("recovers a lost create acknowledgement and never replaces an unreachable instance", async () => {
  using db = new DatabaseSync(":memory:");
  const {service} = driver();
  const host = sandboxSessions(sqlitePlacements(db),service);
  const start = {kind:"start",template:"seed"} as const;
  service.create.mockRejectedValueOnce(new Error("private machine response"));
  await expect(host.open(owner,start)).rejects.toMatchObject({code:"unavailable"});
  service.locate.mockResolvedValueOnce(undefined);
  await expect(host.open(owner,start)).rejects.toMatchObject({code:"uncertain"});
  const {generation} = await host.open(owner,start);
  const resume = {kind:"resume",generation} as const;
  service.attach.mockRejectedValueOnce(new Error("offline"));
  await expect(host.open(owner,resume)).rejects.toMatchObject({code:"unavailable"});
  expect((await host.open(owner,resume)).generation).toBe(generation);
  service.attach.mockRejectedValueOnce(new SessionFailure("gone"));
  await expect(host.open(owner,resume)).rejects.toMatchObject({code:"gone"});
  await expect(host.open(owner,resume)).rejects.toMatchObject({code:"gone"});
  expect(service.create).toHaveBeenCalledOnce();
  expect((await host.open(owner,start)).generation).not.toBe(generation);
});

it("aborts pending work, retains the lease and closes a late connection", async () => {
  using db = new DatabaseSync(":memory:");
  const {service,close} = driver();
  let resolve!: (connection: WorkspaceConnection) => void;
  let entered!: () => void;
  const ready = new Promise<void>(r => {entered=r;});
  service.attach.mockImplementationOnce(()=>new Promise(r => {resolve=r;entered();}));
  const host = sandboxSessions(sqlitePlacements(db),service);
  const controller = new AbortController();
  const pending = host.open(owner,{kind:"start"},controller.signal);
  await ready;
  controller.abort();
  await expect(pending).rejects.toMatchObject({code:"cancelled"});
  await expect(host.open(owner,{kind:"start"})).rejects.toMatchObject({code:"busy"});
  resolve({close} as unknown as WorkspaceConnection);
  await vi.waitFor(()=>expect(close).toHaveBeenCalledOnce());
});

it("suspends again after an interrupted wake and refuses altered claims", async () => {
  using db = new DatabaseSync(":memory:");
  const journal = sqlitePlacements(db);
  const { service } = driver();
  const host = sandboxSessions(journal, service);
  const { generation } = await host.open(owner, { kind: "start" });
  await host.idle(owner, generation);
  service.attach.mockRejectedValueOnce(new Error("lost wake acknowledgement"));
  await expect(host.open(owner, { kind: "resume", generation })).rejects.toMatchObject({ code: "unavailable" });
  await host.idle(owner, generation);
  expect(service.pause).toHaveBeenCalledTimes(2);
  const work = journal.begin(owner, "local", { kind: "end", generation }, 2000)!;
  expect(() => journal.finish({ ...work, job: "attach" }, { kind: "ready", machine: "vm1" }))
    .toThrow(expect.objectContaining({ code: "invalid" }));
  expect(() => journal.finish({ ...work, machine: "other" }, { kind: "ended" }))
    .toThrow(expect.objectContaining({ code: "stale" }));
  journal.finish(work, { kind: "ended" });
});
