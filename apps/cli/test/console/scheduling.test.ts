/**
 * The console OWNS a deterministic parallel-reads / serial-edits scheduler at the gate boundary
 * (§006/FR-007, AC-7, CR-6). `turn-loop.ts` claims "read-only tools parallelize; edits/builds
 * serialize" — this proves it with a REAL policy, not just a comment.
 *
 * Where scheduling lives is resolved the way the P2 plan recommends: the console schedules the
 * batch of calls it forwards (reads concurrently, writes serially in declared order) AND keeps
 * delegating the mid-stream `call → exec → feed` stream loop to the 007 adapter — the two are not
 * mutually exclusive. So `scheduleToolCalls` is a pure function the console owns; `scheduleGatedToolCalls`
 * runs a batch through the REAL `ToolHost` gate with that policy (every call still clears the one model).
 *
 * The tests assert the two load-bearing properties, with NO model:
 *   - READS OVERLAP: two read tools that block on a shared barrier BOTH enter their `invoke` before
 *     either resolves — true parallelism (a serial scheduler would deadlock on the barrier);
 *   - EDITS SERIALIZE IN ORDER: edit/build/deploy tools run strictly one-at-a-time, in declared order
 *     (an ordered call log + a "no two writes overlap" assertion);
 *   - results come back in INPUT order regardless of when each ran (so a caller can correlate);
 *   - the gated variant still REFUSES a write a blocking mode denies (the scheduler never bypasses).
 */

import { describe, expect, it } from "vitest";
import {
  scheduleToolCalls,
  scheduleGatedToolCalls,
  type ScheduledCall,
} from "../../src/console/turn-loop.js";
import { ToolHost } from "../../src/console/tool-host.js";
import type { ConsoleTool, ToolContext, RepoEdit } from "../../src/console/contracts.js";

/** A manual latch resolved once `count` waiters have arrived — proves concurrency without timers. */
function makeBarrier(count: number): { arrive: () => Promise<void> } {
  let arrived = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  return {
    arrive: async () => {
      arrived++;
      if (arrived >= count) release(); // the last arrival frees everyone — only possible if all entered.
      await gate;
    },
  };
}

interface Span {
  readonly name: string;
  readonly phase: "enter" | "exit";
}

/** A read tool that records enter/exit around a shared barrier (so two reads must overlap to proceed). */
function barrierReadTool(name: string, barrier: { arrive: () => Promise<void> }, log: Span[]): ConsoleTool {
  return {
    name,
    source: "plugin",
    kind: "read",
    capabilities: [],
    inputSchema: {},
    invoke: async () => {
      log.push({ name, phase: "enter" });
      await barrier.arrive(); // blocks until ALL reads have entered — a serial run would hang here.
      log.push({ name, phase: "exit" });
      return { read: name };
    },
  };
}

/** An edit tool that records enter/exit + yields a microtask, so any overlap would interleave the log. */
function recordingEditTool(name: string, log: Span[]): ConsoleTool {
  const intended: RepoEdit = { path: `content/${name}.md`, target: "content", diff: `+ ${name}` };
  return {
    name,
    source: "plugin",
    kind: "edit",
    capabilities: ["edit"],
    inputSchema: {},
    previewEdit: () => intended,
    invoke: async () => {
      log.push({ name, phase: "enter" });
      await Promise.resolve(); // a tick where an interleaved write WOULD slip in if not serialized.
      await Promise.resolve();
      log.push({ name, phase: "exit" });
      return { edit: intended };
    },
  };
}

const acceptCtx: ToolContext = { sessionId: "s1", mode: "accept-edits", repoRoot: "/repo" };

describe("scheduleToolCalls — parallel reads / serial edits (CR-6, FR-007)", () => {
  it("runs reads CONCURRENTLY: both enter before either exits (true parallelism)", async () => {
    const log: Span[] = [];
    const barrier = makeBarrier(2); // releases only once BOTH reads have entered.
    const calls: ScheduledCall[] = [
      { tool: barrierReadTool("read-a", barrier, log), input: {} },
      { tool: barrierReadTool("read-b", barrier, log), input: {} },
    ];

    // If the scheduler ran reads serially, read-a would await the barrier forever (read-b never enters)
    // → this would TIME OUT. It resolving at all proves the reads overlapped.
    const results = await scheduleToolCalls(calls, async (c) => c.tool.invoke(c.input, acceptCtx));

    // Both reads ENTERED before either EXITED — the defining property of parallelism.
    const firstExit = log.findIndex((s) => s.phase === "exit");
    const enteredBeforeFirstExit = log.slice(0, firstExit).filter((s) => s.phase === "enter").length;
    expect(enteredBeforeFirstExit).toBe(2);
    // Results are in INPUT order regardless of completion order.
    expect(results).toEqual([{ read: "read-a" }, { read: "read-b" }]);
  });

  it("runs edits STRICTLY SEQUENTIALLY in declared order (no two writes overlap)", async () => {
    const log: Span[] = [];
    const calls: ScheduledCall[] = [
      { tool: recordingEditTool("edit-1", log), input: {} },
      { tool: recordingEditTool("edit-2", log), input: {} },
      { tool: recordingEditTool("edit-3", log), input: {} },
    ];

    await scheduleToolCalls(calls, async (c) => c.tool.invoke(c.input, acceptCtx));

    // The log is perfectly nested per edit, in declared order: enter-1,exit-1,enter-2,exit-2,enter-3,exit-3.
    expect(log.map((s) => `${s.phase}:${s.name}`)).toEqual([
      "enter:edit-1",
      "exit:edit-1",
      "enter:edit-2",
      "exit:edit-2",
      "enter:edit-3",
      "exit:edit-3",
    ]);
  });

  it("MIXED batch: reads overlap while edits stay serial; results keep input order", async () => {
    const log: Span[] = [];
    const barrier = makeBarrier(2);
    const calls: ScheduledCall[] = [
      { tool: barrierReadTool("read-a", barrier, log), input: {} },
      { tool: recordingEditTool("edit-1", log), input: {} },
      { tool: barrierReadTool("read-b", barrier, log), input: {} },
      { tool: recordingEditTool("edit-2", log), input: {} },
    ];

    const results = await scheduleToolCalls(calls, async (c) => c.tool.invoke(c.input, acceptCtx));

    // The two reads still overlapped (the barrier of 2 released ⇒ both entered) — proven by completion.
    expect(results[0]).toEqual({ read: "read-a" });
    expect(results[2]).toEqual({ read: "read-b" });
    // The two edits ran in declared order and never interleaved with each other.
    const editSpans = log.filter((s) => s.name.startsWith("edit"));
    expect(editSpans.map((s) => `${s.phase}:${s.name}`)).toEqual([
      "enter:edit-1",
      "exit:edit-1",
      "enter:edit-2",
      "exit:edit-2",
    ]);
  });

  it("a failed serial write HALTS the chain — a later write does not run", async () => {
    const log: Span[] = [];
    const boom: ConsoleTool = {
      name: "edit-boom",
      source: "plugin",
      kind: "edit",
      capabilities: ["edit"],
      inputSchema: {},
      invoke: async () => {
        throw new Error("write failed");
      },
    };
    const calls: ScheduledCall[] = [
      { tool: boom, input: {} },
      { tool: recordingEditTool("edit-after", log), input: {} },
    ];
    await expect(scheduleToolCalls(calls, async (c) => c.tool.invoke(c.input, acceptCtx))).rejects.toThrow(
      /write failed/,
    );
    // The write AFTER the failure never entered (serial halt-on-failure).
    expect(log).toHaveLength(0);
  });
});

describe("scheduleGatedToolCalls — the policy through the REAL gate (CR-6 + NFR-004)", () => {
  it("schedules a batch through host.guard: reads parallelize, edits serialize, all gated", async () => {
    const log: Span[] = [];
    const barrier = makeBarrier(2);
    const host = new ToolHost();
    const readA = barrierReadTool("read-a", barrier, log);
    const readB = barrierReadTool("read-b", barrier, log);
    const edit1 = recordingEditTool("edit-1", log);
    const edit2 = recordingEditTool("edit-2", log);
    for (const t of [readA, readB, edit1, edit2]) host.mount(t);

    const calls: ScheduledCall[] = [
      { tool: readA, input: {} },
      { tool: edit1, input: {} },
      { tool: readB, input: {} },
      { tool: edit2, input: {} },
    ];

    // Through the REAL gate (accept-edits ⇒ writes allowed). The reads still overlap (barrier releases),
    // the edits still run serially in order — the gate did not change the scheduling policy.
    const results = await scheduleGatedToolCalls(host, acceptCtx, calls);
    expect(results[0]).toEqual({ read: "read-a" });
    expect(results[2]).toEqual({ read: "read-b" });
    const editSpans = log.filter((s) => s.name.startsWith("edit")).map((s) => `${s.phase}:${s.name}`);
    expect(editSpans).toEqual(["enter:edit-1", "exit:edit-1", "enter:edit-2", "exit:edit-2"]);
  });

  it("the scheduler NEVER bypasses the gate: a write a blocking mode denies still rejects", async () => {
    const log: Span[] = [];
    const host = new ToolHost();
    const edit = recordingEditTool("edit-1", log);
    host.mount(edit);
    const readOnly: ToolContext = { sessionId: "s1", mode: "read-only", repoRoot: "/repo" };

    // read-only DENIES the edit at the gate — the gated execute throws, the scheduler propagates it,
    // and the tool's `invoke` never ran (no bypass through the batch path, NFR-004).
    await expect(
      scheduleGatedToolCalls(host, readOnly, [{ tool: edit, input: {} }]),
    ).rejects.toThrow(/permission gate/i);
    expect(log).toHaveLength(0);
  });
});
