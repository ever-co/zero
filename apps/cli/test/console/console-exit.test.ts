/**
 * The console MUST be exitable (user-reported: no `/quit`, no `/exit`, and Ctrl-C did nothing — the
 * session was a roach motel). bare `0` renders with Ink's `exitOnCtrlC:false` (so Ink never grabs raw
 * mode for its own Ctrl-C handler), which removed the ONLY built-in exit; nothing replaced it. These
 * tests mount the REAL Ink console over a fake TTY and prove every exit affordance ends the session
 * (`waitUntilExit()` resolves): Ctrl-C, Ctrl-D, `/quit`, and `/exit` — and that a normal line does not.
 */

import { afterEach, describe, expect, it } from "vitest";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { makeFakeAgent } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout, flush, type FakeStdin } from "./ink-tty.js";
import type { RenderOptions } from "ink";

const handles: ConsoleHandle[] = [];

function mount(): { handle: ConsoleHandle; stdin: FakeStdin } {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const render: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    // EXACTLY bare `0`'s posture: Ink's own Ctrl-C handler is OFF, so our explicit exit is the only one.
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  };
  const handle = launchConsole({ repoRoot: "/repo", agent: makeFakeAgent("hi"), render });
  handles.push(handle);
  return { handle, stdin };
}

/**
 * Drive the keystroke sequence, then poll render ticks until the console exits (or the budget runs
 * out). `waitUntilExit()` is registered BEFORE the keystrokes process so Ink's exit-promise resolver is
 * wired when `unmount()` fires. Typed chars need a few ticks to drain into the React buffer before
 * Enter, so `keys` runs with interleaved flushes.
 */
async function exitsOn(keys: (stdin: FakeStdin) => Promise<void>, ticks = 80): Promise<boolean> {
  const { handle, stdin } = mount();
  await flush(2); // let the input line mount + raw mode activate
  let exited = false;
  void handle.waitUntilExit().then(() => {
    exited = true;
  });
  await keys(stdin);
  for (let i = 0; i < ticks && !exited; i++) await flush(1);
  return exited;
}

/** Type a line char-by-char (draining between) then press Enter. */
async function typeLine(stdin: FakeStdin, line: string): Promise<void> {
  for (const ch of line) stdin.write(ch);
  await flush(4); // drain all chars into the controlled buffer before Enter
  stdin.write("\r");
}

afterEach(() => {
  while (handles.length > 0) {
    try {
      handles.pop()!.unmount();
    } catch {
      /* already unmounted */
    }
  }
});

describe("console exit affordances (real Ink mount, creds-free)", () => {
  it("Ctrl-C ends the session", async () => {
    expect(await exitsOn(async (s) => s.write("\x03"))).toBe(true);
  });

  it("Ctrl-D ends the session", async () => {
    expect(await exitsOn(async (s) => s.write("\x04"))).toBe(true);
  });

  it("`/quit` ends the session", async () => {
    expect(await exitsOn((s) => typeLine(s, "/quit"))).toBe(true);
  });

  it("`/exit` ends the session", async () => {
    expect(await exitsOn((s) => typeLine(s, "/exit"))).toBe(true);
  });

  it("a normal typed line does NOT exit (only the explicit affordances do)", async () => {
    expect(await exitsOn((s) => typeLine(s, "hello there"), 16)).toBe(false);
  });
});
