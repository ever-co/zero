/**
 * bare-`0` SELF-UPDATE wiring — the caller-side contract in runBare's console branch that the
 * update-check unit tests can't reach: on an accepted+installed update it (1) sets the re-exec loop
 * guard BEFORE restarting, (2) re-execs `0` from PATH, (3) NEVER falls through to the local-AI offer /
 * console (no double-prompt, no stale-code console), and on a no-update result it DOES fall through to
 * the console as before. Drives the REAL runBare with the update-check gate forced ON and the
 * `child_process.spawnSync` re-exec + the Ink launch mocked, over a real temp ever repo whose explicit
 * `agent:` config skips the local-AI offer (so the only re-exec in play is the self-update one).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";

// Ink launch + surface — never mount a real terminal app.
const launchConsole = vi.fn(() => ({ waitUntilExit: () => Promise.resolve() }));
vi.mock("../src/console/launch.js", () => ({ launchConsole: (o: unknown) => launchConsole(o) }));
vi.mock("../src/console/console-surface.js", () => ({
  resolveConsoleSurface: () => ({ tools: [], hooks: [], mcpPrompts: [] }),
}));

// Controllable update-check seam (the real JUST_RAN_ENV name is preserved so the loop-guard set is asserted).
const shouldRun = vi.fn(() => true);
const maybeOffer = vi.fn(async () => ({
  currentVersion: "0.1.14",
  latestVersion: "0.1.15",
  offered: true,
  accepted: true,
  updated: true,
}));
vi.mock("../src/update-check.js", () => ({
  shouldRunUpdateCheck: (...a: unknown[]) => shouldRun(...(a as [])),
  maybeOfferSelfUpdate: (...a: unknown[]) => maybeOffer(...(a as [])),
  JUST_RAN_ENV: "EVER_SELF_UPDATE_JUST_RAN",
}));

// Intercept the re-exec spawn (spread the real module; only spawnSync is faked) and record the env
// loop-guard at call time + the command it re-execs.
let spawnCalls: { command: unknown; justRan: string | undefined; opts: unknown }[] = [];
let spawnResult: { status: number | null; error?: Error } = { status: 0 };
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawnSync: (command: unknown, opts: unknown) => {
      spawnCalls.push({ command, justRan: process.env.EVER_SELF_UPDATE_JUST_RAN, opts });
      return spawnResult;
    },
  };
});

import { runBare } from "../src/bare.js";

let cwdSpy: ReturnType<typeof vi.spyOn> | undefined;
let prevIsTTY: boolean | undefined;
let prevExitCode: typeof process.exitCode;
let logged: string[];
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  logged = [];
  spawnCalls = [];
  spawnResult = { status: 0 };
  prevIsTTY = process.stdin.isTTY;
  prevExitCode = process.exitCode;
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  delete process.env.EVER_SELF_UPDATE_JUST_RAN;
  shouldRun.mockReturnValue(true);
  maybeOffer.mockResolvedValue({
    currentVersion: "0.1.14",
    latestVersion: "0.1.15",
    offered: true,
    accepted: true,
    updated: true,
  });
  launchConsole.mockClear();
  // ctx.log writes via process.stdout.write (kernel-bridge), so capture that — not console.log.
  logSpy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation(((chunk: unknown) => {
      logged.push(String(chunk));
      return true;
    }) as unknown as typeof process.stdout.write);
});
afterEach(() => {
  Object.defineProperty(process.stdin, "isTTY", { value: prevIsTTY, configurable: true });
  process.exitCode = prevExitCode;
  delete process.env.EVER_SELF_UPDATE_JUST_RAN;
  cwdSpy?.mockRestore();
  logSpy.mockRestore();
});

function chdirTo(dir: string): void {
  cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(dir);
}

describe("runBare — self-update accepted ⇒ restart on the new version, skip the console", () => {
  it("sets the loop guard BEFORE re-exec, re-execs `0` from PATH, propagates the exit code, and NEVER mounts the console", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir, "agent: ever-provider-local\n"); // explicit config ⇒ local-AI offer is skipped
      chdirTo(dir);
      spawnResult = { status: 7 };

      await runBare([]);

      // The re-exec ran exactly once...
      expect(spawnCalls).toHaveLength(1);
      // ...with the loop guard already set (so the fresh process can't re-check / infinite-loop)...
      expect(spawnCalls[0]!.justRan).toBe("1");
      // ...re-execing `0` resolved from PATH (a command string), not the in-memory node argv...
      expect(spawnCalls[0]!.command).toBe("0");
      expect((spawnCalls[0]!.opts as { shell?: boolean }).shell).toBe(true);
      // ...the restarted session's exit code is propagated (was previously discarded)...
      expect(process.exitCode).toBe(7);
      // ...and we NEVER fell through to the console (no double-prompt / no stale-code console).
      expect(launchConsole).not.toHaveBeenCalled();
      expect(logged.join("\n")).toMatch(/Restarting `0` on the new version/);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("on a re-exec spawn FAILURE: logs the 'run `0` again' hint and still does NOT mount the old-code console", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir, "agent: ever-provider-local\n");
      chdirTo(dir);
      spawnResult = { status: null, error: new Error("ENOENT") };

      await runBare([]);

      expect(spawnCalls).toHaveLength(1);
      expect(logged.join("\n")).toMatch(/Updated — run `0` again to use the new version/);
      expect(launchConsole).not.toHaveBeenCalled();
    } finally {
      await rmTmpDir(dir);
    }
  });
});

describe("runBare — no update available ⇒ falls through to the console as before", () => {
  it("does not re-exec and DOES mount the console", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir, "agent: ever-provider-local\n");
      chdirTo(dir);
      maybeOffer.mockResolvedValue({
        currentVersion: "0.1.14",
        latestVersion: "0.1.14",
        offered: false,
        accepted: false,
        updated: false,
      });

      await runBare([]);

      expect(spawnCalls).toHaveLength(0); // no re-exec
      expect(launchConsole).toHaveBeenCalledTimes(1); // normal console boot
    } finally {
      await rmTmpDir(dir);
    }
  });
});
