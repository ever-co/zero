/**
 * console/slash-registry — one registry across built-in / plugin-contributed / user-defined
 * commands, all permission-gated (§39.1, FR-009/-017/-018).
 *
 * Built-ins are registered at boot; plugin commands arrive via the kernel at runtime (§40); Skill
 * commands and user `.ever/commands/*.md` raw-prompt commands load from the repo (commands/user-commands.ts).
 * A user command and a Skill-contributed command BOTH resolve through {@link SlashRegistry.resolve}
 * alongside the built-ins (RESOLVED, the `.ever/commands/` path SHIPS additively).
 * Precedence is built-in > Skill > user (a user file can never shadow a built-in, §39.1). A malformed
 * `/name` is rejected with guidance — it NEVER falls through to a free-text prompt (slash-command.ts `parse`).
 */

import type {
  SlashCommand,
  SlashRegister,
  ConsoleContext,
  Turn,
  InspectionResult,
  UserInput,
  RepoEdit,
} from "./contracts.js";
import { BUILTIN_SLASH_COMMANDS } from "./contracts.js";
import type { SlashCommandSet } from "./contracts-v2.js";

export interface ParseOk {
  ok: true;
  name: string;
  args: string;
}
export interface ParseErr {
  ok: false;
  reason: string;
}

/** Raised when a strict registration would clobber a protected built-in command. */
export class BuiltinOverrideError extends Error {
  readonly code = "builtin-override" as const;
  constructor(readonly command: string) {
    super(
      `Refusing to override the built-in command "/${command}": built-ins cannot be removed or ` +
        `shadowed (§39.1). Contribute under a distinct name.`,
    );
    this.name = "BuiltinOverrideError";
  }
}

export class SlashRegistry {
  private readonly commands = new Map<string, SlashCommand>();

  /** Register a command (plugin/user contribution, FR-017/-018). Built-ins cannot be removed. */
  register(command: SlashCommand): void {
    this.commands.set(command.name, command);
  }

  /**
   * Register a command but REFUSE to clobber an existing built-in (`source: "builtin"`) — the
   * documented "built-ins cannot be removed" invariant (§39.1), enforced. Re-registering the same
   * built-in (idempotent boot) is allowed; a plugin/user command may not shadow a built-in name.
   * Use {@link register} for the permissive set-anyway behavior.
   */
  registerStrict(command: SlashCommand): void {
    const existing = this.commands.get(command.name);
    if (existing?.source === "builtin" && command.source !== "builtin") {
      throw new BuiltinOverrideError(command.name);
    }
    this.commands.set(command.name, command);
  }

  resolve(name: string): SlashCommand | undefined {
    return this.commands.get(name);
  }

  /** Whether a command of the given name is registered. */
  has(name: string): boolean {
    return this.commands.has(name);
  }

  /**
   * Remove a NON-built-in command (a plugin/user contribution). Returns whether one was removed.
   * Built-ins are protected — they can never be removed (§39.1); attempting to is a no-op `false`.
   */
  unregister(name: string): boolean {
    const existing = this.commands.get(name);
    if (existing === undefined || existing.source === "builtin") return false;
    return this.commands.delete(name);
  }

  list(): ReadonlyArray<SlashCommand> {
    return [...this.commands.values()];
  }

  /** Every command in a given register, sorted by name (for grouped `/help` rendering). */
  listByRegister(register: SlashRegister): ReadonlyArray<SlashCommand> {
    return this.list()
      .filter((c) => c.register === register)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Render a deterministic `/help` listing of every registered command, grouped by register
   * (teach → direct → inspect → operate) and sorted by name within each group. Read-only; produces
   * no edit. The built-in `/help` command surfaces this.
   */
  help(): string {
    const order: SlashRegister[] = ["teach", "direct", "inspect", "operate"];
    const sections: string[] = [];
    for (const register of order) {
      const cmds = this.listByRegister(register);
      if (cmds.length === 0) continue;
      const lines = cmds.map((c) => `  /${c.name} — ${c.summary}`);
      sections.push(`${register}:\n${lines.join("\n")}`);
    }
    return sections.join("\n\n");
  }

  /** Reject malformed slash input with guidance — never fall through to a free-text prompt. */
  parse(line: string): ParseOk | ParseErr {
    const trimmed = line.trim();
    if (!trimmed.startsWith("/")) {
      return { ok: false, reason: "not a slash command (must start with '/')" };
    }
    const body = trimmed.slice(1);
    const space = body.indexOf(" ");
    const name = space < 0 ? body : body.slice(0, space);
    const args = space < 0 ? "" : body.slice(space + 1).trim();
    if (name.length === 0) {
      return { ok: false, reason: "empty slash command — try /fact, /goal, /why, /mode" };
    }
    if (!this.commands.has(name)) {
      // Other whitespace can separate pasted arguments. Keep those out of the diagnostic.
      const [head] = name.split(/\s/, 1);
      return { ok: false, reason: `unknown command /${head} — run /help to list commands` };
    }
    return { ok: true, name, args };
  }
}

/** The outcome of dispatching a slash line through {@link runSlash}. */
export type SlashRunResult =
  | { readonly ok: true; readonly name: string; readonly result: Turn | InspectionResult }
  | { readonly ok: false; readonly reason: string };

/**
 * Parse a raw `/name args` line and DISPATCH it to its registered command's `run` handler — the
 * single path the live console uses so a parsed slash ACTUALLY executes (the registry no longer just
 * parses and drops the result, §39.1). A malformed/unknown line returns the parse-error guidance
 * (never a free-text fall-through); a resolved command runs against the supplied {@link ConsoleContext}
 * (whose optional `dispatch` carries the real agent-turn + read seam). Exposed so a test can assert a
 * typed slash drives its real `run` — not only that it parsed.
 */
export async function runSlash(
  registry: SlashRegistry,
  line: string,
  ctx: ConsoleContext,
): Promise<SlashRunResult> {
  const parsed = registry.parse(line);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const command = registry.resolve(parsed.name);
  if (command === undefined) {
    return { ok: false, reason: `unknown command /${parsed.name} — run /help to list commands` };
  }
  const result = await command.run(parsed.args, ctx);
  return { ok: true, name: parsed.name, result };
}

/** Map an inspect-register builtin name to a concrete `InspectionResult` kind (read-only). */
function inspectKind(name: string): InspectionResult["kind"] {
  switch (name) {
    case "why":
      return "why";
    case "sources":
      return "sources";
    case "usage":
    case "cost":
      return "cost";
    // undo/diff/review/eval all surface a diff-shaped inspection (read-only).
    default:
      return "diff";
  }
}

/** Map a builtin name to its register (teach/direct/inspect/operate). */
function registerOf(name: string): SlashRegister {
  for (const [reg, names] of Object.entries(BUILTIN_SLASH_COMMANDS)) {
    if ((names as readonly string[]).includes(name)) return reg as SlashRegister;
  }
  return "operate";
}

/**
 * Which gate a builtin must clear (read for inspect; write for teach/direct; build/deploy for
 * operate). v2: `/eval` is now an inspect command (read); `/preview` is build; `/memory` edits
 * guidance (write); `/plan` proposes data edits (write — though plan mode applies nothing, the
 * one gate still classifies it as a write); the remaining operate session controls are read.
 */
function permissionOf(name: string, reg: SlashRegister): SlashCommand["permission"] {
  if (reg === "inspect") return "read";
  if (name === "deploy") return "deploy";
  if (name === "preview") return "build";
  if (name === "memory" || name === "plan") return "write";
  if (reg === "operate") return "read";
  return "write";
}

/**
 * Build the built-in slash command set (§39.1). Each command's `run` is WIRED to its real path: a
 * teach/direct/operate slash drives a REAL agent turn (the console's resolved `AgentProvider`, the
 * same seam a typed prompt takes), and an inspect slash returns a REAL read of the live session,
 * provenance, or usage state (read-only). The wiring is reached through {@link ConsoleContext.dispatch}
 * the live console threads; a bare context (no dispatch) keeps a deterministic, side-effect-free
 * fallback so unit callers that construct a context directly are unaffected (no placeholder lie).
 */
export function builtinSlashCommands(): SlashCommand[] {
  const all: SlashCommand[] = [];
  for (const names of Object.values(BUILTIN_SLASH_COMMANDS)) {
    for (const name of names) {
      const register = registerOf(name);
      all.push(makeBuiltin(name, register));
    }
  }
  return all;
}

/** A degraded, side-effect-free Turn for a teach/direct/operate slash with NO wired dispatch. */
function fallbackTurn(name: string, args: string, ctx: ConsoleContext, edits: readonly RepoEdit[] = []): Turn {
  const now = new Date().toISOString();
  return {
    id: `${name}-${Date.now()}`,
    sessionId: ctx.sessionId,
    prompt: { kind: "slash", name, args },
    edits: [...edits],
    status: "applied",
    startedAt: now,
    endedAt: now,
  };
}

/**
 * Run an inspect-register built-in against the live read seam (read-only, never an edit). Each kind
 * reads REAL state: `/why` resolves provenance, `/diff`·`/undo`·`/review` render the session's
 * pending data edits, `/usage`·`/cost` report the running turn's token/cost, `/sources`·`/eval` fall
 * back to the deterministic listing. Without a wired dispatch the read reports "none yet" honestly —
 * it never claims work it did not do.
 */
async function runInspect(name: string, args: string, ctx: ConsoleContext): Promise<InspectionResult> {
  const kind = inspectKind(name);
  const dispatch = ctx.dispatch;

  if (name === "why") {
    if (dispatch?.provenance && args.trim().length > 0) {
      const text = await dispatch.provenance(args.trim());
      return { kind: "why", text };
    }
    return {
      kind: "why",
      text: args.trim().length === 0
        ? "/why <url> — pass a rendered URL to explain its provenance (facts · skills · data source)."
        : `/why ${args} — no provenance trace yet for this URL (render it first, then /why).`,
    };
  }

  if (kind === "cost") {
    // /usage and /cost report the running turn's REAL token/cost usage (NFR-007).
    const usage = dispatch?.usage?.();
    if (usage) {
      return { kind: "cost", text: `usage — ${usage.tokens} tokens · $${usage.costUsd.toFixed(4)} this session` };
    }
    return { kind: "cost", text: "usage — 0 tokens · $0.0000 (no turn has run yet)." };
  }

  // /undo (CR-7): when the live console wired a real undo seam, ACTUALLY revert the most recent
  // session data edit by writing the inverse THROUGH the one permission gate (NFR-004) — instead of
  // only listing what would be reverted. A `read-only`/`plan` mode REFUSES the inverse write (the
  // revert is itself a gated repo edit, never a bypass). With no seam wired, fall through to the
  // historical read-only listing below (no regression for a bare/test context).
  if (name === "undo" && dispatch?.undo) {
    const outcome = await dispatch.undo();
    if (outcome.status === "reverted") {
      return {
        kind: "diff",
        text: `/undo — reverted ${outcome.edit.path} (${outcome.edit.target}) — the inverse edit was applied through the gate.`,
      };
    }
    if (outcome.status === "refused") {
      return { kind: "diff", text: `/undo — refused: ${outcome.reason}` };
    }
    return { kind: "diff", text: "/undo — no pending edits to revert (the session has made none yet)." };
  }

  // diff / undo / review surface the session's pending DATA edits (the reviewable page diff, §70.2).
  if (dispatch) {
    const edits = dispatch.pendingEdits();
    if (edits.length === 0) {
      const verb = name === "undo" ? "to undo" : name === "review" ? "to review" : "to show";
      return { kind: "diff", text: `/${name} — no pending edits ${verb} (the session has made none yet).` };
    }
    const body = edits.map((e) => `${e.path} (${e.target})\n${e.diff}`).join("\n\n");
    const header =
      name === "undo"
        ? `/undo — ${edits.length} edit(s) would be reverted:`
        : `/${name} — ${edits.length} pending edit(s):`;
    return { kind: "diff", text: `${header}\n\n${body}` };
  }

  // No wired read seam: report the deterministic, honest empty shape (never "pending wiring").
  return { kind, text: `/${name}${args ? ` ${args}` : ""} — no session state to inspect yet.` };
}

/**
 * Build the Turn an operate seam (`/preview`·`/deploy`·`/rewind`) returns: an APPLIED, edit-free Turn
 * whose result text is surfaced as a system transcript line (the URL / env / checkpoint id). These
 * seams act on the data repo / dev server / deploy target directly — they do NOT drive an agent turn,
 * so the Turn carries no edits, and the live console (`dispatchSlash`) does not double-append entries.
 */
function operateSeamTurn(name: string, args: string, ctx: ConsoleContext, note: string): Turn {
  const now = new Date().toISOString();
  return {
    id: `${name}-${Date.now()}`,
    sessionId: ctx.sessionId,
    prompt: { kind: "slash", name, args },
    edits: [],
    status: "applied",
    startedAt: now,
    endedAt: now,
    // The human-readable result the live console echoes; carried on the Turn via a structural note so
    // the registry stays the single place a slash's outcome text is produced.
    ...({ note } as Record<string, unknown>),
  };
}

function makeBuiltin(name: string, register: SlashRegister): SlashCommand {
  const permission = permissionOf(name, register);
  return {
    name,
    register,
    source: "builtin",
    permission,
    summary: `/${name} (${register})`,
    async run(args: string, ctx: ConsoleContext): Promise<Turn | InspectionResult> {
      // INSPECT (read-only): resolve a REAL read of the live session/provenance/usage state.
      if (register === "inspect") {
        return runInspect(name, args, ctx);
      }
      // OPERATE SEAMS (CR-1/CR-2/CR-3): `/preview`·`/deploy`·`/rewind` reach a REAL operational seam
      // when the live console wired one — the dev server, the resolved DeployTarget, the rewind planes
      // — instead of driving an agent turn. Each falls back to the historical `runTurn` behavior when
      // its seam is absent (a bare/test context with no live console), so there is no regression.
      const dispatch = ctx.dispatch;
      if (name === "preview" && dispatch?.preview) {
        const { url } = await dispatch.preview();
        return operateSeamTurn(name, args, ctx, `preview — serving at ${url}`);
      }
      if (name === "deploy" && dispatch?.deploy) {
        const { url, env } = await dispatch.deploy(args);
        return operateSeamTurn(name, args, ctx, `deploy — ${env} deployed at ${url}`);
      }
      if (name === "rewind" && dispatch?.rewind) {
        const { checkpointId } = await dispatch.rewind(args.trim().length > 0 ? args.trim() : undefined);
        return operateSeamTurn(name, args, ctx, `rewind — restored data repo + conversation to ${checkpointId}`);
      }
      // TEACH / DIRECT / OPERATE: drive a REAL agent turn through the console's resolved provider —
      // the same seam a typed prompt takes — so the slash actually executes (real edits + status).
      // Without a wired dispatch (a bare context), degrade to a side-effect-free Turn (honest, not a
      // placeholder). The framed input mirrors what the turn loop renders for a slash user entry.
      const input: UserInput = { kind: "slash", name, args };
      if (dispatch) {
        return dispatch.runTurn(input);
      }
      return fallbackTurn(name, args, ctx);
    },
  };
}

/**
 * The built-in `/help` command — a read-only inspect command that lists every registered command
 * grouped by register. Surfaced separately from {@link BUILTIN_SLASH_COMMANDS} (whose canonical
 * list + the typed v2 {@link SlashCommandSet} tuple are left untouched) and bound to the registry it
 * is registered into, so `/help` reflects plugin/user/MCP contributions too.
 */
export function helpSlashCommand(registry: SlashRegistry): SlashCommand {
  return {
    name: "help",
    register: "inspect",
    source: "builtin",
    permission: "read",
    summary: "/help (inspect) — list every command, grouped by register",
    async run(_args: string, _ctx: ConsoleContext): Promise<InspectionResult> {
      return { kind: "sources", text: registry.help() };
    },
  };
}

/** Build a registry seeded with the built-ins. */
export function createSlashRegistry(): SlashRegistry {
  const reg = new SlashRegistry();
  for (const cmd of builtinSlashCommands()) reg.register(cmd);
  // `/help` is bound to this registry so it reflects everything registered (built-ins + later
  // plugin/user/MCP contributions). The parse-error guidance already points users to `/help`.
  reg.register(helpSlashCommand(reg));
  return reg;
}

/**
 * The v2 grouped slash-command set (§39.1, FR-027), grouped by purpose (Teach / Direct / Inspect /
 * Operate) per the `SlashCommandSet` contract. The Operate group carries the agentic-console
 * primitives this feature adds — `/plan`, `/agents`, `/rewind` — plus `/memory` (the memory verb);
 * `mcp` is filled in from connected MCP servers at runtime (mcp-prompts.ts).
 *
 * RESOLVED: `.ever/commands/` raw-prompt custom commands SHIP, additively,
 * ALONGSIDE Skill-provided commands and this built-in v2 set. They are discovered + registered at
 * runtime by commands/user-commands.ts (`source: "user"`), so they are deliberately NOT enumerated in
 * this static built-in tuple — they resolve through the shared {@link SlashRegistry} like the dynamic
 * MCP-prompt commands. Precedence on a name clash: built-in > Skill > user (a user file can never
 * shadow a built-in, §39.1).
 */
export function v2SlashCommandSet(mcp: SlashCommandSet["mcp"] = []): SlashCommandSet {
  return {
    teach: ["/fact", "/correct", "/forget", "/prefer", "/always", "/never", "/tone", "/learn", "/connect"],
    direct: ["/goal", "/loop", "/workflow"],
    inspect: ["/why", "/sources", "/diff", "/undo", "/review", "/eval", "/usage"],
    operate: [
      "/preview",
      "/deploy",
      "/mode",
      "/plan",
      "/agents",
      "/compact",
      "/context",
      "/resume",
      "/model",
      "/effort",
      "/clear",
      "/rewind",
    ],
    mcp,
  };
}
