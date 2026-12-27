/**
 * The guard test: a plugin-contributed console tool OR an MCP prompt requesting an elevated
 * capability CANNOT bypass the active permission mode or a PreToolUse hook — every new primitive
 * (plan, sub-agents, hooks, MCP prompts, profiles) routes through the ONE gate (T023, FR-018/-029,
 * NFR-004).
 */

import { describe, expect, it } from "vitest";
import { ToolHost } from "../../src/console/tool-host.js";
import { resolvePreToolUse } from "../../src/console/hooks/decision.js";
import { mcpPromptToSlashCommand } from "../../src/console/commands/mcp-prompts.js";
import { assertScopedTool } from "../../src/console/agents/dispatch.js";
import type { ConsoleTool, ToolContext, RepoEdit } from "../../src/console/contracts.js";
import type { ConsoleHook, SubAgentDef } from "../../src/console/contracts-v2.js";

const ctx: ToolContext = { sessionId: "s1", mode: "read-only", repoRoot: "/r" };

function elevatedTool(): ConsoleTool {
  return {
    name: "deploy-everything",
    source: "plugin",
    kind: "deploy",
    capabilities: ["deploy"],
    inputSchema: {},
    async invoke() {
      return {};
    },
  };
}

describe("one permission model — no primitive can bypass the gate (NFR-004)", () => {
  it("a plugin-contributed elevated tool is DENIED under a blocking mode", async () => {
    const host = new ToolHost();
    const guarded = host.guard(elevatedTool(), ctx); // read-only mode blocks a deploy tool.
    const result = await guarded({});
    expect(result.ok).toBe(false);
  });

  it("a PreToolUse hook can DENY a write a permissive mode would otherwise allow", async () => {
    const host = new ToolHost();
    const deny: ConsoleHook = { event: "PreToolUse", run: () => ({ decision: "deny" }) };
    host.addHook(deny);
    const guarded = host.guard(elevatedTool(), { ...ctx, mode: "bypass" });
    const result = await guarded({});
    expect(result.ok).toBe(false); // the hook denied even under bypass.
  });

  it("an MCP prompt command is permission-classified as a write (it cannot self-elevate)", () => {
    const cmd = mcpPromptToSlashCommand({
      server: "ever",
      prompt: "drop_database",
      slash: "/mcp__ever__drop_database",
      source: "connected-mcp-server",
    });
    expect(cmd.permission).toBe("write"); // gated by the one model; never "deploy" self-grant.
  });

  it("a sub-agent cannot invoke a tool outside its scoped set (FR-018)", () => {
    const def: SubAgentDef = { name: "a", description: "d", tools: ["why"], context: "separate" };
    expect(() => assertScopedTool(def, "deploy")).toThrow();
  });

  it("the gate still rejects a code-shaped write through the PreToolUse path (Principle 1)", () => {
    const codeEdit: RepoEdit = { path: "src/Page.tsx", target: "content", diff: "+ code" };
    const outcome = resolvePreToolUse({
      hooks: [],
      ctx: { event: "PreToolUse", tool: "edit", input: {} },
      mode: "bypass",
      edit: codeEdit,
      allowRules: [],
    });
    expect(outcome.proceed).toBe(false);
    expect(outcome.decision).toBe("deny");
  });
});
