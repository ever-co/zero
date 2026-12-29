/** SDK-boundary and plugin contract tests (057 FR-005). */
import { beforeEach, expect, it, vi } from "vitest";
import { makeHost, SandboxNotProvisionedError, type GatePass } from "@ever-zero/core";
import { SandboxProviderRef } from "@ever-zero/plugin";
import sandboxE2BPlugin, { createE2BSandboxProvider } from "../src/index.js";

const sdk = vi.hoisted(() => ({ create: vi.fn(), write: vi.fn(), run: vi.fn(), kill: vi.fn() }));
vi.mock("e2b", () => ({ Sandbox: { create: sdk.create }, ALL_TRAFFIC: "0.0.0.0/0" }));
const pass: GatePass = { ok: true, manifest: { generatedAt: "2026-01-01T00:00:00Z", deps: [] } };
const budget = { hardTimeoutMs: 2000, egressAllow: [] };
const env = { E2B_API_KEY: "test" };
const codeFor = vi.fn(() => "console.log('hello from a file, with $(), quotes and spaces')");
const host = createE2BSandboxProvider({ env }).withClearedJs(codeFor).create({ timeoutMs: 1500 });

beforeEach(() => {
  vi.clearAllMocks();
  sdk.create.mockResolvedValue({ files: { write: sdk.write }, commands: { run: sdk.run }, kill: sdk.kill });
  sdk.run.mockResolvedValue({ exitCode: 0 });
});

it("registers the active factory and stops after running only the cleared artifact", async () => {
  expect(sandboxE2BPlugin.provides?.some(({ ref }) => ref === SandboxProviderRef)).toBe(true);
  expect(await host.run(pass, budget)).toEqual({ ok: true, terminated: false });
  expect(codeFor).toHaveBeenCalledWith(pass);
  expect(sdk.create).toHaveBeenCalledWith(expect.objectContaining({
    apiKey: "test", timeoutMs: 1500, debug: false, sandboxUrl: "https://sandbox.e2b.app",
    network: { allowPublicTraffic: false, exposeLocalhostPorts: false, dnsServers: [], denyOut: ["0.0.0.0/0"] },
  }));
  expect(sdk.write).toHaveBeenCalledWith("/tmp/ever-zero.cjs", codeFor.mock.results[0]!.value, expect.any(Object));
  expect(sdk.run).toHaveBeenCalledWith("node /tmp/ever-zero.cjs >/dev/null 2>&1",
    expect.objectContaining({ timeoutMs: 1500, retainOutput: false }));
  expect(sdk.kill).toHaveBeenCalledOnce();
});

it("keeps the default deny rule for scoped outbound traffic and kills after command failure", async () => {
  sdk.run.mockRejectedValueOnce(new Error("command failed"));
  expect(await host.run(pass, { ...budget, egressAllow: [makeHost("api.example.org")] }))
    .toEqual({ ok: false, terminated: false });
  expect(sdk.create.mock.calls[0]![0].network).toMatchObject({
    allowOut: ["api.example.org"], denyOut: ["0.0.0.0/0"], dnsServers: [],
  });
  expect(sdk.kill).toHaveBeenCalledOnce();
});

it("never creates on missing credentials, a missing artifact or invalid policy", async () => {
  await expect(createE2BSandboxProvider({ env: {} }).create().run(pass, budget))
    .rejects.toBeInstanceOf(SandboxNotProvisionedError);
  await expect(createE2BSandboxProvider({ env }).create().run(pass, budget)).rejects.toThrow(/accessor/);
  await expect(host.run(pass, { ...budget, egressAllow: [makeHost("*")] })).rejects.toThrow(/egress/);
  expect(sdk.create).not.toHaveBeenCalled();
});
