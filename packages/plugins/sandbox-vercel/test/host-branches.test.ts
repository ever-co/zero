/**
 * @ever-zero/plugin-sandbox-vercel · test/host-branches.test.ts — coverage-guided branch fill (026 FR-005).
 *
 * The creds-free seam suite (sandbox-vercel.test.ts) drives the happy path + the headline edge cases.
 * This file pins the REMAINING real branches of the host's pure decision logic, driving them through the
 * actual exported functions with the injectable fake `VercelSandboxApi` — NO mock of the host itself:
 *   - `isTerminationError` (via `run` + a thrown error): EACH keyword class is a termination
 *     (`killed`, `network`, `egress` on their own, not only the combined SIGKILL/firewall messages the
 *     headline suite hits) AND a NON-matching error is a non-termination (the false branch);
 *   - a thrown value with NO `message` property is stringified (the `String(err)` arm of the classifier);
 *   - a `stop()` that THROWS during teardown is swallowed — the run's result still stands (FR-005);
 *   - the hard-timeout floor `Math.max(1, Math.floor(hardTimeoutMs))` — a fractional, zero, and negative
 *     timeout all floor to >= 1 (the microVM is never created with a 0/negative/NaN-ish timeout);
 *   - the DEFAULT `command` (a benign `node --version` liveness probe) runs when none is supplied;
 *   - `permitsEgress("allow-all")` and the object-form `{ allow: {...} }` arms of the predicate;
 *   - `missingVercelCredentials` partial-missing branches (token+team present, only project missing).
 * Creds-free; no real microVM, no network.
 */

import { describe, it, expect } from "vitest";
import {
  createVercelServerSandbox,
  permitsEgress,
  missingVercelCredentials,
  type VercelSandboxApi,
  type VercelSandboxHandle,
} from "../src/index.js";
import type { GatePass } from "@ever-zero/core";
import type { NetworkPolicy } from "@vercel/sandbox";

const PASS = { ok: true, manifest: { generatedAt: new Date(0).toISOString(), deps: [] } } as GatePass;

const FAKE_CREDS = {
  VERCEL_TOKEN: "tok_fake",
  VERCEL_TEAM_ID: "team_fake",
  VERCEL_PROJECT_ID: "proj_fake",
} as const;

/**
 * A fake `@vercel/sandbox` API that records create params + teardown, and can be told to throw at
 * run-time, at stop-time, or to return a chosen exit code. `runThrows` accepts any value (not just an
 * Error) so we can drive the classifier's non-Error stringification arm.
 */
function fakeApi(opts: {
  exitCode?: number;
  runThrows?: unknown;
  stopThrows?: Error;
}): {
  api: VercelSandboxApi;
  calls: { create: Array<Record<string, unknown>>; ran: Array<{ command: string; args?: string[] }>; stopped: number };
} {
  const calls = {
    create: [] as Array<Record<string, unknown>>,
    ran: [] as Array<{ command: string; args?: string[] }>,
    stopped: 0,
  };
  const handle: VercelSandboxHandle = {
    async runCommand(command, args): Promise<{ exitCode: number }> {
      calls.ran.push({ command, args });
      if ("runThrows" in opts && opts.runThrows !== undefined) throw opts.runThrows;
      return { exitCode: opts.exitCode ?? 0 };
    },
    async stop(): Promise<unknown> {
      calls.stopped += 1;
      if (opts.stopThrows) throw opts.stopThrows;
      return undefined;
    },
  };
  const api: VercelSandboxApi = {
    async create(params): Promise<VercelSandboxHandle> {
      calls.create.push(params as unknown as Record<string, unknown>);
      return handle;
    },
  };
  return { api, calls };
}

describe("isTerminationError — each keyword class is a termination (the individual branches)", () => {
  // The headline suite only hits combined messages (SIGKILL-after-timeout, firewall-network). These pin
  // the remaining single-keyword arms of the OR so the classifier's branch coverage is complete.
  const terminating: Array<{ name: string; message: string }> = [
    { name: "killed (process killed, no SIGKILL/timeout word)", message: "the process was killed" },
    { name: "network (a bare network error)", message: "ECONN: network unreachable" },
    { name: "egress (an egress denial)", message: "egress denied by policy" },
    { name: "timed out (the 'timed out' phrasing, distinct from 'timeout')", message: "operation timed out" },
  ];

  for (const { name, message } of terminating) {
    it(`'${name}' → terminated:true`, async () => {
      const { api, calls } = fakeApi({ runThrows: new Error(message) });
      const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
      const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
      expect(result).toEqual({ ok: false, terminated: true });
      expect(calls.stopped).toBe(1); // still torn down on a termination
    });
  }

  it("a NON-matching error is a non-termination (the false branch) — failed but not terminated", async () => {
    const { api } = fakeApi({ runThrows: new Error("TypeError: cannot read property of undefined") });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result).toEqual({ ok: false, terminated: false });
  });

  it("a thrown value with NO message property is stringified (the String(err) classifier arm)", async () => {
    // A bare string carrying a termination keyword — not an object with `.message`, so the classifier
    // must fall to `String(err)`. "killed" makes it a termination, proving the string path was taken.
    const { api } = fakeApi({ runThrows: "process killed mid-run" });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result).toEqual({ ok: false, terminated: true });
  });

  it("a thrown non-Error object WITHOUT a termination keyword is a non-termination", async () => {
    const { api } = fakeApi({ runThrows: { detail: "some plain failure object" } });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result).toEqual({ ok: false, terminated: false });
  });
});

describe("teardown is best-effort — a stop() that throws is swallowed (FR-005)", () => {
  it("a successful run with a throwing stop() still returns ok and does not propagate the stop error", async () => {
    const { api, calls } = fakeApi({ exitCode: 0, stopThrows: new Error("microVM already gone") });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    // The stop() threw, but the run's result stands and nothing leaked to the caller (the realm is
    // ephemeral regardless — FR-005 "torn down after the run", a stop failure is irrelevant).
    expect(result).toEqual({ ok: true, terminated: false });
    expect(calls.stopped).toBe(1); // stop WAS attempted
  });

  it("a terminated run with a throwing stop() is still contained (both swallow paths)", async () => {
    const { api, calls } = fakeApi({ runThrows: new Error("SIGKILL"), stopThrows: new Error("gone") });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result).toEqual({ ok: false, terminated: true });
    expect(calls.stopped).toBe(1);
  });
});

describe("hard-timeout floor — Math.max(1, Math.floor(hardTimeoutMs)) (the microVM is never created with <1)", () => {
  it("a fractional timeout is floored to an integer", async () => {
    const { api, calls } = fakeApi({ exitCode: 0 });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1500.9 });
    expect(calls.create[0]).toMatchObject({ timeout: 1500 });
  });

  it("a zero timeout floors UP to 1 (never a 0-timeout microVM)", async () => {
    const { api, calls } = fakeApi({ exitCode: 0 });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 0 });
    expect(calls.create[0]).toMatchObject({ timeout: 1 });
  });

  it("a negative timeout floors UP to 1 (never a negative-timeout microVM)", async () => {
    const { api, calls } = fakeApi({ exitCode: 0 });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api });
    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: -500 });
    expect(calls.create[0]).toMatchObject({ timeout: 1 });
  });
});

describe("the DEFAULT command (no `command` option) — a benign node --version liveness probe", () => {
  it("runs `node --version` when no command is supplied", async () => {
    const { api, calls } = fakeApi({ exitCode: 0 });
    const sandbox = createVercelServerSandbox({ env: FAKE_CREDS, api }); // no `command`
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result).toEqual({ ok: true, terminated: false });
    expect(calls.ran).toEqual([{ command: "node", args: ["--version"] }]);
  });
});

describe("permitsEgress — the remaining policy arms", () => {
  it("'allow-all' permits egress (the allow-all literal arm)", () => {
    expect(permitsEgress("allow-all")).toBe(true);
  });

  it("an object policy with a non-array, populated `allow` permits egress (the object-allow arm)", () => {
    // The Vercel NetworkPolicy object form can carry a richer `allow` matcher object (not an array).
    // The predicate must treat a populated object `allow` as "permits egress".
    const policy = { allow: { hosts: ["a.com"] } } as unknown as NetworkPolicy;
    expect(permitsEgress(policy)).toBe(true);
  });

  it("an object policy with an EMPTY object `allow` does not permit egress", () => {
    const policy = { allow: {} } as unknown as NetworkPolicy;
    expect(permitsEgress(policy)).toBe(false);
  });

  it("an object policy with an empty ARRAY `allow` does not permit egress", () => {
    const policy = { allow: [] } as unknown as NetworkPolicy;
    expect(permitsEgress(policy)).toBe(false);
  });
});

describe("missingVercelCredentials — partial-missing branches", () => {
  it("token+team present, only project missing → reports just the project name", () => {
    expect(missingVercelCredentials({ VERCEL_TOKEN: "x", VERCEL_TEAM_ID: "y" })).toEqual([
      "VERCEL_PROJECT_ID",
    ]);
  });

  it("token+project present, only team missing → reports just the team name", () => {
    expect(missingVercelCredentials({ VERCEL_TOKEN: "x", VERCEL_PROJECT_ID: "z" })).toEqual([
      "VERCEL_TEAM_ID",
    ]);
  });

  it("all present → nothing missing (the all-false-branch case)", () => {
    expect(missingVercelCredentials(FAKE_CREDS)).toEqual([]);
  });

  it("a whitespace-only credential counts as missing (the .trim() guard)", () => {
    expect(missingVercelCredentials({ VERCEL_TOKEN: "   ", VERCEL_TEAM_ID: "y", VERCEL_PROJECT_ID: "z" })).toEqual([
      "VERCEL_TOKEN",
    ]);
  });
});
