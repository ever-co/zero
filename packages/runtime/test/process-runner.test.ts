/**
 * The creds-free local `process` durable runner — REAL child processes, in-process pipes, zero
 * credentials (055 T015; FR-002/FR-006; NFR-001/NFR-007).
 * @ever-zero/runtime · packages/runtime/test/process-runner.test.ts
 *
 * Covers: start/status/attach/end IN-PROCESS with ZERO credentials for each kind
 * (console/rebake/task); a command-carrying job spawns a REAL local child process (this very Node
 * binary) whose stdout rides the channel and whose stdin hears `send` — a full
 * start→attach→bytes→end trip with no env, no socket, no relay; `attach` returns an in-process
 * pipe (`publishUrl` undefined); `status` is content-free bookkeeping surviving request
 * boundaries; process exit is the ONLY non-explicit ending (completed on 0, crashed otherwise).
 */

import { describe, it, expect } from "vitest";
import { createProcessDurableProvider } from "../src/durable/process-runner.js";
import type { DurableMessage } from "@ever-zero/core";

/** Wait until `predicate` flips (or fail loudly) — real child processes are asynchronous. */
async function until(predicate: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

const decoder = new TextDecoder();

describe("the process runner — zero credentials, all kinds (FR-006)", () => {
  it("advertises console/rebake/task and the `process` token", () => {
    const runner = createProcessDurableProvider();
    expect(runner.runner).toBe("process");
    expect([...runner.kinds]).toEqual(["console", "rebake", "task"]);
  });

  it("hosts command-less jobs of every kind purely in memory (start/status/attach/end)", async () => {
    const runner = createProcessDurableProvider();
    for (const kind of ["console", "rebake", "task"]) {
      const handle = await runner.start({ kind, ref: "mem" });
      expect(handle.runner).toBe("process");
      expect((await runner.status(handle.id)).state).toBe("running");
      const channel = await runner.attach(handle.id);
      expect(channel.publishUrl).toBeUndefined(); // in-process pipe — no hosted publish leg (I2/I3)
      await runner.end(handle.id, "completed");
      expect((await runner.status(handle.id)).state).toBe("ended");
    }
  });
});

describe("a REAL tiny job end-to-end — spawn, attach, bytes both ways, end (T015)", () => {
  it("streams a real child process's stdout down the channel and stdin up it", async () => {
    const runner = createProcessDurableProvider();
    // A real echo loop on THIS Node binary: prints ready, then echoes each stdin line uppercased.
    const script =
      "process.stdout.write('ready\\n');" +
      "process.stdin.on('data',(d)=>{const s=d.toString().trim();" +
      "if(s==='quit'){process.exit(0);}process.stdout.write(s.toUpperCase()+'\\n');});";
    const handle = await runner.start({
      kind: "console",
      ref: "echo",
      payload: { command: process.execPath, args: ["-e", script] },
    });
    expect(handle.runner).toBe("process");
    expect(handle.state).toBe("running");

    const channel = await runner.attach(handle.id);
    expect(channel.publishUrl).toBeUndefined(); // zero sockets — the pipe is in-process (NFR-001)
    let seen = "";
    channel.onMessage((m: DurableMessage) => {
      if (m.kind === "bytes") seen += decoder.decode(m.data);
    });
    await until(() => seen.includes("ready"), "the child to print ready");

    channel.send({ kind: "bytes", data: new TextEncoder().encode("hello\n") });
    await until(() => seen.includes("HELLO"), "the echo round-trip");

    // The child exiting CLEANLY is a real terminal state — the ONLY non-explicit ending (NFR-007).
    const reasons: string[] = [];
    channel.onClose((r) => reasons.push(r));
    channel.send({ kind: "bytes", data: new TextEncoder().encode("quit\n") });
    await until(() => reasons.length > 0, "the close event");
    expect(reasons).toEqual(["completed"]);
    const ended = await runner.status(handle.id);
    expect(ended.state).toBe("ended");
    expect(ended.endedReason).toBe("completed");
  });

  it("a long-lived job survives request boundaries and ends ONLY on explicit end (NFR-007)", async () => {
    const runner = createProcessDurableProvider();
    const handle = await runner.start({
      kind: "task",
      ref: "long",
      payload: { command: process.execPath, args: ["-e", "setInterval(()=>{},1000);"] },
    });
    await new Promise((r) => setTimeout(r, 100)); // the starting "request" is long gone
    expect((await runner.status(handle.id)).state).toBe("running"); // NOT a timeout casualty
    await runner.end(handle.id, "closed"); // explicit end kills the child + closes the pipe
    const ended = await runner.status(handle.id);
    expect(ended.state).toBe("ended");
    expect(ended.endedReason).toBe("closed");
  });

  it("a crashing child reports `crashed` — honest bookkeeping, never a silent success", async () => {
    const runner = createProcessDurableProvider();
    const handle = await runner.start({
      kind: "task",
      ref: "boom",
      payload: { command: process.execPath, args: ["-e", "process.exit(3);"] },
    });
    let state = await runner.status(handle.id);
    await until(
      () => {
        void runner.status(handle.id).then((h) => (state = h));
        return state.state === "ended";
      },
      "the crash to surface",
    );
    expect(state.endedReason).toBe("crashed");
  });

  it("status is content-free bookkeeping — no stream bytes, no payload echo (I5)", async () => {
    const runner = createProcessDurableProvider();
    const handle = await runner.start({
      kind: "rebake",
      ref: "clean",
      payload: { command: process.execPath, args: ["-e", "console.log('secret-ish output')"] },
    });
    const status = await runner.status(handle.id);
    expect(Object.keys(status).sort()).toEqual(["id", "ready", "runner", "state"]);
    expect(JSON.stringify(status)).not.toContain("secret-ish");
    await runner.end(handle.id, "closed");
  });

  it("kind honesty: a narrowed runner reports an unsupported kind (FR-002)", async () => {
    const runner = createProcessDurableProvider({ kinds: ["console"] });
    await expect(runner.start({ kind: "rebake", ref: "p" })).rejects.toMatchObject({
      reason: "unsupported-kind",
    });
  });
});
