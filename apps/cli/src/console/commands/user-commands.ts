/**
 * console/commands/user-commands — discover user-defined `.ever/commands/<name>.md` raw-prompt
 * custom commands and register them as `source: "user"` slash commands (FR-018, §39.1).
 *
 * RESOLVED: Ever Zero SHIPS the `.ever/commands/` raw-prompt path ALONGSIDE
 * Skill-provided commands and the built-in v2 set — additively, not as a replacement. A
 * `.ever/commands/<name>.md` file is a reusable named prompt: optional YAML front-matter
 * (`---` … `---`, carrying `register`/`permission`/`summary`/`description`) followed by the BODY,
 * which is the raw prompt the command submits when invoked. Both a Skill-contributed command and a
 * user `.ever/commands/` command resolve through the SAME `SlashRegistry.resolve(name)` as built-ins.
 *
 * PRECEDENCE (deterministic, documented): built-in > Skill > user. A user `.ever/commands/` file may
 * NEVER shadow a protected built-in (`registerStrict` raises `BuiltinOverrideError`, §39.1); among the
 * dynamic sources a Skill-contributed command wins over a user file of the same name (the Skill is the
 * curated unit both upstreams are converging on). Distinct names always coexist.
 *
 * Mirrors `mcp-prompts.ts`: a discover step returns deterministic, sorted command descriptors; a
 * register step wraps each as a permission-gated `SlashCommand` and adds it to the existing registry.
 * Every user command is gated by the ONE permission model — invoking it starts a Turn through the
 * same resolved provider + gate a built-in slash takes (NFR-004); it widens what the console can DO,
 * never what it may BYPASS.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type {
  SlashCommand,
  SlashRegister,
  SlashPermission,
  ConsoleContext,
  Turn,
  InspectionResult,
  UserInput,
} from "../contracts.js";
import { SlashRegistry, BuiltinOverrideError } from "../slash-registry.js";

/** The conventional directory user commands live under, relative to the repo root. */
export const USER_COMMANDS_DIR = path.join(".ever", "commands");

/** The four registers a user command may declare; defaults to `direct` (a reusable named prompt). */
const REGISTERS: readonly SlashRegister[] = ["teach", "direct", "inspect", "operate"];
const PERMISSIONS: readonly SlashPermission[] = ["read", "write", "build", "deploy"];

/**
 * A discovered user command — a named raw prompt sourced from `.ever/commands/<name>.md`. The `body`
 * is the raw prompt submitted when the command runs; front-matter (optional) refines its register /
 * permission / summary. `source: "user"` mirrors `McpPromptCommand.source` so the registry treats it
 * alongside built-in / Skill / plugin contributions (§39.1).
 */
export interface UserCommand {
  /** the command NAME (the file stem, without `.md` and without the leading slash). */
  readonly name: string;
  /** the raw prompt BODY (front-matter stripped) submitted when the command is invoked. */
  readonly body: string;
  /** the register the command groups under (front-matter `register:`, default `direct`). */
  readonly register: SlashRegister;
  /** the permission gate the command clears (front-matter `permission:`, default `write`). */
  readonly permission: SlashPermission;
  /** a one-line summary for `/help` (front-matter `summary:`/`description:`, else a default). */
  readonly summary: string;
  /** the absolute path the command was loaded from (provenance for diagnostics). */
  readonly file: string;
  readonly source: "user-commands-dir";
}

/**
 * Split optional leading YAML-ish front-matter (`---` … `---`) from the raw prompt body. The parse is
 * intentionally minimal + dependency-free (`key: value` lines only) — front-matter is OPTIONAL and the
 * BODY is what matters (the raw prompt). A file with no front-matter is treated as all-body.
 */
export function parseFrontMatter(raw: string): {
  meta: Readonly<Record<string, string>>;
  body: string;
} {
  // Normalize CRLF so the fence regex + body are stable cross-platform (Windows is the primary dev OS).
  const text = raw.replace(/\r\n/g, "\n");
  const fence = /^---\n([\s\S]*?)\n---\n?/;
  const match = fence.exec(text);
  if (!match) return { meta: {}, body: text.trim() };
  const meta: Record<string, string> = {};
  for (const line of match[1]!.split("\n")) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    // Strip a single pair of surrounding quotes if present (a convenience, not a YAML parser).
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key.length > 0) meta[key] = value;
  }
  return { meta, body: text.slice(match[0].length).trim() };
}

/** Narrow a front-matter string to a valid register, or fall back to `direct`. */
function registerOf(value: string | undefined): SlashRegister {
  return (REGISTERS as readonly string[]).includes(value ?? "") ? (value as SlashRegister) : "direct";
}

/** Narrow a front-matter string to a valid permission, or fall back to `write`. */
function permissionOf(value: string | undefined): SlashPermission {
  return (PERMISSIONS as readonly string[]).includes(value ?? "")
    ? (value as SlashPermission)
    : "write";
}

/**
 * Build a `UserCommand` descriptor from a file name + its raw contents (pure; no I/O). Exposed so a
 * caller (or a test) can construct a descriptor without touching the filesystem.
 */
export function userCommandFromFile(file: string, raw: string): UserCommand {
  const name = path.basename(file).replace(/\.md$/i, "");
  const { meta, body } = parseFrontMatter(raw);
  const summary =
    meta["summary"] ??
    meta["description"] ??
    `/${name} (user command from ${path.join(".ever", "commands", path.basename(file))})`;
  return {
    name,
    body,
    register: registerOf(meta["register"]),
    permission: permissionOf(meta["permission"]),
    summary,
    file,
    source: "user-commands-dir",
  };
}

/**
 * Discover every `.ever/commands/<name>.md` raw-prompt user command under a repo root (deterministic,
 * sorted by name). A missing directory yields `[]` (no user commands is the common case). Only `*.md`
 * files are loaded; the file STEM is the command name (`freshen.md` → `/freshen`). Reuses the
 * front-matter split so the body is the raw prompt.
 */
export async function discoverUserCommands(repoRoot: string): Promise<readonly UserCommand[]> {
  const dir = path.join(repoRoot, USER_COMMANDS_DIR);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return []; // no `.ever/commands/` directory → no user commands (not an error).
  }
  const files = entries.filter((f) => /\.md$/i.test(f)).sort();
  const out: UserCommand[] = [];
  for (const f of files) {
    const file = path.join(dir, f);
    try {
      const raw = await fs.readFile(file, "utf8");
      out.push(userCommandFromFile(file, raw));
    } catch {
      // An unreadable file is skipped (a visible gap, never a crash) — keep discovering the rest.
    }
  }
  return out;
}

/**
 * Wrap a discovered user command as a permission-gated `SlashCommand`. When invoked it submits the
 * stored raw `body` as the prompt through the SAME dispatch seam a built-in slash uses (the resolved
 * provider + the one gate, NFR-004) — the user command is a reusable named prompt, so its body becomes
 * the turn's prompt text, with any `args` the caller passed appended. A bare context (no wired
 * dispatch) degrades to a side-effect-free Turn (honest, never a placeholder lie).
 */
export function userCommandToSlashCommand(cmd: UserCommand): SlashCommand {
  return {
    name: cmd.name,
    register: cmd.register,
    source: "user",
    permission: cmd.permission,
    summary: cmd.summary,
    async run(args: string, ctx: ConsoleContext): Promise<Turn | InspectionResult> {
      // The reusable named prompt: the file BODY is the prompt; trailing `args` refine it (appended).
      const text = args.trim().length > 0 ? `${cmd.body}\n\n${args.trim()}` : cmd.body;
      const input: UserInput = { kind: "prompt", text };
      if (ctx.dispatch) {
        return ctx.dispatch.runTurn(input);
      }
      const now = new Date().toISOString();
      const turn: Turn = {
        id: `${cmd.name}-${Date.now()}`,
        sessionId: ctx.sessionId,
        prompt: { kind: "slash", name: cmd.name, args },
        edits: [],
        status: "applied",
        startedAt: now,
        endedAt: now,
      };
      return turn;
    },
  };
}

/**
 * Register a set of discovered user commands onto the existing slash registry (alongside built-ins,
 * Skill commands, plugin + MCP commands). Precedence is built-in > Skill > user: user `.ever/commands/`
 * files are the LOWEST-precedence source, so they are loaded LAST and a file is registered only when
 * its name is NOT already claimed by a higher-precedence source (a built-in, a Skill, a plugin, or an
 * MCP command). A user file can never shadow a built-in (`registerStrict` raises `BuiltinOverrideError`,
 * swallowed here so one bad file never breaks discovery — the protected built-in keeps winning), and
 * it is skipped UNDER any already-present command of the same name (Skill/plugin wins) unless
 * `overwrite` is set. Distinct names always register. Returns the names actually registered (for
 * diagnostics / `/help`).
 */
export function registerUserCommands(
  registry: SlashRegistry,
  commands: readonly UserCommand[],
  opts: { overwrite?: boolean } = {},
): readonly string[] {
  const registered: string[] = [];
  for (const cmd of commands) {
    // User files are the lowest-precedence source: a name already claimed by ANY higher-precedence
    // source (built-in, Skill, plugin, MCP) wins, so the user file is skipped (unless `overwrite`).
    if (!opts.overwrite && registry.has(cmd.name)) continue;
    try {
      // registerStrict enforces the built-in floor: a user file can never shadow a built-in (§39.1).
      registry.registerStrict(userCommandToSlashCommand(cmd));
      registered.push(cmd.name);
    } catch (err) {
      if (err instanceof BuiltinOverrideError) continue; // built-in wins; the user file is ignored.
      throw err;
    }
  }
  return registered;
}

/**
 * Convenience: discover `.ever/commands/*.md` under a repo root and register them onto the registry in
 * one call (the shape the live console wires). Returns the registered command names.
 */
export async function loadUserCommands(
  registry: SlashRegistry,
  repoRoot: string,
  opts: { overwrite?: boolean } = {},
): Promise<readonly string[]> {
  const commands = await discoverUserCommands(repoRoot);
  return registerUserCommands(registry, commands, opts);
}
