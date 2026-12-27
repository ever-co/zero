/**
 * Contract: the in-console slash-command surface.
 * Feature 006-cli-console · grounded in design doc §39.1 (the four registers) and §40
 * (plugins/extensions contribute commands) and FR-009/-017/-018.
 *
 * Commands come from three sources — built-in, plugin-contributed, and user-defined under
 * `.ever/commands/` — and ALL are gated by the same permission model as built-in tools
 * (NFR-006). A plugin registers a command.
 */

/** The four registers of §39.1. */
export type SlashRegister = 'teach' | 'direct' | 'inspect' | 'operate';

export type SlashSource = 'builtin' | 'plugin' | 'user';

/** What gate the command must clear against the active PermissionMode. */
export type SlashPermission = 'read' | 'write' | 'build' | 'deploy';

/** Result of an inspect-register command (read-only; never an edit). */
export interface InspectionResult {
  readonly kind: 'why' | 'sources' | 'diff' | 'cost';
  readonly text: string;          // human-readable; /why carries provenance (§15.2, NFR-003)
}

export interface ConsoleContext {
  readonly sessionId: string;
  readonly mode: import('./console-session').PermissionMode;
  readonly repoRoot: string;
}

/** A single slash command (built-in, plugin, or user-defined). */
export interface SlashCommand {
  readonly name: string;          // without the leading slash, e.g. "fact" | "goal" | "why"
  readonly register: SlashRegister;
  readonly source: SlashSource;
  readonly permission: SlashPermission;
  readonly summary: string;
  /** Run the command. May start a Turn (teach/direct/operate) or return an inspection. */
  run(args: string, ctx: ConsoleContext): Promise<import('./console-session').Turn | InspectionResult>;
}

/**
 * The registry the console resolves a typed `/name` against.
 * Built-ins are registered at boot; plugin commands arrive via the kernel at runtime (§40);
 * user commands are loaded from `.ever/commands/` (FR-018).
 */
export interface SlashRegistry {
  register(command: SlashCommand): void;          // plugin/user contribution (FR-017/-018)
  resolve(name: string): SlashCommand | undefined;
  list(): ReadonlyArray<SlashCommand>;
  /** Reject malformed slash input with guidance — NEVER fall through to a free-text prompt. */
  parse(line: string): { ok: true; name: string; args: string } | { ok: false; reason: string };
}

/**
 * The canonical built-in command names (§39.1). The set is intentionally close to Claude
 * Code's. Extensions and users ADD to this set; they cannot remove a built-in.
 *
 * ALIGNMENT (added after the shipped console; additive). The shipped barrel
 * `apps/cli/src/console/contracts.ts` carries this baseline EXTENDED by feature 034's v2 set: the
 * `inspect` group additionally has `review`, `eval`, `usage`; the `operate` group additionally has
 * `plan`, `agents`, `compact`, `context`, `resume`, `model`, `effort`, `rewind`, `memory`. (`cost`
 * is retained as a `usage` alias; `eval` moved register from operate→inspect in v2.) Plus a built-in
 * `/help` (inspect) and dynamically-discovered `/mcp__<server>__<prompt>` commands
 * (`commands/mcp-prompts.ts`). The slash registry PROTECTS built-ins from override/removal
 * (`registerStrict`/`BuiltinOverrideError`, FR-032). This baseline below is unchanged and remains
 * authoritative for the 006 set; the v2 superset lives in `contracts-v2.ts` (`SlashCommandSet`).
 */
export const BUILTIN_SLASH_COMMANDS = {
  teach: ['fact', 'correct', 'forget', 'prefer', 'always', 'never', 'tone', 'learn', 'connect'],
  direct: ['goal', 'loop', 'workflow'],
  inspect: ['why', 'sources', 'diff', 'undo'],
  operate: ['preview', 'deploy', 'eval', 'mode', 'cost', 'clear'],
} as const;
