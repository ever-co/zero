/** 072 T007. Real SDK entry points, local control plane and file transport. */
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import {
  Daytona, DaytonaNotFoundError, DaytonaFileNotFoundError, SandboxClass, SandboxState,
  type Sandbox, type CreateSandboxFromSnapshotParams,
} from "@daytonaio/sdk";
import { sqlitePlacements, type WorkspaceConnection } from "@ever-zero/sandbox-hosted/sessions";
import { afterEach, expect, it, vi } from "vitest";
import { createDaytonaSessions } from "../src/sessions.js";

const owner = { installation: "books", tenant: "org", principal: "member", session: "one" };
const options = {
  account: "test", baseTemplate: "approved", organizationId: "team",
  env: { DAYTONA_STRICT_NETWORK: "true", DAYTONA_API_KEY: "local-fixture" },
};
const start = { kind: "start" } as const;
afterEach(() => vi.restoreAllMocks());

function fleet(db: DatabaseSync) {
  const files = new Map<string, Buffer>();
  const upload = vi.fn(async (input: Readable, path: string) => {
    const chunks: Buffer[] = [];
    for await (const chunk of input) chunks.push(chunk);
    files.set(path, Buffer.concat(chunks));
  });
  const download = vi.fn(async (path: string) => {
    const bytes = files.get(path);
    if (!bytes) throw new DaytonaFileNotFoundError("missing");
    return Readable.from([bytes]);
  });
  const remove = vi.fn(async (path: string, _recursive: boolean) => {
    if (!files.delete(path)) throw new DaytonaFileNotFoundError("missing");
  });
  const capture = vi.fn(async () => {});
  const box = {
    id: "instance", organizationId: "team", sandboxClass: SandboxClass.LINUX_VM, gpu: 0,
    state: SandboxState.STARTED, fs: { uploadFileStream: upload, downloadFileStream: download, deleteFile: remove },
    createSnapshot: capture,
    start: vi.fn(async () => { box.state = SandboxState.STARTED; }),
    stop: vi.fn(async () => { box.state = SandboxState.STOPPED; }),
  } as unknown as Sandbox;
  const launch = vi.fn(async (params: CreateSandboxFromSnapshotParams = {}) => {
    const now = Date.now();
    files.clear();
    Object.assign(box, params, {
      state: SandboxState.STARTED,
      createdAt: new Date(now).toISOString(),
      autoDestroyAt: new Date(now + params.ttlMinutes! * 60_000).toISOString(),
    });
    return box;
  });
  const get = vi.spyOn(Daytona.prototype, "get").mockImplementation(async id => {
    if (box.id !== id && box.name !== id) throw new DaytonaNotFoundError("private account data");
    return box;
  });
  const create = vi.spyOn(Daytona.prototype, "create").mockImplementation(launch);
  const close = vi.spyOn(Daytona.prototype, Symbol.asyncDispose);
  return { files, upload, download, remove, capture, box, launch, get, create, close,
    host: createDaytonaSessions(sqlitePlacements(db), options) };
}

it("retains files across workers and never grants execution or reopens an ended generation", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, create, box, close } = fleet(db);
  const { generation, connection } = await host.open(owner, start);
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    name: "zero-" + generation, public: false, networkBlockAll: true, ephemeral: false,
    autoStopInterval: 5, ttlMinutes: 120, autoDeleteInterval: -1, snapshot: "approved",
  }), { timeout: 25 });
  expect(JSON.stringify(create.mock.calls)).not.toContain("local-fixture");
  expect(JSON.stringify(create.mock.calls)).not.toContain(owner.principal);
  await connection.writeFiles({ files: [{ path: "note", content: Buffer.from("east") }] });
  await expect(connection.spawn({ command: "unavailable", workingDirectory: "/workspace", env: {} }))
    .rejects.toMatchObject({ code: "policy" });
  await connection.close();
  await connection.close();
  expect(close).toHaveBeenCalledTimes(2);
  await expect(connection.readFile({ path: "note" })).rejects.toMatchObject({ code: "cancelled" });
  await host.idle(owner, generation);
  expect(box.stop).toHaveBeenCalledOnce();
  const next = createDaytonaSessions(sqlitePlacements(db), { ...options, baseTemplate: "next-release" });
  await expect(next.open({ ...owner, principal: "visitor" }, { kind: "resume", generation })).rejects.toThrow();
  const resumed = await next.open(owner, { kind: "resume", generation });
  expect(box.start).toHaveBeenCalledOnce();
  expect(await resumed.connection.readFile({ path: "/workspace/note" })).toEqual(Buffer.from("east"));
  await resumed.connection.close();
  await next.end(owner, generation);
  await next.end(owner, generation);
  expect(box.stop).toHaveBeenCalledTimes(2);
  await expect(host.open(owner, { kind: "resume", generation })).rejects.toMatchObject({ code: "gone" });
  expect(create).toHaveBeenCalledOnce();
});

it("rejects malformed templates before reserving a placement", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, create } = fleet(db);
  await expect(host.open(owner, { ...start, template: "../wrong" })).rejects.toMatchObject({ code: "invalid" });
  expect(create).not.toHaveBeenCalled();
  const placement = await host.open(owner, start);
  expect(create).toHaveBeenCalledOnce();
  await placement.connection.close();
});

it("recovers a lost creation by exact name then pins the machine", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, create, get, launch, box } = fleet(db);
  // Preserve the deployed SDK method while simulating a lost control-plane reply.
  const provision = launch.getMockImplementation()!;
  create.mockImplementationOnce(async params => {
    await provision(params);
    throw new Error("private diagnostic");
  });
  await expect(host.open(owner, start)).rejects.toThrow("Sandbox session unavailable");
  get.mockRejectedValueOnce(new DaytonaNotFoundError("lost"));
  await expect(host.open(owner, start)).rejects.toMatchObject({ code: "uncertain" });
  const { generation, connection } = await host.open(owner, { ...start, template: "other" });
  await connection.close();
  expect(get.mock.calls.map(([id]) => id)).toEqual(["zero-" + generation, "zero-" + generation, box.id]);
  expect(create).toHaveBeenCalledOnce();
  get.mockRejectedValueOnce(new DaytonaNotFoundError("lost"));
  await expect(host.open(owner, { kind: "resume", generation })).rejects.toMatchObject({ code: "gone" });
  expect(create).toHaveBeenCalledOnce();
});

it("checks a stopped machine before and after wake and refuses an ownership change before release", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, box } = fleet(db);
  const { generation, connection } = await host.open(owner, start);
  await connection.close();
  await host.idle(owner, generation);
  const resume = () => host.open(owner, { kind: "resume", generation });
  box.organizationId = "other";
  await expect(resume()).rejects.toMatchObject({ code: "policy" });
  expect(box.start).not.toHaveBeenCalled();
  box.organizationId = "team";
  vi.mocked(box.start).mockImplementationOnce(async () => {
    box.networkBlockAll = false;
    box.state = SandboxState.STARTED;
  });
  await expect(resume()).rejects.toMatchObject({ code: "policy" });
  box.networkBlockAll = true;
  box.labels.zero_slot = "wrong";
  await expect(host.end(owner, generation)).rejects.toMatchObject({ code: "policy" });
  expect(box.stop).toHaveBeenCalledOnce();
});

it.each([
  { public: true }, { networkBlockAll: false }, { networkAllowList: "any" },
  { domainAllowList: "example.com" }, { linkedSandboxId: "x" }, { volumes: [{}] },
  { gpu: 1 }, { autoDeleteInterval: 0 }, { autoStopInterval: 0 }, { autoDestroyAt: undefined },
  { autoDestroyAt: "2099-12-01T00:00:00Z" }, { snapshot: "different" },
  { name: "different" }, { outboundProxyUrl: "https://example.com" }, { id: "other" },
])("rejects policy drift %# without provisioning again", async changes => {
  using db = new DatabaseSync(":memory:");
  const { host, box, create, get } = fleet(db);
  const { generation, connection } = await host.open(owner, start);
  await connection.close();
  Object.assign(box, changes);
  get.mockResolvedValueOnce(box);
  await expect(host.open(owner, { kind: "resume", generation })).rejects.toMatchObject({ code: "policy" });
  expect(create).toHaveBeenCalledOnce();
});

it("requires strict account networking before accessing a credential", async () => {
  using db = new DatabaseSync(":memory:");
  const { create } = fleet(db);
  const get = vi.fn(async () => "false");
  const host = createDaytonaSessions(sqlitePlacements(db), { ...options, secrets: { get } });
  await expect(host.open(owner, start)).rejects.toMatchObject({ code: "policy" });
  expect(get.mock.calls).toEqual([["DAYTONA_STRICT_NETWORK"]]);
  expect(create).not.toHaveBeenCalled();
});

it("captures only the seeded build and stops even if seeding fails", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, box, capture, files } = fleet(db);
  let seed!: WorkspaceConnection;
  const snapshot = await host.prepare(async connection => {
    seed = connection;
    await seed.writeFiles({ files: [{ path: "readme", content: Buffer.from("starter") }] });
  });
  expect(files.get("/workspace/readme")?.toString()).toBe("starter");
  expect(capture).toHaveBeenCalledWith(snapshot, 30, false);
  expect(box.stop).toHaveBeenCalledBefore(capture);
  await expect(seed.readFile({ path: "readme" })).rejects.toMatchObject({ code: "cancelled" });
  await expect(host.prepare(async () => { throw new Error("private seed"); })).rejects.toThrow("Sandbox session unavailable");
  expect(box.stop).toHaveBeenCalledTimes(2);
  expect(capture).toHaveBeenCalledOnce();
});

it("takes the cold snapshot of a container before releasing it", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, box, capture } = fleet(db);
  box.sandboxClass = SandboxClass.CONTAINER;
  await host.prepare(async () => {});
  expect(capture).toHaveBeenCalledBefore(vi.mocked(box.stop));
  expect(box.stop).toHaveBeenCalledOnce();
});

it("bounds downloads and batches, refuses traversal and distinguishes an absent file", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, upload, download, remove } = fleet(db);
  const { connection: c } = await host.open(owner, start);
  try {
    expect(await c.readFile({ path: "absent" })).toBeNull();
    const item = { path: "note", content: Buffer.from("first") };
    for (const path of ["../file", "/etc/hosts", "/workspace/../x", "/workspace/note", "a\\b"]) {
      await expect(c.writeFiles({ files: [item, { ...item, path }] })).rejects.toThrow();
    }
    await expect(c.writeFiles({ files: Array(1025).fill(item) })).rejects.toMatchObject({ code: "limit" });
    const large = Buffer.alloc(8 * 1024 * 1024);
    await expect(c.writeFiles({ files: [item, { path: "b", content: large }] })).rejects.toMatchObject({ code: "limit" });
    expect(upload).not.toHaveBeenCalled();
    download.mockResolvedValueOnce(Readable.from([large, Buffer.from("overflow")]));
    await expect(c.readFile({ path: "note" })).rejects.toMatchObject({ code: "limit" });
    await expect(c.readFile({ path: "note", signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "cancelled" });
    await expect(c.removePath({ path: "note", recursive: true })).rejects.toMatchObject({ code: "policy" });
    expect(remove).not.toHaveBeenCalled();
    await c.writeFiles({ files: [item] });
    await c.removePath({ path: "note" });
    expect(remove).toHaveBeenCalledWith("/workspace/note", false);
    await c.removePath({ path: "note", force: true });
  } finally { await c.close(); }
});

it("sends the retention and network policy through the installed SDK and verifies the returned DTO", async () => {
  using db = new DatabaseSync(":memory:");
  const requests: string[] = [];
  let record: Record<string, unknown> | undefined;
  let creates = 0;
  const make = Daytona.createAxiosInstance.bind(Daytona);
  vi.spyOn(Daytona, "createAxiosInstance").mockImplementation(ms => {
    const transport = make(ms);
    transport.defaults.adapter = async config => {
      const url = new URL(config.url!, "https://local.invalid");
      requests.push(config.method + " " + url.pathname);
      if (config.method === "post" && !record) {
        const input = JSON.parse(config.data as string);
        creates++;
        const now = Date.now();
        record = {
          ...input, id: "machine", organizationId: "team", sandboxClass: "container", gpu: 0,
          state: "started", toolboxProxyUrl: "https://local.invalid", env: {},
          createdAt: new Date(now).toISOString(),
          autoDestroyAt: new Date(now + input.ttlMinutes * 60_000).toISOString(),
        };
      } else if (config.method !== "get" || !url.pathname.endsWith("/machine") || !record) {
        throw new Error("Unexpected control-plane operation");
      }
      return { data: structuredClone(record), status: 200, statusText: "OK", headers: {}, config };
    };
    return transport;
  });
  const host = createDaytonaSessions(sqlitePlacements(db), options);
  const { connection, generation } = await host.open(owner, start);
  expect(record).toMatchObject({
    name: "zero-" + generation, public: false, networkBlockAll: true, snapshot: "approved",
    autoStopInterval: 5, ttlMinutes: 120, autoDeleteInterval: -1,
  });
  expect(requests).toHaveLength(2);
  await connection.close();
  record!.networkBlockAll = false;
  await expect(host.open(owner, { kind: "resume", generation })).rejects.toMatchObject({ code: "policy" });
  expect(creates).toBe(1);
  expect(requests).toHaveLength(3);
});
