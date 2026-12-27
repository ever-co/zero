/**
 * @ever-zero/plugin-ui — REAL tests for the cross-platform browser opener (command/open-browser.ts).
 *
 * isHeadless + isOpenableUrl are pure and fully exercised. openBrowser's skip arms (headless / non-web
 * URL) are asserted directly; its REAL spawn arm is exercised with `node:child_process.spawn` MOCKED —
 * asserting the OS opener is invoked (with the URL as a DISTINCT argv entry) and that it returns `true`.
 * The spawn is mocked, never real: a genuine `start`/`open`/`xdg-open` to a live URL would pop a visible
 * browser tab on an interactive dev machine every test run (the discard-port URL below made this obvious).
 */

import { describe, expect, it, vi } from "vitest";
import { platform } from "node:os";
import * as childProcess from "node:child_process";
import { isHeadless, isOpenableUrl, openBrowser } from "../src/command/open-browser.js";

// Mock the OS opener spawn so the "real spawn arm" below is exercised WITHOUT launching a real browser.
// (A `vi.spyOn(childProcess, "spawn")` does NOT intercept open-browser.ts's `import { spawn }` named
// binding — only mocking the module does.) The skip-arm tests never reach spawn, so a file-wide mock is
// safe; each test sets its own return value.
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn() };
});

describe("isHeadless", () => {
  it("is headless when EVER_NO_OPEN or CI is set", () => {
    expect(isHeadless({ EVER_NO_OPEN: "1" })).toBe(true);
    expect(isHeadless({ CI: "true" })).toBe(true);
  });

  it("on Linux, is headless without DISPLAY/WAYLAND_DISPLAY; not headless with one", () => {
    // The platform()-gated arm only applies on linux; assert the env logic the way the code reads it.
    if (platform() === "linux") {
      expect(isHeadless({})).toBe(true);
      expect(isHeadless({ DISPLAY: ":0" })).toBe(false);
      expect(isHeadless({ WAYLAND_DISPLAY: "wayland-0" })).toBe(false);
    } else {
      // Off-linux, a bare env (no CI/opt-out) is NOT headless.
      expect(isHeadless({})).toBe(false);
    }
  });
});

describe("isOpenableUrl", () => {
  it("accepts http + https; rejects other schemes and malformed input", () => {
    expect(isOpenableUrl("http://localhost:3000/")).toBe(true);
    expect(isOpenableUrl("https://one-app.ever.co")).toBe(true);
    expect(isOpenableUrl("file:///etc/passwd")).toBe(false);
    expect(isOpenableUrl("javascript:alert(1)")).toBe(false);
    expect(isOpenableUrl("not a url")).toBe(false); // new URL throws -> false
  });
});

describe("openBrowser", () => {
  it("returns false (skips) in a headless env without spawning", async () => {
    expect(await openBrowser("http://localhost:3000/", { CI: "1" })).toBe(false);
  });

  it("returns false (skips) for a non-web URL", async () => {
    expect(await openBrowser("file:///tmp/x", { EVER_NO_OPEN: undefined } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("launches the OS opener for a web URL when not headless (spawns the opener, returns true)", async () => {
    // Force NOT-headless on every platform (no CI/opt-out; provide a DISPLAY so the linux arm passes).
    const env: NodeJS.ProcessEnv = { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" };
    // `spawn` is the module mock (see vi.mock above): the arm runs but NO real browser launches.
    const spawnMock = vi.mocked(childProcess.spawn);
    const unref = vi.fn();
    spawnMock.mockReturnValue({ unref } as unknown as ReturnType<typeof childProcess.spawn>);
    try {
      const launched = await openBrowser("http://127.0.0.1:9/", env);
      expect(launched).toBe(true);
      expect(spawnMock).toHaveBeenCalledTimes(1);
      expect(unref).toHaveBeenCalledTimes(1);
      // The URL is passed as a DISTINCT argv entry (never interpolated into a shell string).
      const passedArgs = spawnMock.mock.calls[0]?.[1] as readonly string[];
      expect(passedArgs).toContain("http://127.0.0.1:9/");
    } finally {
      spawnMock.mockReset();
    }
  });
});
