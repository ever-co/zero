/** 072 T004. Exercise the service contract without a cloud account. */
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import {
  SandboxSessionGoneError, type SandboxPrepareContext, type SandboxSessionContext,
} from "eve/sandbox/provider";
import {
  SessionFailure, sandboxSessions, sqlitePlacements, type SessionDriver, type WorkspaceConnection,
} from "@ever-zero/sandbox-hosted/sessions";
import { bindServiceSandbox } from "../src/sandbox.js";
import { sessionEnvironment, sessionLifecycle } from "../src/sessions.js";

const ctx = { session: { id: "s1" }, kind: "session" } as SandboxSessionContext;
const offline = { networkPolicy: "deny-all" } as const;

function setup(db: DatabaseSync) {
  const close = vi.fn(async () => {});
  const writeFiles = vi.fn(async () => {});
  const workspace = { workspaceRoot: "/project", close, writeFiles } as unknown as WorkspaceConnection;
  const driver = {
    backend: "pool", network: "deny-all",
    prepare: vi.fn(async (seed: (w: WorkspaceConnection) => Promise<void>) => {
      await seed(workspace);
      return "image-1";
    }),
    create: vi.fn(async () => "machine-1"),
    locate: vi.fn(async () => "machine-1"),
    attach: vi.fn(async () => workspace),
    pause: vi.fn(async () => {}),
    end: vi.fn(async () => {}),
  } satisfies SessionDriver;
  const host = {
    sessions: sandboxSessions(sqlitePlacements(db), driver),
    authorize: vi.fn(() => ({ installation: "main", tenant: "t", principal: "u" })),
  };
  return { host, driver, close, writeFiles, service: sessionLifecycle(host) };
}

it("binds the environment, populates a disposable build and resumes without saving a machine or template", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, driver, service, close, writeFiles } = setup(db);
  const binding = bindServiceSandbox({ backend: "custom", provision: () => sessionEnvironment(host) });
  expect(binding.environment.provider).toBe("zero-pool");
  expect(await service.prepare({ isEmpty: true } as SandboxPrepareContext)).toEqual({ template: null });
  expect(driver.prepare).not.toHaveBeenCalled();
  const artifact = await service.prepare({
    isEmpty: false, populate: async connection => connection.writeFiles({ files: [] }),
  } as SandboxPrepareContext);
  expect(writeFiles).toHaveBeenCalledOnce();
  const { connection, state } = await service.start(ctx, offline, artifact);
  expect(Object.keys(state)).toEqual(["generation"]);
  await connection.close!();
  expect(close).toHaveBeenCalledOnce();
  expect(driver.pause).not.toHaveBeenCalled();
  const resumed = await sessionLifecycle(host).resume(ctx, { template: "image-2" }, state);
  expect(driver.attach).toHaveBeenLastCalledWith(expect.objectContaining({ template: "image-1" }), expect.anything());
  await resumed.stop();
  await service.onSessionIdle!(ctx, null, {});
  expect(driver.pause).toHaveBeenCalledOnce();
  await service.onSessionEnd(ctx, null, { reason: "expired" });
  await service.onSessionEnd(ctx, state, { reason: "expired" });
  expect(driver.end).toHaveBeenCalledOnce();
  expect(driver.create).toHaveBeenCalledOnce();
});

it("classifies only a confirmed loss as gone and isolates tool and owner access", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, service, driver } = setup(db);
  const artifact = { template: null };
  await expect(service.start(ctx, undefined, artifact)).rejects.toMatchObject({ code: "policy" });
  const tool = { ...ctx, kind: "tool-session" as const };
  await expect(service.start(tool, offline, artifact)).rejects.toMatchObject({ code: "policy" });
  const keyed = sessionLifecycle({ ...host, toolSessions: true });
  const { state } = await keyed.start(tool, offline, artifact);
  expect((await keyed.start(tool, offline, artifact)).state).toEqual(state);
  await expect(keyed.resume(tool, artifact, {} as typeof state)).rejects.toMatchObject({ code: "invalid" });
  host.authorize.mockReturnValueOnce({ installation: "main", tenant: "t", principal: "other" });
  await expect(keyed.resume(tool, artifact, state)).rejects.toMatchObject({ code: "unavailable" });
  driver.attach.mockRejectedValueOnce(new Error("provider details"));
  await expect(keyed.resume(tool, artifact, state)).rejects.toMatchObject({ code: "unavailable" });
  driver.attach.mockRejectedValueOnce(new SessionFailure("gone"));
  await expect(keyed.resume(tool, artifact, state)).rejects.toBeInstanceOf(SandboxSessionGoneError);
  expect(driver.create).toHaveBeenCalledOnce();
});

it("resolves an unacknowledged start at cleanup and honors cancellation", async () => {
  using db = new DatabaseSync(":memory:");
  const { service, driver } = setup(db);
  driver.create.mockRejectedValueOnce(new Error("timeout"));
  await expect(service.start(ctx, offline, { template: null })).rejects.toMatchObject({ code: "unavailable" });
  await expect(service.onSessionEnd(ctx, null, { reason: "failed", signal: AbortSignal.abort() }))
    .rejects.toMatchObject({ code: "cancelled" });
  expect(driver.end).not.toHaveBeenCalled();
  await service.onSessionEnd(ctx, null, { reason: "failed" });
  expect(driver.locate).toHaveBeenCalledOnce();
  expect(driver.end).toHaveBeenCalledOnce();
});

it("converges competing starts and replaces an expired keyed session only after confirmed loss", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, driver } = setup(db);
  const a = sessionLifecycle({ ...host, toolSessions: true });
  const b = sessionLifecycle({ ...host, toolSessions: true });
  const tool = { ...ctx, kind: "tool-session" as const };
  const [first, second] = await Promise.all([
    a.start(tool, offline, { template: "first" }), b.start(tool, offline, { template: "other" }),
  ]);
  expect(first.state).toEqual(second.state);
  expect(driver.create).toHaveBeenCalledOnce();
  driver.attach.mockRejectedValueOnce(new SessionFailure("gone"));
  expect((await b.start(tool, offline, { template: null })).state).not.toEqual(first.state);
  expect(driver.create).toHaveBeenCalledTimes(2);
});
