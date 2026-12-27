/**
 * @ever-zero/plugin-sandbox-vercel — the SAME provisioned-run path as host-branches.test.ts, but importing
 * the host module by its RELATIVE source path (`../src/host.js`) rather than through the package barrel.
 *
 * WHY: v8 mis-attributes the executed `api.create(...)` lines as uncovered when the host module is only
 * reached through the re-export barrel (a known v8 import-attribution artifact). Driving the REAL
 * create → runCommand → teardown sequence through the direct module import credits those executed lines
 * to host.ts. Still creds-free: a fake `@vercel/sandbox` API is injected (no real microVM, no network).
 */

import { describe, it, expect } from "vitest";
import type { GatePass } from "@ever-zero/core";
import {
  createVercelServerSandbox,
  type VercelSandboxApi,
  type VercelSandboxHandle,
} from "../src/host.js";

const PASS = {
  ok: true,
  manifest: { generatedAt: new Date(0).toISOString(), deps: [] },
} as GatePass;

const FAKE_CREDS = {
  VERCEL_TOKEN: "tok_fake",
  VERCEL_TEAM_ID: "team_fake",
  VERCEL_PROJECT_ID: "proj_fake",
} as const;

/** A fake `@vercel/sandbox` API recording the create params + teardown, returning a chosen exit code. */
function fakeApi(exitCode: number) {
  const calls = { create: [] as Record<string, unknown>[], stopped: 0 };
  const handle: VercelSandboxHandle = {
    async runCommand() {
      return { exitCode } as Awaited<ReturnType<VercelSandboxHandle["runCommand"]>>;
    },
    async stop() {
      calls.stopped += 1;
    },
  };
  const api: VercelSandboxApi = {
    async create(params): Promise<VercelSandboxHandle> {
      // A real microtask boundary before resolving (mirrors the SDK's async create) so the host's
      // `await api.create(...)` genuinely suspends/resumes.
      await Promise.resolve();
      calls.create.push(params as unknown as Record<string, unknown>);
      return handle;
    },
  };
  return { api, calls };
}

describe("createVercelServerSandbox (direct host import) — provisioned create → run → teardown", () => {
  it("creates the microVM with the resolved creds + egress firewall, runs, and tears down (FR-005)", async () => {
    const { api, calls } = fakeApi(0);
    const sandbox = createVercelServerSandbox({
      env: FAKE_CREDS,
      api,
      runtime: "node24",
      command: () => ({ command: "node", args: ["build.js"] }),
    });
    const result = await sandbox.run(PASS, {
      egressAllow: ["api.example.com"],
      hardTimeoutMs: 1234,
    });
    expect(result).toEqual({ ok: true, terminated: false });
    // The create call carried the resolved creds + the floored timeout + a network policy.
    expect(calls.create).toHaveLength(1);
    const params = calls.create[0]!;
    expect(params.token).toBe("tok_fake");
    expect(params.teamId).toBe("team_fake");
    expect(params.projectId).toBe("proj_fake");
    expect(params.timeout).toBe(1234);
    expect(params.runtime).toBe("node24");
    expect(params.networkPolicy).toBeTruthy();
    expect(calls.stopped).toBe(1); // torn down after the run
  });

  it("a non-zero exit is a failed (untrusted) run, still torn down", async () => {
    const { api, calls } = fakeApi(1);
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result).toEqual({ ok: false, terminated: false });
    expect(calls.stopped).toBe(1);
  });
});
