/**
 * ASK→CONFIRM BRIDGE (re-audit gap #4 / C1): a live turn's gated tool that the gate `ask`s on (prompt
 * mode) now SURFACES the Confirm UI and resolves the gate from the user's y/n — the inline
 * approve-a-gated-write UX inside a REAL agent turn, not just programmatically.
 *
 * Before this, `turn-loop`'s gated `execute` threw on an `ask` and `requestConfirm`/`<Confirm/>` had no
 * caller in the live turn path. These tests assert the REAL bridge two ways:
 *
 *   (1) DETERMINISTIC unit: `gatedToolSet(host, ctx, confirmGate)` — under prompt mode a write `ask`s,
 *       the confirm gate is invoked with the previewed edit, an APPROVAL grants a standing allow-rule
 *       so the re-run CLEARS and the tool's `invoke` actually runs; a DENIAL re-throws the typed gate
 *       error and never runs the tool.
 *
 *   (2) END-TO-END through the REAL Ink mount (`launchConsole` + fake TTY): a live turn whose agent
 *       CALLS a gated edit tool under prompt mode surfaces the `<Confirm/>` line in the rendered frame;
 *       a `y` keystroke clears the gate and the tool runs (a real allow-rule lands on the host).
 */

import { afterEach, describe, expect, it } from "vitest";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { gatedToolSet } from "../../src/console/turn-loop.js";
import { ToolHost } from "../../src/console/tool-host.js";
import { cannedOutput } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout, flush, type FakeStdin, type FakeStdout } from "./ink-tty.js";
import type { AgentProvider, Delta, GenOpts, Prompt } from "@ever-zero/core";
import { partial, final } from "@ever-zero/core";
import type { ConsoleTool, ToolContext, RepoEdit } from "../../src/console/contracts.js";
import type { RenderOptions } from "ink";

const promptCtx: ToolContext = { sessionId: "s1", mode: "prompt", repoRoot: "/repo" };

/** A real content-edit tool that previews + produces the SAME data edit and records its invocations. */
function editContentTool(invokes: unknown[]): ConsoleTool {
  const intended: RepoEdit = { path: "content/home.md", target: "content", diff: "+ warmer" };
  return {
    name: "edit-content",
    source: "plugin",
    kind: "edit",
    capabilities: ["edit"],
    inputSchema: {},
    previewEdit: () => intended,
    invoke: async (args: unknown) => {
      invokes.push(args);
      return { edit: intended };
    },
  };
}

describe("ask→confirm bridge — deterministic gatedToolSet wiring (gap #4 / C1)", () => {
  it("APPROVE: an `ask` surfaces the confirm gate, an approval re-runs the cleared call and the tool runs", async () => {
    const invokes: unknown[] = [];
    const host = new ToolHost();
    const tool = editContentTool(invokes);
    host.mount(tool);

    const seen: Array<{ tool: string; edit: RepoEdit }> = [];
    // The confirm gate mirrors what the live path does on approval: grant a standing allow-rule for
    // the awaited edit (so the re-run clears), then resolve `true`.
    const confirmGate = async (req: { tool: string; edit: RepoEdit }): Promise<boolean> => {
      seen.push(req);
      host.setAllowRules([
        ...host.getAllowRules(),
        { repoRoot: "/repo", pattern: req.edit.path, grantedAt: new Date().toISOString() },
      ]);
      return true;
    };

    const set = gatedToolSet(host, promptCtx, confirmGate);
    const result = await set["edit-content"]!.execute!({ tweak: 1 });

    // REAL behavior: the gate `ask`ed once, the confirm saw the PREVIEWED edit, and the cleared re-run
    // ran the tool and surfaced its data edit.
    expect(seen).toHaveLength(1);
    expect(seen[0]!.tool).toBe("edit-content");
    expect(seen[0]!.edit).toEqual({ path: "content/home.md", target: "content", diff: "+ warmer" });
    expect(invokes).toHaveLength(1);
    expect(result).toEqual({ path: "content/home.md", target: "content", diff: "+ warmer" });
  });

  it("DENY: a denial re-throws the typed gate error and NEVER runs the tool", async () => {
    const invokes: unknown[] = [];
    const host = new ToolHost();
    host.mount(editContentTool(invokes));
    const confirmGate = async (): Promise<boolean> => false;

    const set = gatedToolSet(host, promptCtx, confirmGate);
    await expect(set["edit-content"]!.execute!({})).rejects.toThrow(/was ask by the permission gate/i);
    expect(invokes).toHaveLength(0);
  });

  it("NO gate wired: an `ask` keeps the historical throw (back-compat)", async () => {
    const invokes: unknown[] = [];
    const host = new ToolHost();
    host.mount(editContentTool(invokes));
    const set = gatedToolSet(host, promptCtx); // no confirmGate
    await expect(set["edit-content"]!.execute!({})).rejects.toThrow(/permission gate/i);
    expect(invokes).toHaveLength(0);
  });

  it("the confirm gate is NOT invoked when the gate already CLEARS (a standing allow-rule short-circuits)", async () => {
    const invokes: unknown[] = [];
    const host = new ToolHost();
    host.mount(editContentTool(invokes));
    host.setAllowRules([{ repoRoot: "/repo", pattern: "content/home.md", grantedAt: "t" }]);
    let asked = 0;
    const set = gatedToolSet(host, promptCtx, async () => {
      asked++;
      return true;
    });
    await set["edit-content"]!.execute!({});
    expect(asked).toBe(0); // the allow-rule cleared the gate; no confirmation needed.
    expect(invokes).toHaveLength(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// End-to-end through the REAL Ink mount.
// ───────────────────────────────────────────────────────────────────────────────────────────────

// eslint-disable-next-line no-control-regex
const ANSI = /\[[0-9;]*[A-Za-z]|\][^]*/g;
function plain(frame: string): string {
  return frame.replace(ANSI, "");
}
function allText(stdout: FakeStdout): string {
  return stdout.frames.map(plain).join("\n");
}
/** Flush render ticks until the cumulative frame text contains `substr` (bounded poll, never fixed flush). */
async function waitForText(stdout: FakeStdout, substr: string, tries = 120): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (allText(stdout).includes(substr)) return;
    await flush(1);
  }
}
/** Poll until `pred()` holds (bounded) — for async console state (e.g. a confirm surfacing/resolving). */
async function waitFor(pred: () => boolean, tries = 120): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred()) return;
    await flush(1);
  }
}

/**
 * Wait until `<Confirm/>` can hear a key. `pendingConfirm()` and its rendered "Approve write?" frame
 * land in the same commit (Ink's legacy root), but `useInput` attaches stdin's `readable` listener
 * only in a later effect. The fake stdin queues a key written in that gap and Ink never drains it,
 * so the turn waits forever. That can happen on a loaded machine.
 */
async function waitForKeyListener(stdin: FakeStdin): Promise<void> {
  await waitFor(() => stdin.listenerCount("readable") > 0);
}

/**
 * A fake agent whose `stream` drives the bounded tool loop the REAL adapter owns: it reaches into the
 * GATED `GenOpts.tools` and AWAITS the named tool's `execute` (exactly the seam `provider-ai-sdk`'s
 * ToolLoopAgent calls), then yields its single `final`. Driving the gated `execute` is what triggers
 * the gate `ask` → the ask→confirm bridge, inside a REAL turn.
 */
function makeToolCallingAgent(
  toolName: string,
  args: unknown,
  record: { calls: unknown[]; error: unknown },
): AgentProvider {
  return {
    generate: async () => cannedOutput(),
    async *stream(_p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      yield partial({ step: 1 });
      const tool = o?.tools?.[toolName];
      if (tool?.execute) {
        try {
          record.calls.push(await tool.execute(args));
        } catch (err) {
          record.error = err;
        }
      }
      yield final(cannedOutput("done"));
    },
  };
}

const handles: ConsoleHandle[] = [];
function mount(agent: AgentProvider): { handle: ConsoleHandle; stdin: FakeStdin; stdout: FakeStdout } {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const renderOpts: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    // Full-frame writes on every render. Under CI (`isInCi`) Ink otherwise emits
    // only <Static> output and drops the dynamic frame, so the fake stdout stays
    // empty and the frame-text assertions see '' (ink-testing-library does this).
    debug: true,
  };
  const handle = launchConsole({ repoRoot: "/repo", agent, render: renderOpts });
  handles.push(handle);
  return { handle, stdin, stdout };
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

describe("ask→confirm bridge — live turn surfaces <Confirm/> and a `y` clears the gate (gap #4 / C1)", () => {
  it("a live turn whose tool needs approval: Confirm surfaces, `y` clears the gate + the tool runs", async () => {
    const invokes: unknown[] = [];
    const tool = editContentTool(invokes);
    const record: { calls: unknown[]; error: unknown } = { calls: [], error: null };
    const agent = makeToolCallingAgent("edit-content", { tweak: 1 }, record);

    const { handle, stdin, stdout } = mount(agent);
    handle.tools.mount(tool); // the gated edit tool the agent will call
    handle.setMode("prompt"); // the mode that confirms each write
    await flush();
    expect(handle.tools.getAllowRules()).toHaveLength(0);

    // Drive a live turn (programmatic submit — the SAME path the keystroke loop wraps). It does not
    // resolve until the agent's stream completes, which BLOCKS on the confirm gate, so we don't await.
    const turn = handle.submit({ kind: "prompt", text: "freshen the homepage" });

    // The gated tool `ask`ed under prompt mode → the bridge surfaced the Confirm UI for the REAL edit.
    await waitFor(() => handle.pendingConfirm() !== null);
    expect(handle.pendingConfirm()).not.toBeNull();
    await waitForText(stdout, "Approve write?");
    expect(allText(stdout)).toContain("content/home.md (content)");

    // The tool has NOT run yet — it is parked on the awaited confirmation.
    expect(invokes).toHaveLength(0);

    // The user presses `y` → the real <Confirm/> useInput resolves it; the bridge grants a standing
    // allow-rule and the turn loop RE-RUNS the now-cleared call.
    await waitForKeyListener(stdin);
    stdin.write("y");
    await waitFor(() => handle.pendingConfirm() === null);

    const result = await turn;
    expect(result.finalReached).toBe(true);

    // REAL effects: the tool actually ran once, a standing allow-rule was granted for the edit, and the
    // agent surfaced no gate error (the write was approved, not blocked).
    expect(invokes).toHaveLength(1);
    expect(record.error).toBeNull();
    expect(record.calls).toEqual([{ path: "content/home.md", target: "content", diff: "+ warmer" }]);
    const rules = handle.tools.getAllowRules();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.pattern).toBe("content/home.md");
  });

  it("a `n` keystroke DENIES the live turn's gated write — the tool never runs and the loop sees the gate error", async () => {
    const invokes: unknown[] = [];
    const tool = editContentTool(invokes);
    const record: { calls: unknown[]; error: unknown } = { calls: [], error: null };
    const agent = makeToolCallingAgent("edit-content", {}, record);

    const { handle, stdin } = mount(agent);
    handle.tools.mount(tool);
    handle.setMode("prompt");
    await flush();

    const turn = handle.submit({ kind: "prompt", text: "freshen the homepage" });
    await waitFor(() => handle.pendingConfirm() !== null);
    await waitForKeyListener(stdin);

    stdin.write("n"); // deny
    await waitFor(() => handle.pendingConfirm() === null);
    await turn;

    // The denial fed the typed gate error back to the loop; the tool never ran; no allow-rule granted.
    expect(invokes).toHaveLength(0);
    expect(handle.tools.getAllowRules()).toHaveLength(0);
    expect((record.error as Error | null)?.message ?? "").toMatch(/permission gate/i);
  });
});
