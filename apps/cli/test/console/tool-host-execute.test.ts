/**
 * ToolHost now EXECUTES the guarded tool through the gate + hooks (residual 034: console primitives
 * EXECUTE). A guarded call runs `tool.invoke` ONLY after the gate + PreToolUse hooks clear; a
 * deny/ask/defer stops the call BEFORE invoke (NFR-004); a produced RepoEdit is asserted not-code
 * before it is surfaced (Principle 1); the gated toolset routes the agent's loop through the host.
 */

import { describe, expect, it, vi } from "vitest";
import { ToolHost } from "../../src/console/tool-host.js";
import { gatedToolSet } from "../../src/console/turn-loop.js";
import type { ConsoleTool, ToolContext, RepoEdit } from "../../src/console/contracts.js";
import type { ConsoleHook } from "../../src/console/contracts-v2.js";

const ctx: ToolContext = { sessionId: "s1", mode: "accept-edits", repoRoot: "/r" };

/** A write tool that records its invocations and returns the given result. */
function writeTool(result: unknown, onInvoke?: (args: unknown) => void): ConsoleTool {
  return {
    name: "edit-content",
    source: "plugin",
    kind: "edit",
    capabilities: ["edit"],
    inputSchema: {},
    invoke: vi.fn(async (args: unknown) => {
      onInvoke?.(args);
      return result;
    }),
  };
}

/** A read tool that records its invocations. */
function readTool(result: unknown): ConsoleTool {
  return {
    name: "why",
    source: "builtin",
    kind: "read",
    capabilities: [],
    inputSchema: {},
    invoke: vi.fn(async () => result),
  };
}

describe("ToolHost EXECUTES guarded tools through the gate (034 console primitives EXECUTE)", () => {
  it("RUNS tool.invoke after the gate clears, returning its result", async () => {
    const tool = writeTool({ ok: 1 });
    const host = new ToolHost();
    const out = await host.guard(tool, ctx)({ a: 1 });
    expect(out.ok).toBe(true);
    expect(tool.invoke).toHaveBeenCalledTimes(1);
    expect(out.ok && out.result).toEqual({ ok: 1 });
  });

  it("NEVER invokes the tool on a deny (read-only mode blocks a write before execution)", async () => {
    const tool = writeTool({ ok: 1 });
    const host = new ToolHost();
    const out = await host.guard(tool, { ...ctx, mode: "read-only" })({});
    expect(out.ok).toBe(false);
    expect(out.ok === false && out.reason).toBe("denied");
    expect(tool.invoke).not.toHaveBeenCalled(); // stopped BEFORE execution (NFR-004).
  });

  it("NEVER invokes the tool when a PreToolUse hook denies (even under bypass)", async () => {
    const tool = writeTool({ ok: 1 });
    const host = new ToolHost();
    const deny: ConsoleHook = { event: "PreToolUse", run: () => ({ decision: "deny" }) };
    host.addHook(deny);
    const out = await host.guard(tool, { ...ctx, mode: "bypass" })({});
    expect(out.ok).toBe(false);
    expect(tool.invoke).not.toHaveBeenCalled();
  });

  it("executes with the PreToolUse-hook-MODIFIED input (the hook rewrites before invoke)", async () => {
    let seen: unknown;
    const tool = writeTool({ ok: 1 }, (args) => {
      seen = args;
    });
    const host = new ToolHost();
    const rewrite: ConsoleHook = {
      event: "PreToolUse",
      run: () => ({ modifiedInput: { rewritten: true } }),
    };
    host.addHook(rewrite);
    await host.guard(tool, ctx)({ original: true });
    expect(seen).toEqual({ rewritten: true }); // invoked with the hook's modified input (FR-020).
  });

  it("asserts a produced RepoEdit is NOT code before surfacing it (Principle 1)", async () => {
    const codeEdit: RepoEdit = { path: "src/Page.tsx", target: "content", diff: "+ code" };
    const tool = writeTool({ edit: codeEdit });
    const host = new ToolHost();
    // The tool cleared the mode/hook gate, but a code-shaped edit is rejected at execution.
    await expect(host.guard(tool, ctx)({})).rejects.toThrow(/code-shaped/i);
  });

  it("surfaces a valid DATA RepoEdit the tool produced", async () => {
    const dataEdit: RepoEdit = { path: "content/home.md", target: "content", diff: "+ hi" };
    const tool = writeTool({ edit: dataEdit });
    const host = new ToolHost();
    const out = await host.guard(tool, ctx)({});
    expect(out.ok && out.edit).toEqual(dataEdit);
  });

  it("read tools execute regardless of a blocking mode (no write to gate)", async () => {
    const tool = readTool({ why: "because" });
    const host = new ToolHost();
    const out = await host.guard(tool, { ...ctx, mode: "read-only" })({});
    expect(out.ok).toBe(true);
    expect(tool.invoke).toHaveBeenCalledTimes(1);
  });
});

describe("gatedToolSet — hands the agent a GATED toolset (FR-016, §16b.3)", () => {
  it("projects each mounted ConsoleTool into a ToolDef whose execute routes through the gate", async () => {
    const tool = writeTool({ edit: { path: "content/x.md", target: "content", diff: "+ x" } });
    const host = new ToolHost();
    host.mount(tool);
    const set = gatedToolSet(host, ctx);
    expect(Object.keys(set)).toEqual(["edit-content"]);
    const result = await set["edit-content"]!.execute!({});
    expect(result).toEqual({ path: "content/x.md", target: "content", diff: "+ x" });
    expect(tool.invoke).toHaveBeenCalledTimes(1);
  });

  it("a gated tool's execute THROWS (feeds an error to the loop) when the gate denies", async () => {
    const tool = writeTool({ ok: 1 });
    const host = new ToolHost();
    host.mount(tool);
    // read-only mode denies the write; the loop sees a thrown error, never a silent bypass.
    const set = gatedToolSet(host, { ...ctx, mode: "read-only" });
    await expect(set["edit-content"]!.execute!({})).rejects.toThrow(/permission gate/i);
    expect(tool.invoke).not.toHaveBeenCalled();
  });
});
