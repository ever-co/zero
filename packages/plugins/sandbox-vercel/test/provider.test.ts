/** SDK 5 setup through the active provider (057 FR-005). */
import { expect, it, vi } from "vitest";
import { SandboxProviderRef } from "@ever-zero/plugin";
import type { GatePass } from "@ever-zero/core";
import sandboxVercelPlugin, { createVercelSandboxProvider } from "../src/index.js";

const sdk = vi.hoisted(() => ({ create: vi.fn(), writeFiles: vi.fn(), runCommand: vi.fn(), stop: vi.fn() }));
vi.mock("@vercel/sandbox", () => ({ Sandbox: { create: sdk.create } }));
const pass: GatePass = { ok: true, manifest: { generatedAt: "2026-01-01T00:00:00Z", deps: [] } };
const env = { VERCEL_TOKEN: "test", VERCEL_TEAM_ID: "team", VERCEL_PROJECT_ID: "project" };
const budget = { hardTimeoutMs: 2000, egressAllow: [] };

it("requires a real accessor on the active provider and never reports a probe as execution", async () => {
  expect(sandboxVercelPlugin.provides?.some(({ ref }) => ref === SandboxProviderRef)).toBe(true);
  await expect(createVercelSandboxProvider({ env }).create().run(pass, budget)).rejects.toThrow(/accessor/);
  expect(sdk.create).not.toHaveBeenCalled();
});

it.each([["node26", "vercel/sandbox/node:26"], ["node24", "vercel/sandbox/node:24"]])(
  "converts %s to an SDK image using the public v5 interface", async (runtime, image) => {
    vi.clearAllMocks();
    sdk.create.mockResolvedValue(sdk);
    sdk.runCommand.mockResolvedValue({ exitCode: 0 });
    const secrets = { get: vi.fn((name: string) => env[name as keyof typeof env]) };
    const accessor = vi.fn(() => "process.exit(0)");
    const host = createVercelSandboxProvider({ secrets, runtime }).withClearedJs(accessor).create({ timeoutMs: 1000 });
    expect(await host.run(pass, budget)).toEqual({ ok: true, terminated: false });
    expect(secrets.get).toHaveBeenCalledTimes(3);
    expect(accessor).toHaveBeenCalledWith(pass);
    expect(sdk.create.mock.calls[0]![0]).toMatchObject({
      image, timeout: 1000, persistent: false, networkPolicy: "deny-all",
    });
    expect(sdk.create.mock.calls[0]![0]).not.toHaveProperty("runtime");
    expect(sdk.writeFiles).toHaveBeenCalledWith(
      [{ path: "/tmp/ever-zero.cjs", content: Buffer.from("process.exit(0)") }], expect.any(Object),
    );
    expect(sdk.runCommand).toHaveBeenCalledWith("node", ["/tmp/ever-zero.cjs"], expect.any(Object));
    expect(sdk.stop).toHaveBeenCalledOnce();
  },
);
