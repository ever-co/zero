/**
 * console/contracts — the agentic-console TS contracts (feature 006), mirrored locally.
 *
 * Source: docs/specs/006-cli-console/contracts/{console-session,slash-command,console-tool}.ts.
 * The console drives the resolved `AgentProvider` (feature 007); it names NO model vendor. Every
 * change lands as a repo diff — content or `.ever/` guidance — never code (Principle 1).
 */

// --- Permission model (console-session.ts) ---

/** permission modes (§39, FR-006). */
export type PermissionMode = "read-only" | "accept-edits" | "prompt" | "bypass";

/** Where a console-produced edit may land. NEVER code (Principle 1). */
export type EditTarget = "content" | "guidance" | "journal";

/** A reviewable repo edit (surfaced by /diff, reverted by /undo). */
export interface RepoEdit {
  readonly path: string; // e.g. content/home.md | .ever/instructions.md | .ever/journal/NNN.md
  readonly target: EditTarget; // gate REJECTS anything code-shaped
  readonly diff: string; // unified diff
}

/** A per-repo allow-rule the user granted; persists across sessions (FR-008). */
export interface AllowRule {
  readonly repoRoot: string;
  readonly pattern: string; // tool name | path glob | capability
  readonly grantedAt: string; // ISO-8601
}

export type UserInput =
  | { readonly kind: "prompt"; readonly text: string }
  | { readonly kind: "slash"; readonly name: string; readonly args: string };

/** One streaming-first turn (FR-002). */
export interface Turn {
  readonly id: string;
  readonly sessionId: string;
  readonly prompt: UserInput;
  readonly edits: ReadonlyArray<RepoEdit>;
  readonly status: "streaming" | "awaiting-confirm" | "applied" | "declined" | "error";
  readonly startedAt: string;
  readonly endedAt?: string;
}

export interface TranscriptEntry {
  readonly turnId: string;
  readonly role: "user" | "agent" | "system";
  readonly content: string;
  readonly at: string;
}

/** A durable, resumable session (§39, FR-015). Holds CONVERSATION state, not facts. */
export interface AgenticConsoleSession {
  readonly id: string;
  readonly repo: { readonly root: string; readonly branch: string };
  mode: PermissionMode;
  readonly transcript: ReadonlyArray<TranscriptEntry>;
  goal: string | null;
  readonly allowRules: ReadonlyArray<AllowRule>;
}

// --- Slash commands (slash-command.ts) ---

/** The four registers of §39.1. */
export type SlashRegister = "teach" | "direct" | "inspect" | "operate";
export type SlashSource = "builtin" | "plugin" | "user";
export type SlashPermission = "read" | "write" | "build" | "deploy";

/** Result of an inspect-register command (read-only; never an edit). */
export interface InspectionResult {
  readonly kind: "why" | "sources" | "diff" | "cost";
  readonly text: string;
}

/**
 * The REAL execution paths a built-in slash `run` reaches when the live console drives it. The
 * console OWNS these (the resolved `AgentProvider`, the live session transcript, the provenance read,
 * the per-turn usage) and threads them onto the {@link ConsoleContext} so a parsed slash dispatches
 * to its `run` handler and ACTUALLY executes — instead of returning a placeholder shape (§39.1).
 *
 * The seam is optional on `ConsoleContext`: a unit caller that constructs a bare context (no live
 * console) gets the deterministic, side-effect-free fallback each `run` keeps. With a `dispatch`
 * wired (the live `launchConsole` path), teach/direct/operate slashes drive a REAL agent turn and
 * inspect slashes return a REAL read of the live session/provenance/usage state (creds-free).
 */
export interface SlashDispatch {
  /**
   * Drive ONE real turn through the resolved agent for a slash input — the SAME path a typed prompt
   * takes (turn-loop `runTurn` behind the live console). Returns the produced {@link Turn} (real
   * edits + status), so a teach/direct/operate slash actually executes instead of returning an
   * empty-edit Turn. A `null` agent degrades to a clear no-model Turn (never a crash, Principle 8).
   */
  runTurn(input: UserInput): Promise<Turn>;
  /** The grouped `/help` listing (the registry's deterministic, read-only render). */
  help(): string;
  /** The live append-only transcript (what `/context`/`/resume`/read inspects). */
  transcript(): ReadonlyArray<TranscriptEntry>;
  /**
   * The reviewable repo edits produced so far this session — what `/diff` shows and `/undo` targets
   * (read-only here; the actual revert is a data edit the gate still mediates). Newest last.
   */
  pendingEdits(): ReadonlyArray<RepoEdit>;
  /**
   * Resolve a render's provenance for `/why <url>` — the grounded facts/skills/data-source lineage,
   * READ-ONLY by construction (FR-015). Returns a human-readable explanation string. Optional: a
   * console without a wired provenance reader omits it (the fallback reports none-resolved).
   */
  provenance?(url: string): Promise<string>;
  /** The running turn's token/cost usage line for `/usage`·`/cost` (NFR-007). */
  usage?(): { tokens: number; costUsd: number };
  /**
   * `/preview` (FR-012/-014, CR-1/CR-2): lazily start the REAL local dev server for this repo and
   * return its live URL — the SAME `startDevServer` seam `0 dev` drives (a real bound `node:http`
   * listener), reusing an already-running instance on a second call. Wiring this ALSO surfaces the URL
   * in the footer (CR-2). Optional: a console without a wired preview seam falls back to driving an
   * agent turn (the historical operate-slash behavior).
   */
  preview?(): Promise<{ url: string }>;
  /**
   * `/deploy [--prod]` (FR-012, CR-1): reach the resolved DeployTarget — the SAME seam `0 deploy`
   * does (a thin pass-through, Principle 8) — and return the deployed URL + environment. Optional: a
   * console without a wired deploy seam falls back to driving an agent turn. A no-target environment
   * surfaces a clear error (run `0 add <deploy-target>`), never a silent success.
   */
  deploy?(args: string): Promise<{ url: string; env: string }>;
  /**
   * `/rewind [id]` (FR-030, CR-3): roll the data repo + conversation back to a captured checkpoint,
   * TOGETHER, through the real GitProvider + SessionStore (session-local; never re-points a deployed
   * alias — that is `0 rollback`). With no id, rewinds to the most recent checkpoint. Optional: a
   * console without a wired rewind seam falls back to driving an agent turn.
   */
  rewind?(id?: string): Promise<{ checkpointId: string }>;
  /** The captured rewind checkpoints, newest last — what a `/rewind` picker lists (CR-3). */
  checkpoints?(): ReadonlyArray<{ id: string }>;
  /**
   * `/undo` (FR-011/NFR-004, CR-7): REALLY revert the most recent session data edit by writing the
   * inverse edit THROUGH the one permission gate — so the revert is itself a reviewable,
   * permission-mediated repo edit (a `read-only`/`plan` mode REFUSES it — it is never a bypass,
   * NFR-004). Single-step by design (the conservative, decision-free choice; multi-step stack depth is
   * an open decision). Resolves to the reverted {@link RepoEdit} on success, a refusal
   * (`refused`) when the active mode blocks the inverse write, or `nothing` when there is no edit to
   * revert. Optional: a console without a wired undo seam falls back to the read-only listing of
   * pending edits (the historical `/undo` behavior — no regression for the bare/test context).
   */
  undo?(): Promise<UndoResult>;
}

/** The outcome of a real `/undo` revert (CR-7). */
export type UndoResult =
  | { readonly status: "reverted"; readonly edit: RepoEdit }
  | { readonly status: "refused"; readonly reason: string }
  | { readonly status: "nothing" };

export interface ConsoleContext {
  readonly sessionId: string;
  readonly mode: PermissionMode;
  readonly repoRoot: string;
  /**
   * OPTIONAL real execution seam the live console wires (the resolved agent + the live session
   * reads). When present, a built-in slash `run` drives the REAL turn/read through it; when absent
   * (a bare programmatic context), `run` keeps its deterministic, side-effect-free fallback shape.
   * Additive: existing callers that build a bare `ConsoleContext` are unaffected.
   */
  readonly dispatch?: SlashDispatch;
}

export interface SlashCommand {
  readonly name: string; // without the leading slash
  readonly register: SlashRegister;
  readonly source: SlashSource;
  readonly permission: SlashPermission;
  readonly summary: string;
  run(args: string, ctx: ConsoleContext): Promise<Turn | InspectionResult>;
}

/**
 * The canonical built-in command names (§39.1), grouped by the four registers.
 *
 * v2 (034-cli-ops-verbs) extends the inspect + operate groups: the inspect group gains `review`,
 * `eval`, `usage`; the operate group gains the agentic-console primitives `plan`, `agents`, `rewind`,
 * `memory` plus the session controls `compact`, `context`, `resume`, `model`, `effort`. This mirrors
 * the v2 `SlashCommandSet` (console/contracts-v2.ts). `cost` is retained as a usage alias.
 */
export const BUILTIN_SLASH_COMMANDS = {
  teach: ["fact", "correct", "forget", "prefer", "always", "never", "tone", "learn", "connect"],
  direct: ["goal", "loop", "workflow"],
  inspect: ["why", "sources", "diff", "undo", "review", "eval", "usage"],
  operate: [
    "preview",
    "deploy",
    "mode",
    "plan",
    "agents",
    "compact",
    "context",
    "resume",
    "model",
    "effort",
    "clear",
    "rewind",
    "memory",
    "cost",
  ],
} as const;

// --- Console tools (console-tool.ts) ---

export type ConsoleToolKind = "read" | "edit" | "build" | "deploy";
export type ConsoleToolSource = "builtin" | "plugin" | "mcp";

export interface ToolContext {
  readonly sessionId: string;
  readonly mode: PermissionMode | "plan";
  readonly repoRoot: string;
  /** Check copy against the current user's teaching without handing a tool the full prompt. */
  readonly isPromptExcerpt?: (text: string) => boolean;
}

export interface ConsoleTool<Args = unknown, Result = unknown> {
  readonly name: string;
  /** Guidance for choosing this tool, shown to the provider alongside the input schema. */
  readonly description?: string;
  readonly source: ConsoleToolSource;
  readonly kind: ConsoleToolKind;
  readonly capabilities: ReadonlyArray<string>;
  readonly inputSchema: unknown;
  /**
   * OPTIONAL: the concrete `RepoEdit` this write/build/deploy tool INTENDS to make for the given
   * args — declared up-front so the one permission gate can evaluate the REAL target/path (so a
   * standing allow-rule and `prompt`-mode confirmation apply to the actual write, FR-008) BEFORE any
   * side effect runs. A tool may return `undefined` (no edit it can preview yet). When a tool does
   * not implement this, the host falls back to its historical synthetic probe edit — so existing
   * tools are unaffected (additive, default = current behavior). Returning a code-shaped edit here
   * is rejected at the gate before `invoke` ever runs (Principle 1).
   */
  previewEdit?(args: Args, ctx: ToolContext): RepoEdit | undefined;
  invoke(args: Args, ctx: ToolContext): Promise<Result>;
}
