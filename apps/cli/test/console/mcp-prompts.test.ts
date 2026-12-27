/**
 * Connected MCP servers' prompts are discovered and surfaced as /mcp__<server>__<prompt> slash
 * commands alongside built-in commands; each is gated by the one permission model (T019, FR-022,
 * NFR-004).
 */

import { describe, expect, it } from "vitest";
import {
  discoverMcpPrompts,
  mcpSlash,
  mcpPromptToSlashCommand,
  registerMcpPrompts,
} from "../../src/console/commands/mcp-prompts.js";
import { createSlashRegistry } from "../../src/console/slash-registry.js";
import { makeFakeMcpServer } from "../fakes.js";

describe("MCP-prompt discovery → /mcp__<server>__<prompt> (FR-022)", () => {
  it("discovers connected servers' prompts as McpPromptCommands", async () => {
    const server = makeFakeMcpServer("ever", ["expose_graphql"]);
    const cmds = await discoverMcpPrompts([server]);
    expect(cmds).toHaveLength(1);
    expect(cmds[0]!.slash).toBe("/mcp__ever__expose_graphql");
    expect(cmds[0]!.source).toBe("connected-mcp-server");
  });

  it("mcpSlash builds the canonical slash literal", () => {
    expect(mcpSlash("ever", "expose_graphql")).toBe("/mcp__ever__expose_graphql");
  });

  it("registers MCP prompts into the existing slash registry, alongside built-ins", async () => {
    const server = makeFakeMcpServer("ever", ["expose_graphql"]);
    const cmds = await discoverMcpPrompts([server]);
    const reg = createSlashRegistry();
    registerMcpPrompts(reg, cmds);
    const resolved = reg.resolve("mcp__ever__expose_graphql");
    expect(resolved).toBeDefined();
    expect(resolved!.register).toBe("operate");
    // It is permission-gated (a write classification) — it cannot bypass the active mode (NFR-004).
    expect(resolved!.permission).toBe("write");
    // Built-ins remain registered.
    expect(reg.resolve("plan")).toBeDefined();
  });

  it("an MCP prompt command starts a Turn (subject to the one gate, never a free-text fall-through)", async () => {
    const cmd = mcpPromptToSlashCommand({
      server: "ever",
      prompt: "expose_graphql",
      slash: "/mcp__ever__expose_graphql",
      source: "connected-mcp-server",
    });
    const turn = await cmd.run("", { sessionId: "s1", mode: "prompt", repoRoot: "/r" });
    expect("status" in turn).toBe(true);
  });
});
