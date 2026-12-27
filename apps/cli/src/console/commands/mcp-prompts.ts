/**
 * console/commands/mcp-prompts — discover connected MCP servers' prompts as slash commands (T042,
 * FR-022).
 *
 * Connected MCP servers advertise prompts; each is surfaced as a `/mcp__<server>__<prompt>` slash
 * command (e.g. `/mcp__ever__expose_graphql`) ALONGSIDE built-in / Skill / plugin command types
 * (§39.1). Every MCP prompt is gated by the ONE permission model — it cannot bypass the active mode
 * or hooks (NFR-004, §70.4). Bidirectional with `@ever-zero/mcp` (§64).
 *
 * Discovery accepts an injected MCP client surface so the console carries no MCP-vendor edge; the
 * runtime supplies a `@modelcontextprotocol/sdk` client behind this seam.
 */

import type { McpPromptCommand } from "../contracts-v2.js";
import type { SlashCommand, ConsoleContext, Turn, InspectionResult } from "../contracts.js";
import type { SlashRegistry } from "../slash-registry.js";

/** A connected MCP server surface (the subset discovery needs). */
export interface ConnectedMcpServer {
  readonly name: string;
  /** List the server's advertised prompt names (the MCP `prompts/list` call). */
  listPrompts(): Promise<readonly string[]>;
}

/** Build the `/mcp__<server>__<prompt>` slash literal for a discovered prompt. */
export function mcpSlash(server: string, prompt: string): `/mcp__${string}__${string}` {
  return `/mcp__${server}__${prompt}`;
}

/**
 * The inverse of {@link mcpSlash}: parse a `/mcp__<server>__<prompt>` (or the registry NAME form
 * `mcp__<server>__<prompt>`, with or without the leading slash) back into its `{ server, prompt }`
 * parts, or `undefined` when the input is not an MCP-prompt slash. The split is on the FIRST `__`
 * after the `mcp__` prefix so a prompt name may itself contain `__`.
 */
export function parseMcpSlash(input: string): { server: string; prompt: string } | undefined {
  const body = input.startsWith("/") ? input.slice(1) : input;
  if (!body.startsWith("mcp__")) return undefined;
  const rest = body.slice("mcp__".length);
  const sep = rest.indexOf("__");
  if (sep <= 0 || sep >= rest.length - 2) return undefined;
  return { server: rest.slice(0, sep), prompt: rest.slice(sep + 2) };
}

/** Discover every connected server's prompts as `McpPromptCommand`s (deterministic, sorted). */
export async function discoverMcpPrompts(
  servers: readonly ConnectedMcpServer[],
): Promise<readonly McpPromptCommand[]> {
  const out: McpPromptCommand[] = [];
  for (const server of servers) {
    const prompts = await server.listPrompts();
    for (const prompt of [...prompts].sort()) {
      out.push({
        server: server.name,
        prompt,
        slash: mcpSlash(server.name, prompt),
        source: "connected-mcp-server",
      });
    }
  }
  return out;
}

/**
 * Wrap a discovered MCP prompt as a permission-gated `SlashCommand`. The command is registered in the
 * existing slash registry; when invoked it starts a Turn (the gate + PreToolUse hook still apply —
 * an MCP prompt widens what the console can do, never what it may bypass, NFR-004).
 */
export function mcpPromptToSlashCommand(cmd: McpPromptCommand): SlashCommand {
  const name = `mcp__${cmd.server}__${cmd.prompt}`;
  return {
    name,
    register: "operate",
    source: "plugin", // dynamically contributed (the closest of builtin|plugin|user).
    permission: "write", // an MCP prompt may edit data; the one gate decides if it lands.
    summary: `/${name} (MCP prompt: ${cmd.server} → ${cmd.prompt})`,
    async run(args: string, ctx: ConsoleContext): Promise<Turn | InspectionResult> {
      // Drive a REAL agent turn when the live console wired its dispatch seam — the MCP prompt runs
      // through the SAME resolved provider + gate a built-in slash does (NFR-004), instead of an
      // orphaned empty-edit Turn. A bare context (no dispatch) degrades to a side-effect-free Turn.
      const input = { kind: "slash" as const, name, args };
      if (ctx.dispatch) {
        return ctx.dispatch.runTurn(input);
      }
      const now = new Date().toISOString();
      const turn: Turn = {
        id: `${name}-${Date.now()}`,
        sessionId: ctx.sessionId,
        prompt: input,
        edits: [],
        status: "applied",
        startedAt: now,
        endedAt: now,
      };
      return turn;
    },
  };
}

/** Register every discovered MCP prompt onto the existing slash registry (alongside built-ins). */
export function registerMcpPrompts(
  registry: SlashRegistry,
  commands: readonly McpPromptCommand[],
): void {
  for (const cmd of commands) registry.register(mcpPromptToSlashCommand(cmd));
}
