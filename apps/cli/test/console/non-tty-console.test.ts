/**
 * Bare `0` must NOT crash on a non-TTY stdin (the real end-user bug: piping input or running headless
 * threw Ink's "Raw mode is not supported on the current process.stdin" → exit 1).
 *
 * Two layers are locked:
 *   1. {@link stdinIsInteractive} — the pure decision: a real TTY OR an explicit hosted session
 *      (`EVER_FORCE_CONSOLE=1`) is interactive; a plain piped/headless stdin is NOT (so bare `0` exits
 *      cleanly with a hint instead of mounting a keyboard loop it can never feed).
 *   2. {@link launchConsole} mounted against a REAL non-TTY stdin (a `PassThrough`, `isTTY` falsy) with
 *      `exitOnCtrlC:false` — it renders, stays alive, and tears down WITHOUT throwing the raw-mode
 *      error. The forced-hosted floor relies on exactly this (relayed, non-TTY stdin).
 *
 * Creds-free: no agent, no terminal, no network.
 */

import { afterEach, describe, expect, it } from "vitest";
import { PassThrough } from "node:stream";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { stdinIsInteractive, FORCE_CONSOLE_ENV } from "../../src/bare.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";
import type { RenderOptions } from "ink";

describe("stdinIsInteractive — the bare-`0` console gate", () => {
  it("is interactive for a real TTY stdin", () => {
    expect(stdinIsInteractive({ isTTY: true }, {})).toBe(true);
  });

  it("is NOT interactive for a piped/headless (non-TTY) stdin with no force signal", () => {
    expect(stdinIsInteractive({ isTTY: false }, {})).toBe(false);
    expect(stdinIsInteractive({ isTTY: undefined as unknown as boolean }, {})).toBe(false);
  });

  it("IS interactive for a non-TTY stdin when the hosted force signal is set (relayed session)", () => {
    expect(stdinIsInteractive({ isTTY: false }, { [FORCE_CONSOLE_ENV]: "1" })).toBe(true);
  });

  it("treats any non-`1` force value as off (a stray export never flips local behavior)", () => {
    expect(stdinIsInteractive({ isTTY: false }, { [FORCE_CONSOLE_ENV]: "yes" })).toBe(false);
    expect(stdinIsInteractive({ isTTY: false }, { [FORCE_CONSOLE_ENV]: "" })).toBe(false);
  });
});

describe("launchConsole on a NON-TTY stdin — renders without the raw-mode crash", () => {
  let handle: ConsoleHandle | null = null;
  let dir: string | null = null;
  afterEach(async () => {
    if (handle) handle.unmount();
    handle = null;
    if (dir) await rmTmpDir(dir);
    dir = null;
  });

  it("mounts the REAL Ink app over a non-TTY PassThrough stdin and does NOT throw (no raw-mode error)", async () => {
    // A tmp repoRoot so any session checkpoint write lands in a throwaway dir (never the worktree cwd).
    dir = await makeTmpDir();
    const stdin = new PassThrough(); // a plain stream: `isTTY` is undefined → NOT a TTY, no setRawMode.
    const stdout = new PassThrough();
    let frames = "";
    stdout.on("data", (c: Buffer) => {
      frames += c.toString();
    });
    // Capture anything React/Ink logs so a SWALLOWED raw-mode crash (caught by Ink's error boundary,
    // which only prints to console.error rather than throwing) still fails this test — the bug was that
    // `useInput` called `setRawMode` on a non-TTY stdin and the error boundary hid it.
    const errors: string[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args.map(String).join(" "));
    };
    // exitOnCtrlC:false mirrors what bare.ts now passes so Ink never grabs raw mode for Ctrl-C.
    const render: RenderOptions = {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      // Ink writes to its own internal buffer; disabling patchConsole keeps the test output clean.
      patchConsole: false,
    };

    try {
      // The crash (if it regressed) would throw synchronously during mount.
      expect(() => {
        handle = launchConsole({ repoRoot: dir!, agent: null, render });
      }).not.toThrow();

      // Give Ink's reconciler + effects (where the buggy `setRawMode` ran) a few ticks to flush. We
      // do NOT hard-assert a frame was written: Ink debounces/buffers frames to a non-TTY stdout
      // differently across platforms (it can coalesce or defer the first write on a slower CI runner),
      // so `frames` count is environment-fragile. Liveness is proven by the degraded submit below + the
      // no-throw / no-raw-mode-error assertions, which are what this test actually guards.
      await new Promise((r) => setTimeout(r, 80));

      // The programmatic submit path still works with no agent (degrades gracefully, no crash) — proof
      // the mounted app is alive and the turn loop runs despite the non-TTY stdin.
      const result = await handle!.submit({ kind: "prompt", text: "hello" });
      expect(result.degraded).toBe(true);
      // The submit fed the live transcript (the app re-rendered, not crashed): the prompt is present.
      expect(handle!.transcript().some((l) => l.content.includes("hello"))).toBe(true);
      void frames; // (frames are captured for debugging; not asserted — see note above.)
    } finally {
      console.error = origError;
    }
    // No raw-mode error was logged (the bug surfaced as an error-boundary console.error, not a throw).
    expect(errors.join("\n")).not.toContain("Raw mode is not supported");
  });
});
