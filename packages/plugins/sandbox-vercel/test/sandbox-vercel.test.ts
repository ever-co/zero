/**
 * @ever-zero/plugin-sandbox-vercel · test/sandbox-vercel.test.ts — the CREDS-FREE seam suite (026 FR-005).
 *
 * This drives the REAL `ServerSandbox` seam logic — NOT a mock of the host — by injecting a fake
 * `VercelSandboxApi` that stands in for `@vercel/sandbox` without standing up a real Firecracker
 * microVM. Everything the host actually does is exercised for real:
 *   - the egress-firewall mapping (profile allowlist → NetworkPolicy, fail-closed `deny-all`, FR-005);
 *   - GatePass-only acceptance (the seam takes a GatePass; nothing runs that the gate did not clear);
 *   - microVM TEARDOWN after the run (`stop()` always called — FR-005 "torn down after the run");
 *   - the hard-timeout / egress-firewall → `terminated` classification (reported, never trusted, §58.2);
 *   - TYPED-PENDING when creds are absent (throws SandboxNotProvisionedError → caller degrades; no fake
 *     run) — the creds-free standing behavior.
 * Creds-free; runs everywhere. The REAL Vercel API legs are in test/live/ (gated on VERCEL_TOKEN).
 */

import { describe, it, expect } from "vitest";
import {
  createVercelServerSandbox,
  VERCEL_SANDBOX_BACKEND,
  toNetworkPolicy,
  permitsEgress,
  resolveVercelCredentials,
  missingVercelCredentials,
  isVercelSandboxProvisioned,
  ServerSandboxVercelRef,
  sandboxVercelPlugin,
  SERVER_SANDBOX_VERCEL_TOKEN,
  type VercelSandboxApi,
  type VercelSandboxHandle,
} from "../src/index.js";
import { SandboxNotProvisionedError, makeHost } from "@ever-zero/core";
import type { GatePass, Host } from "@ever-zero/core";

/** A fabricated GatePass (the proof-the-gate-ran token; in tests we mint it directly). */
const PASS = { ok: true, manifest: { generatedAt: new Date(0).toISOString(), deps: [] } } as GatePass;

/** Complete fake creds so the provisioned path runs against the injected fake API (no real creds). */
const FAKE_CREDS = {
  VERCEL_TOKEN: "tok_fake",
  VERCEL_TEAM_ID: "team_fake",
  VERCEL_PROJECT_ID: "proj_fake",
} as const;

/** A recording fake `@vercel/sandbox` API — captures create params + records teardown, no real microVM. */
function fakeApi(opts: {
  exitCode?: number;
  createThrows?: Error;
  runThrows?: Error;
}): {
  api: VercelSandboxApi;
  calls: {
    create: Array<Record<string, unknown>>;
    ran: Array<{ command: string; args?: string[]; timeoutMs?: number }>;
    stopped: number;
  };
} {
  const calls = { create: [] as Array<Record<string, unknown>>, ran: [] as Array<{ command: string; args?: string[]; timeoutMs?: number }>, stopped: 0 };
  const handle: VercelSandboxHandle = {
    async runCommand(command, args, o): Promise<{ exitCode: number }> {
      calls.ran.push({ command, args, timeoutMs: o?.timeoutMs });
      if (opts.runThrows) throw opts.runThrows;
      return { exitCode: opts.exitCode ?? 0 };
    },
    async stop(): Promise<unknown> {
      calls.stopped += 1;
      return undefined;
    },
  };
  const api: VercelSandboxApi = {
    async create(params): Promise<VercelSandboxHandle> {
      calls.create.push(params as unknown as Record<string, unknown>);
      if (opts.createThrows) throw opts.createThrows;
      return handle;
    },
  };
  return { api, calls };
}

describe("egress-firewall mapping (FR-005) — profile allowlist → NetworkPolicy, fail-closed", () => {
  it("an EMPTY allowlist maps to 'deny-all' (no egress — never allow-all)", () => {
    expect(toNetworkPolicy([])).toBe("deny-all");
    expect(permitsEgress("deny-all")).toBe(false);
  });

  it("a non-empty allowlist maps to { allow: [...hosts] } and permits exactly those", () => {
    const hosts: Host[] = [makeHost("api.example.com"), makeHost("cdn.example.com")];
    const policy = toNetworkPolicy(hosts);
    expect(policy).toEqual({ allow: ["api.example.com", "cdn.example.com"] });
    expect(permitsEgress(policy)).toBe(true);
  });

  it("de-dupes and drops blank hosts (the allowlist is a set)", () => {
    const hosts: Host[] = [makeHost("a.com"), makeHost("a.com"), makeHost("  "), makeHost("b.com")];
    expect(toNetworkPolicy(hosts)).toEqual({ allow: ["a.com", "b.com"] });
  });
});

describe("credentials resolution — typed-pending when incomplete (FR-005, NFR-005)", () => {
  it("resolves the triple only when all three are present", () => {
    expect(resolveVercelCredentials(FAKE_CREDS)).toEqual({ token: "tok_fake", teamId: "team_fake", projectId: "proj_fake" });
    expect(resolveVercelCredentials({ VERCEL_TOKEN: "x" })).toBeUndefined(); // missing team + project
    expect(resolveVercelCredentials({})).toBeUndefined();
  });

  it("reports exactly which credential names are missing (never a value)", () => {
    expect(missingVercelCredentials({ VERCEL_TOKEN: "x" })).toEqual(["VERCEL_TEAM_ID", "VERCEL_PROJECT_ID"]);
    expect(isVercelSandboxProvisioned(FAKE_CREDS)).toBe(true);
    expect(isVercelSandboxProvisioned({})).toBe(false);
  });
});

describe("the ServerSandbox seam — backend + GatePass-only + provisioned run", () => {
  it("reports backend 'vercel-sandbox' (NFR-005)", () => {
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS });
    expect(sandbox.backend).toBe(VERCEL_SANDBOX_BACKEND);
    expect(sandbox.backend).toBe("vercel-sandbox");
  });

  it("a provisioned run creates the microVM with the egress firewall + hard timeout, then tears it down", async () => {
    const { api, calls } = fakeApi({ exitCode: 0 });
    const sandbox = createVercelServerSandbox({
      env: FAKE_CREDS,
      api,
      command: () => ({ command: "node", args: ["build.js"] }),
    });

    const egress: Host[] = [makeHost("registry.npmjs.org")];
    const result = await sandbox.run(PASS, { egressAllow: egress, hardTimeoutMs: 5000 });

    expect(result).toEqual({ ok: true, terminated: false });
    // The microVM was created with the firewall locked to the allowlist + the hard timeout (FR-005).
    expect(calls.create).toHaveLength(1);
    expect(calls.create[0]).toMatchObject({
      networkPolicy: { allow: ["registry.npmjs.org"] },
      timeout: 5000,
      token: "tok_fake",
      teamId: "team_fake",
      projectId: "proj_fake",
      runtime: "node26",
    });
    // The cleared artifact's command ran with the per-command timeout.
    expect(calls.ran).toEqual([{ command: "node", args: ["build.js"], timeoutMs: 5000 }]);
    // The microVM was torn down after the run (FR-005 "torn down after the run").
    expect(calls.stopped).toBe(1);
  });

  it("an empty egress allowlist locks the microVM to deny-all (fail-closed)", async () => {
    const { api, calls } = fakeApi({ exitCode: 0 });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(calls.create[0]).toMatchObject({ networkPolicy: "deny-all" });
  });

  it("a non-zero exit is a failed (but not terminated) run — never trusted (§58.2)", async () => {
    const { api } = fakeApi({ exitCode: 1 });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result).toEqual({ ok: false, terminated: false });
  });
});

describe("hard-timeout / egress-firewall → terminated (reported, never trusted, FR-005 edge case)", () => {
  it("a SIGKILL timeout thrown by runCommand is classified as terminated, and the microVM is still torn down", async () => {
    const { api, calls } = fakeApi({ runThrows: new Error("command killed: SIGKILL after timeout") });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [makeHost("a.com")], hardTimeoutMs: 50 });
    expect(result).toEqual({ ok: false, terminated: true });
    expect(calls.stopped).toBe(1); // torn down even on a termination
  });

  it("an egress-firewall network error is classified as terminated", async () => {
    const { api } = fakeApi({ runThrows: new Error("network blocked by firewall policy") });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result.terminated).toBe(true);
  });

  it("a microVM create failure is contained (terminated if it looks like a timeout/network)", async () => {
    const { api, calls } = fakeApi({ createThrows: new Error("sandbox create timed out") });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result.terminated).toBe(true);
    expect(calls.stopped).toBe(0); // nothing to tear down — create never returned a handle
  });
});

describe("typed-pending when NOT provisioned (no fake run — the creds-free standing behavior)", () => {
  it("run() throws SandboxNotProvisionedError when creds are absent, naming the missing keys", async () => {
    const sandbox = createVercelServerSandbox({ env: {} }); // no creds
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 })).rejects.toBeInstanceOf(
      SandboxNotProvisionedError,
    );
    await expect(
      sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 }),
    ).rejects.toThrow(/VERCEL_TOKEN/);
  });

  it("does NOT touch the @vercel/sandbox API at all when unprovisioned (no faked run)", async () => {
    const { api, calls } = fakeApi({ exitCode: 0 });
    const sandbox = createVercelServerSandbox({ env: {}, api }); // creds absent — api must never be called
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 })).rejects.toBeInstanceOf(
      SandboxNotProvisionedError,
    );
    expect(calls.create).toHaveLength(0);
    expect(calls.stopped).toBe(0);
  });
});

describe("the plugin entry (definePlugin) — token-wired, work-free at import", () => {
  it("provides the ServerSandbox behind ServerSandboxVercelRef and declares its needs", () => {
    expect(sandboxVercelPlugin.name).toBe("@ever-zero/plugin-sandbox-vercel");
    expect(SERVER_SANDBOX_VERCEL_TOKEN).toBe("ever.sandbox.vercel");
    const provided = sandboxVercelPlugin.provides ?? [];
    const reg = provided.find((p) => p.ref === ServerSandboxVercelRef);
    expect(reg).toBeDefined();
    const factory = reg!.impl as (ctx: unknown) => { backend: string };
    expect(factory({}).backend).toBe("vercel-sandbox");
  });
});
