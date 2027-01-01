/** Shared hosted adapter contract (§58.2, 057 FR-005). */
import { describe, expect, it, vi } from "vitest";
import { makeHost, SandboxNotProvisionedError, type GatePass } from "@ever-zero/core";
import {
  clearedSource, exactHosts, executionBudget, hostedProvider, readSecret, runIsolated,
  type IsolatedRun,
} from "../src/index.js";

const pass: GatePass = { ok: true, manifest: { generatedAt: "2026-01-01T00:00:00Z", deps: [] } };
const opts = { egressAllow: [], hardTimeoutMs: 2000 };

describe("common execution policy", () => {
  it("only narrows the effective budget and rejects unsupported caps before execution", () => {
    expect(executionBudget(pass, { ...opts, limits: { timeoutMs: 800 } }, { timeoutMs: 250 })).toBe(250);
    expect(executionBudget(pass, opts, { timeoutMs: 3000 })).toBe(2000);
    expect(() => executionBudget(pass, { ...opts, hardTimeoutMs: NaN })).toThrow(/deadline/);
    expect(() => executionBudget(pass, opts, { cpuMs: 123 })).toThrow(/caps/);
    expect(() => executionBudget(pass, { ...opts, limits: { memoryMb: 128 } })).toThrow(/caps/);
    expect(() => executionBudget(pass, { ...opts, limits: { maxOutputBytes: 64 } })).toThrow(/caps/);
    expect(() => executionBudget({ ok: false } as unknown as GatePass, opts)).toThrow(/GatePass/);
    expect(() => executionBudget({ ok: true } as GatePass, opts)).toThrow(/GatePass/);
  });

  it("refuses ambiguous grants and keeps exact names", () => {
    for (const host of ["*.example.org", "a,b", "https://example.org", "a..b", "0.0.0.0/0", "127.0.0.1"]) {
      expect(() => exactHosts([makeHost(host)])).toThrow(/host/);
    }
    expect(exactHosts(["api.example.org", " ", "api.example.org"].map(makeHost))).toEqual(["api.example.org"]);
    expect(exactHosts([])).toEqual([]);
  });

  it("takes missing credentials from an injected resolver as authoritative", async () => {
    const secrets = { get: vi.fn(async () => undefined) };
    await expect(readSecret({ env: { KEY: "unused" }, secrets }, "KEY")).rejects.toBeInstanceOf(SandboxNotProvisionedError);
    expect(secrets.get).toHaveBeenCalledWith("KEY");
  });

  it("requires a cleared accessor and binds it independently to each provider", () => {
    const factory = vi.fn(() => ({ backend: "test", run: vi.fn() }));
    const provider = hostedProvider("test", factory);
    const codeFor = vi.fn(() => "run()");
    provider.withClearedJs(codeFor).create({ timeoutMs: 100 });
    expect(factory).toHaveBeenCalledWith(codeFor, { timeoutMs: 100 });
    provider.create();
    expect(factory).toHaveBeenLastCalledWith(undefined, undefined);
    expect(() => clearedSource({}, pass)).toThrow(/accessor/);
    expect(clearedSource({ codeFor }, pass)).toBe("run()");
    expect(codeFor).toHaveBeenCalledWith(pass);
  });
});

describe("instance ownership", () => {
  it("stops a late instance without running code", async () => {
    let finish!: (value: IsolatedRun) => void;
    const pending = new Promise<IsolatedRun>((resolve) => { finish = resolve; });
    const instance = { execute: vi.fn(async () => 0), stop: vi.fn(async () => {}) };
    expect(await runIsolated(5, () => pending)).toEqual({ ok: false, terminated: true });
    finish(instance);
    await pending;
    expect(instance.execute).not.toHaveBeenCalled();
    expect(instance.stop).toHaveBeenCalledOnce();
  });

  it("stops a stalled command at the local deadline", async () => {
    const stop = vi.fn(async () => {});
    const result = await runIsolated(5, async () => ({ execute: () => new Promise(() => {}), stop }));
    expect(result).toEqual({ ok: false, terminated: true });
    expect(stop).toHaveBeenCalledOnce();
  });

  it("classifies ordinary exits, kills and failures while releasing each instance once", async () => {
    for (const [exitCode, ok, terminated] of [[0, true, false], [1, false, false], [137, false, true]] as const) {
      const stop = vi.fn(async () => {});
      expect(await runIsolated(500, async () => ({ execute: async () => exitCode, stop }))).toEqual({ ok, terminated });
      expect(stop).toHaveBeenCalledOnce();
    }
    const stop = vi.fn(async () => {});
    const result = await runIsolated(500, async () => ({
      execute: async () => { throw new Error("network blocked"); }, stop,
    }));
    expect(result).toEqual({ ok: false, terminated: true });
    expect(stop).toHaveBeenCalledOnce();
  });
});
