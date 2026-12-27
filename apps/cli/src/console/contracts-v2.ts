/**
 * console/contracts-v2 — the authoritative agentic-console v2 primitive contracts, vendored into the
 * package (T001, CON-001). Copied verbatim from
 * docs/specs/034-cli-ops-verbs/contracts/console-primitives.ts so source imports the load-bearing types
 * without reaching into `docs/specs/`.
 *
 * LOAD-BEARING INVARIANT: every primitive edits DATA in the repo and re-renders; the review surface
 * is the rendered page, not a patch (§70.2; FR-028). Every primitive is gated by the ONE permission
 * model + the policy-before-execution gate — it widens what the console can DO, never what it may
 * BYPASS (§70.4; NFR-004).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Permission model — FIVE modes; `plan` is the fifth, propose-only (§39, §70.2)
// ─────────────────────────────────────────────────────────────────────────────

export type PermissionMode =
  | "plan" // NEW: propose data diff + preview render, apply NOTHING (FR-014)
  | "read-only"
  | "accept-edits" // auto-apply data edit + re-render
  | "prompt" // confirm each write
  | "bypass";

/** What `plan` mode produces. It APPLIES NOTHING — "review the page, not the patch" (§70.2). */
export interface PlanProposal {
  /** The batched, multi-file reviewable diff to DATA (§24.4) — not a code patch. */
  readonly dataDiff: unknown;
  /** The page it WOULD render — opened as a link, NEVER an iframe (§9.4). */
  readonly previewRender: { readonly url: string };
  /** Invariant: plan mode applies nothing (FR-015). */
  readonly applied: false;
}

// ─────────────────────────────────────────────────────────────────────────────
// Specialist sub-agents — .ever/agents/ ; own context window + scoped tools (§38.2, §70.2)
// ─────────────────────────────────────────────────────────────────────────────

export interface SubAgentDef {
  /** File under `.ever/agents/<name>.md`. */
  readonly name: string;
  readonly description: string;
  /** SCOPED tool set — gated by the permission model; an agent cannot touch an ungranted seam (§70.4). */
  readonly tools: readonly string[];
  /**
   * Own context window (`separate`, the default) vs a scoped prompt over the same data repo (`shared`).
   * RESOLVED: isolation is CONFIGURABLE per agent.
   */
  readonly context: "separate" | "shared";
  readonly model?: string;
  /** Dispatchable as a background worker by a `0 loop`/`0 workflow` (§38.2, FR-017). */
  readonly background?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Console hooks — over the EXISTING @ever-zero/kernel hookable bus (§31), routed through the policy gate (§58)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The cross-vendor event set. RESOLVED: the console exposes the FULL kernel lifecycle
 * event surface, not a curated MVP subset.
 */
export type HookEvent =
  | "SessionStart"
  | "UserPromptSubmit"
  | "PreToolUse"
  | "PostToolUse"
  | "Stop"
  | "PreCompact";

export type HookDecision = "allow" | "deny" | "ask" | "defer";

export interface HookContext {
  readonly event: HookEvent;
  readonly tool?: string; // for Pre/PostToolUse
  readonly input?: unknown; // the tool input (PreToolUse may modify it)
}

export interface ConsoleHook {
  readonly event: HookEvent;
  /**
   * For PreToolUse: decide AND optionally modify tool input BEFORE execution (FR-020).
   * A deny/ask/defer stops or gates the write via the policy gate (§58) — never a bypass.
   */
  run(ctx: HookContext): { decision?: HookDecision; modifiedInput?: unknown } | void;
}

// ─────────────────────────────────────────────────────────────────────────────
// Named profiles — --profile overlay over ever.yml; project .ever/ + user ~/.ever/ (§70.1, §70.2)
// ─────────────────────────────────────────────────────────────────────────────

export interface Profile {
  readonly name: string; // selected by --profile <name>
  readonly scope: "project" | "user"; // .ever/  |  ~/.ever/
  /** A declarative overlay over `ever.yml` — never executable (Principle 1). Secrets BY NAME (§33). */
  readonly overlay: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────────────────────
// MCP-prompt commands — /mcp__<server>__<prompt> ; bidirectional with @ever-zero/mcp (§39.1, §64)
// ─────────────────────────────────────────────────────────────────────────────

export interface McpPromptCommand {
  readonly server: string; // e.g. "ever"
  readonly prompt: string; // e.g. "expose_graphql"
  readonly slash: `/mcp__${string}__${string}`;
  readonly source: "connected-mcp-server"; // dynamically discovered (§39.1)
}

// ─────────────────────────────────────────────────────────────────────────────
// Durable sessions — checkpoint / rewind (data repo + conversation together) (§39)
// ─────────────────────────────────────────────────────────────────────────────

export interface Checkpoint {
  readonly id: string;
  readonly dataRepoRef: string; // the data-repo state (a Git ref/commit)
  readonly conversationRef: string; // the conversation state
}

/** `/rewind` rolls BOTH the data repo AND the conversation back to a checkpoint, together (FR-023). */
export interface RewindOp {
  rewind(checkpointId: string): Promise<void>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Teaching / memory verbs — 0 init / 0 memory / 0 validate (§38.1, §70.1)
// ─────────────────────────────────────────────────────────────────────────────

export interface MemoryOps {
  /** `0 init` — scaffold `.ever/instructions.md` + the journal IN PLACE (the CLAUDE.md/AGENTS.md analogue). */
  init(): Promise<{ instructions: ".ever/instructions.md"; journal: ".ever/journal/" }>;
  /** `0 memory <edit>` — edit durable guidance directly; the explicit escape hatch (Principle 2). */
  memory(edit: string): Promise<void>;
  /** `0 validate` — check the data repo vs schemas; flag stale/contradictory facts. READ-ONLY (FR-026). */
  validate(): Promise<{
    schemaErrors: readonly string[];
    staleFacts: readonly string[];
    contradictions: readonly string[];
    readonly mutated: false;
  }>;
}

// ─────────────────────────────────────────────────────────────────────────────
// The grouped v2 slash-command set (§39.1) — names only; behavior in the verbs above + 006-cli-console
// ─────────────────────────────────────────────────────────────────────────────

export interface SlashCommandSet {
  readonly teach: readonly [
    "/fact",
    "/correct",
    "/forget",
    "/prefer",
    "/always",
    "/never",
    "/tone",
    "/learn",
    "/connect",
  ];
  readonly direct: readonly ["/goal", "/loop", "/workflow"];
  readonly inspect: readonly ["/why", "/sources", "/diff", "/undo", "/review", "/eval", "/usage"];
  readonly operate: readonly [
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
  ];
  /** Dynamically discovered from connected MCP servers (FR-022). */
  readonly mcp: readonly McpPromptCommand[];
}
