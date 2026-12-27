/**
 * `/undo` REALLY reverts the most recent session data edit by writing the inverse THROUGH the one
 * permission gate — it is itself a reviewable, permission-mediated repo edit, never a bypass
 * (§006/FR-011/NFR-004, CR-7).
 *
 * Before CR-7, `/undo` was treated like `/diff`: `runInspect` LISTED the pending edits ("N edit(s)
 * would be reverted") and applied no revert. These tests prove the real single-step revert over a REAL
 * temp repo, creds-free, no model:
 *   - an agent's gated guidance write (approved through the prompt-mode confirm path) actually appends
 *     a line to `.ever/instructions.md` AND is recorded with its PRE-IMAGE bytes;
 *   - `/undo` restores the pre-image — the appended line is GONE on disk — a true content revert;
 *   - the revert went THROUGH the gate: under `read-only` mode `/undo` is REFUSED (the inverse write
 *     cannot land), proving it is not a bypass (NFR-004);
 *   - `/undo` with nothing recorded reports "no pending edits to revert" (never a crash / silent lie);
 *   - a write the edit CREATED (no pre-image) is undone by DELETING the file.
 *
 * Single-step by design (multi-step stack depth is deferred); the mechanical single-step
 * revert is the conservative, decision-free half of FR-011.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { cannedOutput, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout, flush, type FakeStdin } from "./ink-tty.js";
import type { AgentProvider, Delta, GenOpts, Prompt } from "@ever-zero/core";
import { partial, final } from "@ever-zero/core";
import type { ConsoleTool, RepoEdit } from "../../src/console/contracts.js";
import type { RenderOptions } from "ink";

const GUIDANCE_REL = path.posix.join(".ever", "instructions.md");
const APPENDED_LINE = "Always use a warm, concise tone.";

/**
 * A REAL guidance-edit tool whose `invoke` actually appends a line to `.ever/instructions.md` on disk
 * (FACTS/guidance, never code) and returns the matching `RepoEdit`. So a later `/undo` has real bytes
 * to revert — not a synthetic edit. Records its invocations so a test can assert it ran exactly once.
 */
function appendGuidanceTool(repoRoot: string, invokes: unknown[]): ConsoleTool {
  const intended: RepoEdit = { path: GUIDANCE_REL, target: "guidance", diff: `+ ${APPENDED_LINE}` };
  return {
    name: "edit-guidance",
    source: "plugin",
    kind: "edit",
    capabilities: ["edit"],
    inputSchema: {},
    previewEdit: () => intended,
    invoke: async (args: unknown) => {
      invokes.push(args);
      const abs = path.join(repoRoot, GUIDANCE_REL);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      const prior = await fs.readFile(abs, "utf8").catch(() => "");
      await fs.writeFile(abs, prior + APPENDED_LINE + "\n", "utf8");
      return { edit: intended };
    },
  };
}

/**
 * A fake agent that drives the bounded tool loop the REAL adapter owns: it reaches into the GATED
 * `GenOpts.tools` and AWAITS the named tool's `execute` (the seam `provider-ai-sdk`'s ToolLoopAgent
 * calls), then yields its single `final`. Driving the gated `execute` is what fires the gate `ask` →
 * the confirm bridge → the approved write being recorded (with its pre-image) for `/undo`.
 */
function makeToolCallingAgent(toolName: string, record: { error: unknown }): AgentProvider {
  return {
    generate: async () => cannedOutput(),
    async *stream(_p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      yield partial({ step: 1 });
      const tool = o?.tools?.[toolName];
      if (tool?.execute) {
        try {
          await tool.execute({ tweak: 1 });
        } catch (err) {
          record.error = err;
        }
      }
      yield final(cannedOutput("done"));
    },
  };
}

const handles: ConsoleHandle[] = [];
function mount(repoRoot: string, agent: AgentProvider): { handle: ConsoleHandle; stdin: FakeStdin } {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const render: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  };
  const handle = launchConsole({ repoRoot, agent, render });
  handles.push(handle);
  return { handle, stdin };
}

/** Poll until `pred()` holds (bounded) — for async console state (a confirm surfacing/resolving). */
async function waitFor(pred: () => boolean, tries = 120): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred()) return;
    await flush(1);
  }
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

/**
 * Drive a live turn whose agent calls the gated guidance tool under prompt mode, approve the write
 * (the `y`/`resolveConfirm(true)` arm), and wait for the turn to complete — so `.ever/instructions.md`
 * gained the appended line AND the edit (with its pre-image) is recorded for `/undo`. Returns the
 * resolved turn's result text (unused by most callers).
 */
async function approveGuidanceWrite(handle: ConsoleHandle, invokes: unknown[]): Promise<void> {
  handle.setMode("prompt"); // confirm each write (the path that records the approved edit + pre-image)
  await flush();
  const turn = handle.submit({ kind: "prompt", text: "teach a tone preference" });
  await waitFor(() => handle.pendingConfirm() !== null);
  handle.resolveConfirm(true); // approve → grant the allow-rule, re-run the cleared call, the tool writes
  await waitFor(() => handle.pendingConfirm() === null);
  await turn;
  expect(invokes).toHaveLength(1); // the tool actually ran once (a real write landed).
}

describe("/undo — real single-step revert through the gate (CR-7)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-undo-");
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("reverts the most recent approved guidance write — the appended line is GONE on disk", async () => {
    const invokes: unknown[] = [];
    const record = { error: null as unknown };
    const { handle } = mount(dir, makeToolCallingAgent("edit-guidance", record));
    handle.tools.mount(appendGuidanceTool(dir, invokes));

    // Seed an existing guidance line so we can prove the PRE-IMAGE (not just emptiness) is restored.
    const abs = path.join(dir, GUIDANCE_REL);
    await fs.writeFile(abs, "Existing guidance.\n", "utf8");

    await approveGuidanceWrite(handle, invokes);

    // The write landed: the file now carries BOTH the seed line and the appended line.
    const afterWrite = await fs.readFile(abs, "utf8");
    expect(afterWrite).toContain("Existing guidance.");
    expect(afterWrite).toContain(APPENDED_LINE);
    expect(record.error).toBeNull();

    // `/undo` REALLY reverts it (writes the inverse through the gate): the appended line is gone, the
    // pre-image (the seed) is restored verbatim.
    const result = await handle.submitLine("/undo");
    expect(result.text).toMatch(/reverted .*instructions\.md/i);
    const afterUndo = await fs.readFile(abs, "utf8");
    expect(afterUndo).toBe("Existing guidance.\n");
    expect(afterUndo).not.toContain(APPENDED_LINE);

    // Single-step: a second `/undo` now has nothing left to revert (the log was popped).
    const again = await handle.submitLine("/undo");
    expect(again.text).toMatch(/no pending edits to revert/i);
  });

  it("REFUSES the revert under read-only mode — the inverse write cannot land (NFR-004, not a bypass)", async () => {
    const invokes: unknown[] = [];
    const record = { error: null as unknown };
    const { handle } = mount(dir, makeToolCallingAgent("edit-guidance", record));
    handle.tools.mount(appendGuidanceTool(dir, invokes));

    await approveGuidanceWrite(handle, invokes);
    const abs = path.join(dir, GUIDANCE_REL);
    const afterWrite = await fs.readFile(abs, "utf8");
    expect(afterWrite).toContain(APPENDED_LINE);

    // Switch to read-only and attempt `/undo`: the inverse write is a gated repo edit, so read-only
    // REFUSES it — the revert never bypasses the one permission model.
    handle.setMode("read-only");
    await flush();
    const result = await handle.submitLine("/undo");
    expect(result.text).toMatch(/refused/i);
    expect(result.text).toMatch(/read-only/i);

    // The file is UNTOUCHED by the refused undo (the line is still there — no bypass).
    const afterRefused = await fs.readFile(abs, "utf8");
    expect(afterRefused).toContain(APPENDED_LINE);

    // And once an editing mode is restored, the SAME `/undo` now lands (the edit was still pending).
    // This write CREATED the file (no pre-image), so a successful undo DELETES it — the appended line
    // is gone either way.
    handle.setMode("accept-edits");
    await flush();
    const ok = await handle.submitLine("/undo");
    expect(ok.text).toMatch(/reverted/i);
    const afterUndo = await fs.readFile(abs, "utf8").catch(() => "");
    expect(afterUndo).not.toContain(APPENDED_LINE);
  });

  it("undo of a write that CREATED the file deletes it (no pre-image to restore)", async () => {
    const invokes: unknown[] = [];
    const record = { error: null as unknown };
    const { handle } = mount(dir, makeToolCallingAgent("edit-guidance", record));
    handle.tools.mount(appendGuidanceTool(dir, invokes));

    const abs = path.join(dir, GUIDANCE_REL);
    // No instructions.md exists yet — the approved write CREATES it.
    await expect(fs.access(abs)).rejects.toBeTruthy();

    await approveGuidanceWrite(handle, invokes);
    expect(await fs.readFile(abs, "utf8")).toContain(APPENDED_LINE);

    // `/undo` deletes the file the edit created (the pre-image was null).
    const result = await handle.submitLine("/undo");
    expect(result.text).toMatch(/reverted/i);
    await expect(fs.access(abs)).rejects.toBeTruthy();
  });

  it("`/undo` with no recorded edit reports nothing-to-revert (never a crash)", async () => {
    const { handle } = mount(dir, makeToolCallingAgent("edit-guidance", { error: null }));
    await flush();
    const result = await handle.submitLine("/undo");
    expect(result.text).toMatch(/no pending edits to revert/i);
  });
});
