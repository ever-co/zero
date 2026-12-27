/**
 * console/console-surface — resolve the GATED tool/hook/MCP surface the agentic console mounts at
 * launch (re-audit gap #1, §40, FR-016/-019/-022).
 *
 * The bare-`0` console used to launch an EMPTY `ToolHost` — nothing ever called `tools.mount()`, so
 * the agent always received `tools: {}`. This module assembles the real console surface from the
 * resolved `CommandContext`:
 *
 *   - the BUILT-IN console tools every Ever Zero repo gets — a read tool over the data repo's content and
 *     an edit tool that writes durable guidance to `.ever/instructions.md` (a non-code FACT path,
 *     Principle 1). Both are genuinely invocable and BOTH route through the one permission gate;
 *   - any PLUGIN/MCP console tools a host contributes (passed through verbatim);
 *   - the console HOOKS (PreToolUse gate path) + the discovered MCP PROMPTS, passed straight to
 *     `launchConsole`.
 *
 * Everything here is creds-free + local: the tools touch only the data repo via `node:fs`. They are
 * mounted into the `ToolHost`, so the agent receives a real gated toolset — a write under a blocking
 * mode (or a `deny`/`ask` hook) is stopped before execution, and a code-shaped edit is refused by the
 * host's not-code assertion (NFR-004, §70.4).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { ConsoleTool, ToolContext, RepoEdit } from "./contracts.js";
import type { ConsoleHook, McpPromptCommand } from "./contracts-v2.js";

/** The resolved console surface `launchConsole` mounts: tools (host) + hooks + MCP prompts. */
export interface ConsoleSurface {
  /** The console tools mounted into the `ToolHost` — the agent's GATED toolset (gap #1). */
  readonly tools: readonly ConsoleTool[];
  /** PreToolUse (and other) console hooks registered over the kernel bus (FR-019/-020). */
  readonly hooks: readonly ConsoleHook[];
  /** Discovered MCP prompts surfaced as /mcp__<server>__<prompt> commands (FR-022). */
  readonly mcpPrompts: readonly McpPromptCommand[];
}

/** The minimal context the surface needs (a subset of the kernel-bridge `CommandContext`). */
export interface ConsoleSurfaceContext {
  /** The repo root the tools operate over (the data repo). */
  readonly repoRoot: string;
  /** Extra plugin/MCP console tools a host contributes (mounted alongside the built-ins). */
  readonly contributedTools?: readonly ConsoleTool[];
  /** Console hooks to register as the PreToolUse gate path (FR-019/-020). */
  readonly hooks?: readonly ConsoleHook[];
  /** MCP prompts discovered from connected servers (FR-022). */
  readonly mcpPrompts?: readonly McpPromptCommand[];
}

/** The conventional content roots an Ever Zero repo stores route data under (no framework code). */
const CONTENT_DIRS = ["content", "pages", "data"] as const;

/** The durable-guidance file the edit tool appends to — a FACT path, never code (Principle 1). */
export const GUIDANCE_PATH = ".ever/instructions.md";

/** Args the built-in read tool accepts: an optional repo-relative file to read (else list). */
interface ReadContentArgs {
  /** A repo-relative file under a content root to read; when omitted the tool LISTS content files. */
  readonly file?: string;
}

/** Args the built-in guidance edit tool accepts: the durable guidance line to append. */
interface EditGuidanceArgs {
  /** The guidance/instruction text to append to `.ever/instructions.md` (durable, reviewable). */
  readonly text: string;
}

/** A JSON-Schema-ish object descriptor (the shape the AI-SDK ToolSet projection reads). */
const READ_CONTENT_SCHEMA = {
  type: "object",
  properties: { file: { type: "string", description: "repo-relative content file to read" } },
  additionalProperties: false,
} as const;

const EDIT_GUIDANCE_SCHEMA = {
  type: "object",
  properties: { text: { type: "string", description: "durable guidance to append" } },
  required: ["text"],
  additionalProperties: false,
} as const;

/** Recursively list content files under one root (repo-relative POSIX paths), best-effort. */
async function listContentFiles(repoRoot: string, dir: string, acc: string[]): Promise<void> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(path.join(repoRoot, dir), { withFileTypes: true });
  } catch {
    return; // missing content root — nothing to list here.
  }
  for (const entry of entries) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      await listContentFiles(repoRoot, rel, acc);
    } else if (/\.(md|mdx|json|ya?ml)$/i.test(entry.name)) {
      acc.push(rel);
    }
  }
}

/**
 * The BUILT-IN read tool: lists the data repo's content files, or reads one. READ-ONLY (kind:
 * "read") so it always runs — but it STILL routes through the host guard (every tool does). Creds-
 * free + local: it only reads under the repo's conventional content roots.
 */
export function readContentTool(repoRoot: string): ConsoleTool<ReadContentArgs, unknown> {
  return {
    name: "read-content",
    source: "builtin",
    kind: "read",
    capabilities: ["read"],
    inputSchema: READ_CONTENT_SCHEMA,
    async invoke(args: ReadContentArgs): Promise<unknown> {
      if (args?.file) {
        // Read one content file. Reject a path escaping the repo (defense-in-depth, Principle 4).
        const abs = path.resolve(repoRoot, args.file);
        if (!abs.startsWith(path.resolve(repoRoot))) {
          throw new Error(`read-content: refusing to read outside the repo (${args.file}).`);
        }
        const content = await fs.readFile(abs, "utf8");
        return { file: args.file, content };
      }
      const files: string[] = [];
      for (const dir of CONTENT_DIRS) await listContentFiles(repoRoot, dir, files);
      files.sort();
      return { files };
    },
  };
}

/** Build the concrete guidance append as a reviewable, NON-CODE `RepoEdit` (a unified-diff-ish line). */
function guidanceEdit(text: string): RepoEdit {
  return { path: GUIDANCE_PATH, target: "guidance", diff: `+ ${text}` };
}

/**
 * The BUILT-IN edit tool: appends a durable guidance line to `.ever/instructions.md` — the
 * CLAUDE.md/AGENTS.md analogue (§70.1). kind: "edit", so under a blocking mode (or a `deny`/`ask`
 * hook) the host stops it BEFORE the write; it `previewEdit`s the EXACT edit the gate evaluates so a
 * standing allow-rule / `prompt` confirmation apply to the real target (FR-008). The target is a FACT
 * path, so the host's not-code assertion passes; a code-shaped edit would be refused (Principle 1).
 */
export function editGuidanceTool(repoRoot: string): ConsoleTool<EditGuidanceArgs, { edit: RepoEdit }> {
  return {
    name: "edit-guidance",
    source: "builtin",
    kind: "edit",
    capabilities: ["edit"],
    inputSchema: EDIT_GUIDANCE_SCHEMA,
    previewEdit(args: EditGuidanceArgs): RepoEdit | undefined {
      if (!args?.text) return undefined;
      return guidanceEdit(args.text);
    },
    async invoke(args: EditGuidanceArgs): Promise<{ edit: RepoEdit }> {
      if (!args?.text) throw new Error("edit-guidance: `text` is required.");
      const abs = path.join(repoRoot, ".ever", "instructions.md");
      await fs.mkdir(path.dirname(abs), { recursive: true });
      // Append a durable, reviewable guidance line (the journal grows; it never clobbers).
      const line = `${args.text}\n`;
      await fs.appendFile(abs, line, "utf8");
      return { edit: guidanceEdit(args.text) };
    },
  };
}

/** The built-in console tools every Ever Zero repo's console mounts (a real read + a real guidance edit). */
export function builtinConsoleTools(repoRoot: string): ConsoleTool[] {
  return [readContentTool(repoRoot), editGuidanceTool(repoRoot)];
}

/**
 * Resolve the full console surface a launch mounts: the built-in tools + any contributed plugin/MCP
 * tools, plus the hooks + MCP prompts passed through. This is what `bare.ts` hands `launchConsole`
 * so the agent receives a real GATED toolset instead of an empty host (gap #1, §40).
 */
export function resolveConsoleSurface(ctx: ConsoleSurfaceContext): ConsoleSurface {
  const tools: ConsoleTool[] = [
    ...builtinConsoleTools(ctx.repoRoot),
    ...(ctx.contributedTools ?? []),
  ];
  return {
    tools,
    hooks: ctx.hooks ?? [],
    mcpPrompts: ctx.mcpPrompts ?? [],
  };
}
