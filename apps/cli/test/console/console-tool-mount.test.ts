/**
 * Console tool-mount (re-audit gap #1): bare-`0` launch now MOUNTS the kernel-resolved console tools
 * into the `ToolHost` — before this the host was built EMPTY and nothing called `tools.mount()`, so
 * the agent always received `tools: {}`.
 *
 * These assert REAL behavior, creds-free (a tmp data repo, no model, no terminal):
 *   - `launchConsole({ tools })` actually mounts each tool so `host.has(name)` is true and the gated
 *     toolset the agent receives for a turn is NON-EMPTY (it was always `{}` before);
 *   - a mounted tool is INVOCABLE through the host guard (its `invoke` runs and produces a real
 *     result / a real on-disk edit) — i.e. the agent has a real, callable, GATED toolset;
 *   - the built-in surface (`resolveConsoleSurface`) carries a real read tool + a real guidance-edit
 *     tool that actually touch the data repo;
 *   - a write tool still clears the ONE permission model (a blocking mode stops it before execution).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { resolveConsoleSurface, GUIDANCE_PATH } from "../../src/console/console-surface.js";
import { gatedToolSet } from "../../src/console/turn-loop.js";
import { makeFakeAgent, makeTmpDir, rmTmpDir } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout } from "./ink-tty.js";
import type { ToolContext } from "../../src/console/contracts.js";
import type { RenderOptions } from "ink";

/**
 * A fake-TTY render option pair so these mounts NEVER touch the real
 * `process.stdin`. On a non-TTY runner (CI) Ink would otherwise throw
 * "Raw mode is not supported on the current process.stdin" — see the
 * `isRawModeSupported` guard in `console/app.ts`.
 */
function fakeRender(): RenderOptions {
  return {
    stdin: makeFakeStdin() as unknown as NodeJS.ReadStream,
    stdout: makeFakeStdout() as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true, // full-frame writes under CI's isInCi (see launch-interactive).
  };
}

let repo: string;
const handles: ConsoleHandle[] = [];

beforeEach(async () => {
  repo = await makeTmpDir("ever-console-mount-");
  // A real data repo with one content file the read tool can list/read.
  await fs.mkdir(path.join(repo, "content"), { recursive: true });
  await fs.writeFile(path.join(repo, "content", "home.md"), "# Home\nwarm copy\n", "utf8");
});

afterEach(async () => {
  while (handles.length > 0) {
    try {
      handles.pop()!.unmount();
    } catch {
      /* already unmounted */
    }
  }
  await rmTmpDir(repo);
});

function mount(repoRoot: string): ConsoleHandle {
  const surface = resolveConsoleSurface({ repoRoot });
  const handle = launchConsole({
    repoRoot,
    agent: makeFakeAgent("ok"),
    tools: surface.tools,
    hooks: surface.hooks,
    mcpPrompts: surface.mcpPrompts,
    render: fakeRender(),
  });
  handles.push(handle);
  return handle;
}

describe("console tool-mount — launch mounts the resolved toolset (gap #1)", () => {
  it("mounts the built-in tools so the host is NON-EMPTY (was always {} before)", () => {
    const handle = mount(repo);
    // The host actually has the mounted tools — nothing in the old launch ever called mount().
    expect(handle.tools.has("read-content")).toBe(true);
    expect(handle.tools.has("edit-guidance")).toBe(true);
    expect(handle.tools.toolset().length).toBeGreaterThan(0);
  });

  it("the gated toolset handed to the agent is non-empty and carries the mounted tool names", () => {
    const handle = mount(repo);
    const ctx: ToolContext = { sessionId: handle.session.id, mode: "accept-edits", repoRoot: repo };
    const set = gatedToolSet(handle.tools, ctx);
    // Before the fix this projection ran over an EMPTY host → `{}`. Now it is the real gated toolset.
    expect(Object.keys(set)).toContain("read-content");
    expect(Object.keys(set)).toContain("edit-guidance");
  });

  it("a mounted READ tool is invocable through the host guard and returns a real result", async () => {
    const handle = mount(repo);
    const ctx: ToolContext = { sessionId: handle.session.id, mode: "read-only", repoRoot: repo };
    const tool = handle.tools.get("read-content")!;
    const out = await handle.tools.guard(tool, ctx)({});
    expect(out.ok).toBe(true);
    // The tool actually read the data repo: it listed the content file we wrote.
    const result = out.ok ? (out.result as { files: string[] }) : { files: [] };
    expect(result.files).toContain("content/home.md");
  });

  it("a mounted EDIT tool is invocable through the gate and writes a REAL on-disk edit", async () => {
    const handle = mount(repo);
    // accept-edits clears a non-code guidance edit, so the tool's invoke actually runs.
    const ctx: ToolContext = { sessionId: handle.session.id, mode: "accept-edits", repoRoot: repo };
    const tool = handle.tools.get("edit-guidance")!;
    const out = await handle.tools.guard(tool, ctx)({ text: "prefer a warmer tone" });
    expect(out.ok).toBe(true);
    // The host surfaced the produced (non-code) edit AND the file was actually written.
    expect(out.ok && out.edit?.path).toBe(GUIDANCE_PATH);
    const written = await fs.readFile(path.join(repo, ".ever", "instructions.md"), "utf8");
    expect(written).toContain("prefer a warmer tone");
  });

  it("the mounted EDIT tool still clears the ONE permission model (read-only mode stops the write)", async () => {
    const handle = mount(repo);
    const ctx: ToolContext = { sessionId: handle.session.id, mode: "read-only", repoRoot: repo };
    const tool = handle.tools.get("edit-guidance")!;
    // read-only is a blocking mode for a write tool → the gate stops it BEFORE execution.
    const out = await handle.tools.guard(tool, ctx)({ text: "should not land" });
    expect(out.ok).toBe(false);
    // The write never happened: no guidance file was created.
    await expect(fs.readFile(path.join(repo, ".ever", "instructions.md"), "utf8")).rejects.toThrow();
  });

  it("a contributed plugin/MCP tool is mounted alongside the built-ins (the three sources join)", () => {
    const surface = resolveConsoleSurface({
      repoRoot: repo,
      contributedTools: [
        { name: "plugin-x", source: "plugin", kind: "read", capabilities: [], inputSchema: {}, invoke: async () => ({ ok: true }) },
      ],
    });
    const handle = launchConsole({ repoRoot: repo, agent: makeFakeAgent("ok"), tools: surface.tools, render: fakeRender() });
    handles.push(handle);
    expect(handle.tools.has("plugin-x")).toBe(true);
    expect(handle.tools.has("read-content")).toBe(true);
  });
});
