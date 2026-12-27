/**
 * @ever-zero/plugin-ui — REAL tests for the dependency-free `child_process` PTY spawner (console/pty.ts).
 *
 * These spawn ACTUAL subprocesses (the current `node` binary running a trivial inline script) and
 * assert real stdout bytes, real lifecycle transitions (starting → live → exited/crashed), real
 * stdin writes, resize no-op, kill, and the spawn-error (ENOENT) path. Creds-free, no network — just
 * a short-lived local child process driven through the public `PtyHandle`.
 */

import { describe, expect, it } from "vitest";
import { childProcessSpawner, isTerminalPtyStatus, type PtyStatus } from "../src/console/pty.js";

const NODE = process.execPath;

/** Await a status predicate (or timeout) by subscribing to the handle's status stream. */
function waitForStatus(
  handle: ReturnType<typeof childProcessSpawner.spawn>,
  pred: (s: PtyStatus) => boolean,
  timeoutMs = 5000,
): Promise<PtyStatus> {
  return new Promise((resolve, reject) => {
    if (pred(handle.status())) return resolve(handle.status());
    const off = handle.onStatus((s) => {
      if (pred(s)) {
        off();
        clearTimeout(timer);
        resolve(s);
      }
    });
    const timer = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for status; last=${handle.status()}`));
    }, timeoutMs);
  });
}

describe("isTerminalPtyStatus", () => {
  it("classifies exited/crashed as terminal; starting/live as not", () => {
    expect(isTerminalPtyStatus("exited")).toBe(true);
    expect(isTerminalPtyStatus("crashed")).toBe(true);
    expect(isTerminalPtyStatus("starting")).toBe(false);
    expect(isTerminalPtyStatus("live")).toBe(false);
  });
});

describe("childProcessSpawner — REAL subprocess lifecycle", () => {
  it("rejects an empty command (TypeError before any spawn)", () => {
    expect(() => childProcessSpawner.spawn({ projectName: "p", command: "" })).toThrow(TypeError);
  });

  it("spawns a real process, streams its stdout, and exits cleanly (status 'exited')", async () => {
    const chunks: Uint8Array[] = [];
    const handle = childProcessSpawner.spawn({
      projectName: "echo",
      command: NODE,
      args: ["-e", "process.stdout.write('hello-from-child')"],
    });
    expect(handle.projectName).toBe("echo");
    const off = handle.onData((c) => chunks.push(c));
    const final = await waitForStatus(handle, (s) => s === "exited" || s === "crashed");
    off();
    expect(final).toBe("exited");
    expect(handle.pid).toBeGreaterThan(0);
    const out = new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
    expect(out).toContain("hello-from-child");
    // A write after exit is dropped quietly (terminal-status guard).
    expect(() => handle.write("late")).not.toThrow();
  });

  it("streams stderr too and reports a NON-zero exit as 'crashed'", async () => {
    const chunks: Uint8Array[] = [];
    const handle = childProcessSpawner.spawn({
      projectName: "fail",
      command: NODE,
      args: ["-e", "process.stderr.write('boom'); process.exit(3)"],
    });
    const off = handle.onData((c) => chunks.push(c));
    const final = await waitForStatus(handle, isTerminalPtyStatus);
    off();
    expect(final).toBe("crashed");
    expect(new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))))).toContain("boom");
  });

  it("writes stdin to a real process which echoes it back on stdout", async () => {
    const chunks: Uint8Array[] = [];
    const handle = childProcessSpawner.spawn({
      projectName: "cat",
      command: NODE,
      // Echo one stdin chunk to stdout, then exit.
      args: ["-e", "process.stdin.once('data', (d) => { process.stdout.write(d); process.exit(0); })"],
    });
    const off = handle.onData((c) => chunks.push(c));
    await waitForStatus(handle, (s) => s === "live");
    handle.write("ping-payload");
    await waitForStatus(handle, isTerminalPtyStatus);
    off();
    expect(new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))))).toContain("ping-payload");
  });

  it("kill() terminates a long-running process (reported as 'crashed' via signal)", async () => {
    const handle = childProcessSpawner.spawn({
      projectName: "loop",
      command: NODE,
      args: ["-e", "setInterval(() => {}, 1000)"],
    });
    await waitForStatus(handle, (s) => s === "live");
    handle.resize(80, 24); // no-op on the pipe fallback — just exercises the method
    handle.kill("SIGKILL");
    const final = await waitForStatus(handle, isTerminalPtyStatus);
    expect(final).toBe("crashed");
  });

  it("a missing executable surfaces a spawn error as 'crashed' + records lastError (ENOENT)", async () => {
    const handle = childProcessSpawner.spawn({
      projectName: "missing",
      command: "definitely-not-a-real-binary-xyzzy",
    });
    const final = await waitForStatus(handle, isTerminalPtyStatus);
    expect(final).toBe("crashed");
    const lastError = (handle as unknown as { lastError?: Error }).lastError;
    expect(lastError).toBeInstanceOf(Error);
  });

  it("onStatus / onData unsubscribers detach the listener", async () => {
    const handle = childProcessSpawner.spawn({
      projectName: "quick",
      command: NODE,
      args: ["-e", "process.exit(0)"],
    });
    let statusCalls = 0;
    const off = handle.onStatus(() => (statusCalls += 1));
    off(); // detach immediately
    await waitForStatus(handle, isTerminalPtyStatus);
    expect(statusCalls).toBe(0);
  });
});
