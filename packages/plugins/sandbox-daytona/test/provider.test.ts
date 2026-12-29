/** SDK-boundary and plugin contract tests (057 FR-005). */
import { beforeEach, expect, it, vi } from "vitest";
import { makeHost, SandboxNotProvisionedError, type GatePass } from "@ever-zero/core";
import { SandboxProviderRef } from "@ever-zero/plugin";
import sandboxDaytonaPlugin, { createDaytonaSandboxProvider } from "../src/index.js";

const sdk = vi.hoisted(() => ({
  create: vi.fn(), get: vi.fn(), upload: vi.fn(), execute: vi.fn(), stop: vi.fn(), dispose: vi.fn(),
  timeout: class extends Error { sandboxId = "allocated"; },
}));
vi.mock("@daytonaio/sdk", () => ({
  Daytona: class {
    create = sdk.create;
    get = sdk.get;
    [Symbol.asyncDispose] = sdk.dispose;
  },
  DaytonaTimeoutError: sdk.timeout,
}));
const pass: GatePass = { ok: true, manifest: { generatedAt: "2026-01-01T00:00:00Z", deps: [] } };
const budget = { hardTimeoutMs: 2000, egressAllow: [] };
const env = { DAYTONA_API_KEY: "test", DAYTONA_STRICT_NETWORK: "true" };
const codeFor = vi.fn(() => "console.log('a test')");
const host = createDaytonaSandboxProvider({ env }).withClearedJs(codeFor).create({ timeoutMs: 1500 });
const sandbox = { fs: { uploadFile: sdk.upload }, process: { executeCommand: sdk.execute }, stop: sdk.stop };

beforeEach(() => {
  vi.clearAllMocks();
  sdk.create.mockResolvedValue({ ...sandbox, networkBlockAll: true });
  sdk.execute.mockResolvedValue({ exitCode: 0 });
});

it("maps private, ephemeral, deny-all execution and releases the client", async () => {
  expect(sandboxDaytonaPlugin.provides?.some(({ ref }) => ref === SandboxProviderRef)).toBe(true);
  expect(await host.run(pass, budget)).toEqual({ ok: true, terminated: false });
  expect(codeFor).toHaveBeenCalledWith(pass);
  expect(sdk.create).toHaveBeenCalledWith({
    public: false, ephemeral: true, language: "javascript", autoStopInterval: 1, networkBlockAll: true,
  }, { timeout: 2 });
  expect(sdk.upload).toHaveBeenCalledWith(Buffer.from("console.log('a test')"), "/tmp/ever-zero.cjs", 2);
  expect(sdk.execute).toHaveBeenCalledWith("node /tmp/ever-zero.cjs >/dev/null 2>&1", undefined, undefined, 2);
  expect(sdk.stop).toHaveBeenCalledWith(5, true);
  expect(sdk.dispose).toHaveBeenCalledOnce();
});

it("requires an exact allow list and never sends bytes on a mismatch", async () => {
  const grant = { ...budget, egressAllow: [makeHost("api.example.org")] };
  expect(await host.run(pass, grant)).toEqual({ ok: false, terminated: true });
  expect(sdk.create.mock.calls[0]![0].domainAllowList).toBe("api.example.org");
  expect(sdk.upload).not.toHaveBeenCalled();
  expect(sdk.execute).not.toHaveBeenCalled();
  expect(sdk.stop).toHaveBeenCalledOnce();
  sdk.create.mockResolvedValueOnce({ ...sandbox, domainAllowList: "api.example.org" });
  expect((await host.run(pass, grant)).ok).toBe(true);
});

it("will not create with missing credentials or unconfirmed network tier", async () => {
  await expect(createDaytonaSandboxProvider({ env: {} }).create().run(pass, budget))
    .rejects.toBeInstanceOf(SandboxNotProvisionedError);
  const unconfirmed = createDaytonaSandboxProvider({ env: { DAYTONA_API_KEY: "test" }, codeFor }).create();
  await expect(unconfirmed.run(pass, budget)).rejects.toThrow(/strict/);
  expect(sdk.create).not.toHaveBeenCalled();
});

it("reclaims instances allocated before a create timeout", async () => {
  sdk.create.mockRejectedValueOnce(new sdk.timeout("timeout"));
  sdk.get.mockResolvedValueOnce(sandbox);
  expect(await host.run(pass, budget)).toEqual({ ok: false, terminated: true });
  expect(sdk.get).toHaveBeenCalledWith("allocated");
  expect(sdk.stop).toHaveBeenCalledOnce();
  expect(sdk.dispose).toHaveBeenCalledOnce();
});
