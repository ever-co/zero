/**
 * Additive coverage for the ToolHost gate evaluating the tool's REAL intended edit (residual 034:
 * the gate enforces against the actual write, not just a synthetic probe). A tool that PREVIEWS the
 * concrete `RepoEdit` it intends lets the one permission gate apply the active mode + standing
 * allow-rules to the REAL target/path BEFORE any side effect runs (FR-008, Principle 1), and the
 * host re-gates against the ACTUALLY produced edit after invoke. Tools that do not implement
 * `previewEdit` keep the historical synthetic-probe behavior — these tests assert both paths.
 */

import { describe, expect, it, vi } from "vitest";
import { ToolHost } from "../../src/console/tool-host.js";
import type { ConsoleTool, ToolContext, RepoEdit, AllowRule } from "../../src/console/contracts.js";

const promptCtx: ToolContext = { sessionId: "s1", mode: "prompt", repoRoot: "/r" };

/** A write tool that PREVIEWS the edit it intends, then produces (by default) that same edit. */
function previewingTool(
  intended: RepoEdit,
  produced: unknown = { edit: intended },
  onInvoke?: (args: unknown) => void,
): ConsoleTool {
  return {
    name: "edit-content",
    source: "plugin",
    kind: "edit",
    capabilities: ["edit"],
    inputSchema: {},
    previewEdit: vi.fn((): RepoEdit => intended),
    invoke: vi.fn(async (args: unknown) => {
      onInvoke?.(args);
      return produced;
    }),
  };
}

describe("ToolHost.guard gates against the tool's REAL previewed edit (residual 034)", () => {
  it("a standing allow-rule for the REAL path short-circuits prompt-mode confirm (FR-008)", async () => {
    const intended: RepoEdit = { path: "content/blog/post.md", target: "content", diff: "+ hi" };
    const tool = previewingTool(intended);
    const host = new ToolHost();
    // The user granted a glob over the REAL path the tool will write — a synthetic probe could NEVER
    // match this; the previewed edit lets the gate see the actual path.
    const rule: AllowRule = { repoRoot: "/r", pattern: "content/blog/*", grantedAt: "2026-01-01T00:00:00Z" };
    host.setAllowRules([rule]);
    const out = await host.guard(tool, promptCtx)({});
    expect(out.ok).toBe(true);
    expect(out.ok && out.edit).toEqual(intended);
    expect(tool.invoke).toHaveBeenCalledTimes(1);
  });

  it("prompt mode WITHOUT a matching allow-rule asks before executing the real write", async () => {
    const intended: RepoEdit = { path: "content/home.md", target: "content", diff: "+ hi" };
    const tool = previewingTool(intended);
    const host = new ToolHost();
    const out = await host.guard(tool, promptCtx)({});
    expect(out.ok).toBe(false);
    expect(out.ok === false && out.reason).toBe("ask");
    expect(tool.invoke).not.toHaveBeenCalled(); // gated BEFORE any side effect (NFR-004).
  });

  it("rejects a code-shaped PREVIEWED edit BEFORE invoke (Principle 1) — no side effect", async () => {
    const codePreview: RepoEdit = { path: "src/Page.tsx", target: "content", diff: "+ code" };
    const tool = previewingTool(codePreview);
    const host = new ToolHost();
    // bypass mode would otherwise allow any DATA write — the code-shaped path is denied at the gate.
    const out = await host.guard(tool, { ...promptCtx, mode: "bypass" })({});
    expect(out.ok).toBe(false);
    expect(out.ok === false && out.reason).toBe("denied");
    expect(tool.invoke).not.toHaveBeenCalled();
  });

  it("re-gates the ACTUALLY produced edit: a prompt-mode write the tool emits still asks", async () => {
    // The tool previewed a path covered by an allow-rule, but actually emits a DIFFERENT, ungranted
    // path — the post-invoke re-gate catches the real write and asks (it does not silently surface).
    const previewed: RepoEdit = { path: "content/granted.md", target: "content", diff: "+ ok" };
    const emitted: RepoEdit = { path: "content/sneaky.md", target: "content", diff: "+ sneaky" };
    const tool = previewingTool(previewed, { edit: emitted });
    const host = new ToolHost();
    host.setAllowRules([{ repoRoot: "/r", pattern: "content/granted.md", grantedAt: "2026-01-01T00:00:00Z" }]);
    const out = await host.guard(tool, promptCtx)({});
    expect(tool.invoke).toHaveBeenCalledTimes(1); // it cleared the PRE gate (previewed path granted)
    expect(out.ok).toBe(false); // but the produced path is ungranted in prompt mode → ask
    expect(out.ok === false && out.reason).toBe("ask");
  });

  it("accept-edits surfaces the produced edit (post-invoke re-gate allows) — behavior preserved", async () => {
    const intended: RepoEdit = { path: "content/home.md", target: "content", diff: "+ hi" };
    const tool = previewingTool(intended);
    const host = new ToolHost();
    const out = await host.guard(tool, { ...promptCtx, mode: "accept-edits" })({});
    expect(out.ok).toBe(true);
    expect(out.ok && out.edit).toEqual(intended);
  });

  it("a tool WITHOUT previewEdit keeps the historical synthetic-probe behavior (additive)", async () => {
    // No previewEdit → the probe (target content, synthetic path) is used; accept-edits allows it.
    const tool: ConsoleTool = {
      name: "edit-content",
      source: "plugin",
      kind: "edit",
      capabilities: ["edit"],
      inputSchema: {},
      invoke: vi.fn(async () => ({ edit: { path: "content/x.md", target: "content", diff: "+ x" } })),
    };
    const host = new ToolHost();
    const out = await host.guard(tool, { ...promptCtx, mode: "accept-edits" })({});
    expect(out.ok).toBe(true);
    expect(tool.invoke).toHaveBeenCalledTimes(1);
  });
});
