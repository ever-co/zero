/** 072 T003. Use the installed SDK's public entry points with an in-process fleet. */
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import {
  ALL_TRAFFIC, CommandExitError, FileNotFoundError, FileType, Sandbox, SandboxNotFoundError,
  type SandboxInfo, type SandboxOpts,
} from "e2b";
import { sqlitePlacements } from "@ever-zero/sandbox-hosted/sessions";
import { createE2BSessions } from "../src/sessions.js";
import { workspace, workspaceRoot } from "../src/workspace.js";

const owner = { installation: "books", tenant: "org", principal: "member", session: "one" };
const options = { account: "test", env: { E2B_API_KEY: "local-fixture" } };
const start = { kind: "start" } as const;

afterEach(() => vi.restoreAllMocks());

function fleet(db: DatabaseSync) {
  const info = {
    sandboxId: "box1", state: "running",
    network: { allowPublicTraffic: false, exposeLocalhostPorts: false, denyOut: [ALL_TRAFFIC] },
    lifecycle: { onTimeout: "pause", autoResume: false, pausedRetentionMs: 86400000 },
  } as SandboxInfo;
  const snapshot = vi.fn(async () => ({ snapshotId: "build1" }));
  const reclaim = vi.fn(async () => true);
  const write = vi.fn(async () => {});
  const machine = {
    sandboxId: info.sandboxId,
    getInfo: vi.fn(async () => info),
    files: { makeDir: vi.fn(async () => true), write },
    createSnapshot: snapshot, kill: reclaim,
  } as unknown as Sandbox;
  const provision = vi.fn(async (template: string | SandboxOpts, settings?: SandboxOpts) => {
    const params = (typeof template === "string" ? settings : template)!;
    info.metadata = params.metadata!;
    info.lifecycle = params.lifecycle as SandboxInfo["lifecycle"];
    info.state = "running";
    return machine;
  });
  const create = vi.spyOn(Sandbox, "create").mockImplementation(provision);
  const connect = vi.spyOn(Sandbox, "connect").mockImplementation(async () => {
    info.state = "running";
    return machine;
  });
  const inspect = vi.spyOn(Sandbox, "getInfo").mockImplementation(async () => info);
  const matches = vi.fn(async () => [info]);
  const list = vi.spyOn(Sandbox, "list").mockReturnValue({
    hasNext: false, nextItems: matches,
  } as unknown as ReturnType<typeof Sandbox.list>);
  const pause = vi.spyOn(Sandbox, "pause").mockImplementation(async () => { info.state = "paused"; return true; });
  const end = vi.spyOn(Sandbox, "kill").mockResolvedValue(true);
  const sessions = createE2BSessions(sqlitePlacements(db), options);
  return { sessions, info, snapshot, reclaim, create, connect, inspect, matches, list, pause, end, write, provision };
}

it("isolates build resources, pins the prepared snapshot and enforces finite retention", async () => {
  using db = new DatabaseSync(":memory:");
  const { sessions, create, connect, write, snapshot, reclaim, pause, end } = fleet(db);
  const template = await sessions.prepare(async client => {
    await client.writeFiles({ files: [{ path: "welcome.txt", content: Buffer.from("hello") }] });
    expect(snapshot).not.toHaveBeenCalled();
  });
  expect(write).toHaveBeenCalledOnce();
  expect(reclaim).toHaveBeenCalledOnce();
  expect(template).toBe("build1");
  const { generation, connection } = await sessions.open(owner, { ...start, template });
  expect(create).toHaveBeenLastCalledWith(template, expect.objectContaining({
    apiKey: "local-fixture", apiUrl: "https://api.e2b.app", secure: true,
    idempotencyKey: generation, metadata: { zero_slot: expect.stringMatching(/^[0-9a-f]{64}$/), zero_generation: generation },
    lifecycle: { onTimeout: "pause", autoResume: false, pausedRetentionMs: 86400000 },
    network: { allowPublicTraffic: false, exposeLocalhostPorts: false, denyOut: [ALL_TRAFFIC], dnsServers: [] },
  }));
  await connection.close();
  expect(pause).not.toHaveBeenCalled();
  await sessions.idle(owner, generation);
  await sessions.idle(owner, generation);
  expect(pause).toHaveBeenCalledExactlyOnceWith("box1", expect.objectContaining({ strict: true }));
  expect((await sessions.open(owner, { kind: "resume", generation })).generation).toBe(generation);
  await sessions.end(owner, generation);
  await sessions.end(owner, generation);
  expect(end).toHaveBeenCalledOnce();
  expect(connect).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(2);
});

it("never captures a failed seed or accepts a session without finite retention", async () => {
  using db = new DatabaseSync(":memory:");
  const { sessions, reclaim, snapshot, info, connect } = fleet(db);
  await expect(sessions.prepare(async () => { throw new Error("private"); })).rejects.toMatchObject({ code: "unavailable" });
  expect(reclaim).toHaveBeenCalledOnce();
  expect(snapshot).not.toHaveBeenCalled();
  await sessions.open(owner, start);
  info.lifecycle!.pausedRetentionMs = undefined;
  await expect(sessions.open(owner, start)).rejects.toMatchObject({ code: "policy" });
  expect(connect).toHaveBeenCalledOnce();
});

it("discovers an interrupted creation only by an exact unique reservation", async () => {
  using db = new DatabaseSync(":memory:");
  const { sessions, info, create, list, matches, provision, connect } = fleet(db);
  create.mockImplementationOnce(async (template, params) => {
    await provision(template, params);
    throw new Error("provider content");
  });
  await expect(sessions.open(owner, start)).rejects.toMatchObject({ code: "unavailable" });
  matches.mockResolvedValueOnce([info, info]);
  await expect(sessions.open(owner, start)).rejects.toMatchObject({ code: "uncertain" });
  expect(connect).not.toHaveBeenCalled();
  const placement = await sessions.open(owner, start);
  expect(placement.generation).toBe(info.metadata.zero_generation);
  expect(list).toHaveBeenCalledWith(expect.objectContaining({
    query: { metadata: info.metadata, state: ["running", "paused"] }, limit: 2,
  }));
  expect(create).toHaveBeenCalledOnce();
});

it("refuses a changed network or owner and distinguishes a missing machine from an outage", async () => {
  using db = new DatabaseSync(":memory:");
  const { sessions, info, connect, inspect, end } = fleet(db);
  const { generation } = await sessions.open(owner, start);
  const resume = { kind: "resume", generation } as const;
  info.network!.allowOut = ["host.example"];
  await expect(sessions.open(owner, resume)).rejects.toMatchObject({ code: "policy" });
  info.network!.allowOut = [];
  inspect.mockRejectedValueOnce(new Error("not found"));
  await expect(sessions.open(owner, resume)).rejects.toMatchObject({ code: "unavailable" });
  inspect.mockRejectedValueOnce(new SandboxNotFoundError("missing"));
  await expect(sessions.open(owner, resume)).rejects.toMatchObject({ code: "gone" });
  expect(connect).toHaveBeenCalledOnce();
  await sessions.open(owner, start);
  info.metadata.zero_slot = "other";
  await expect(sessions.end(owner)).rejects.toMatchObject({ code: "policy" });
  expect(end).not.toHaveBeenCalled();
});

it("validates the entire file batch, bounds reads and distinguishes missing files", async () => {
  const files = {
    read: vi.fn().mockRejectedValueOnce(new FileNotFoundError("private")).mockResolvedValueOnce(
      new ReadableStream({ start(c) { c.enqueue(new Uint8Array(8 * 1024 * 1024 + 1)); c.close(); } }),
    ),
    getInfo: vi.fn().mockResolvedValue({ type: FileType.DIR }),
    write: vi.fn(), remove: vi.fn(),
  };
  const client = workspace({ files } as unknown as Sandbox);
  const file = { path: "ok", content: Buffer.of(1) };
  await expect(client.writeFiles({ files: [file, { ...file, path: "../outside" }] })).rejects.toMatchObject({ code: "policy" });
  expect(files.write).not.toHaveBeenCalled();
  expect(await client.readFile(file)).toBeNull();
  await expect(client.readFile(file)).rejects.toMatchObject({ code: "limit" });
  await expect(client.removePath(file)).rejects.toMatchObject({ code: "policy" });
  expect(files.remove).not.toHaveBeenCalled();
  await client.close();
  await expect(client.readFile(file)).rejects.toMatchObject({ code: "cancelled" });
});

function commands() {
  let output!: (value: string) => void;
  let finish!: (code: number) => void;
  const wait = new Promise<{ exitCode: number }>((resolve, reject) => {
    finish = code => code ? reject(new CommandExitError({ exitCode: code, stdout: "", stderr: "" })) :
      resolve({ exitCode: 0 });
  });
  const proc = {
    pid: 7, wait: () => wait, kill: vi.fn(async () => true), disconnect: vi.fn(async () => {}),
    sendStdin: vi.fn(async () => {}), closeStdin: vi.fn(async () => {}),
  };
  const run = vi.fn(async (_command: string, opts: { onStdout: typeof output }) => {
    output = opts.onStdout;
    return proc;
  });
  const client = workspace({ commands: { run } } as unknown as Sandbox);
  return { client, proc, run, finish, write: (text: string) => output(text) };
}
const command = { command: "example", workingDirectory: workspaceRoot, env: {}, stdin: true };

it("passes stdin and output through without duplicating buffers and returns nonzero exits", async () => {
  const { client, run, proc, finish, write } = commands();
  const child = await client.spawn(command);
  expect(run).toHaveBeenCalledWith("example", expect.objectContaining({ background: true, retainOutput: false }));
  const writer = child.stdin!.getWriter();
  await writer.write(Buffer.from("hello"));
  await writer.close();
  expect(proc.sendStdin).toHaveBeenCalledOnce();
  expect(proc.closeStdin).toHaveBeenCalledOnce();
  write("result");
  finish(4);
  expect((await child.wait()).exitCode).toBe(4);
  expect(await new Response(child.stdout).text()).toBe("result");
  expect(proc.disconnect).toHaveBeenCalledOnce();
});

it.each(["close", "limit", "abort"])("bounds an unfinished process on %s", async reason => {
  const { client, proc, write } = commands();
  const interrupt = new AbortController();
  const child = await client.spawn({ ...command, signal: interrupt.signal });
  if (reason === "abort") interrupt.abort();
  if (reason === "close") await client.close();
  if (reason === "limit") write("x".repeat(1024 * 1024 + 1));
  await expect(child.wait()).rejects.toMatchObject({ code: reason === "limit" ? "limit" : "cancelled" });
  expect(proc.kill).toHaveBeenCalledOnce();
  expect(proc.disconnect).toHaveBeenCalledOnce();
});
