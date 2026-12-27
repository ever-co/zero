/**
 * Contract: the agentic-console v2 primitives.
 *
 * Feature: 034-cli-ops-verbs · Design refs: §39, §39.1, §38.2, §70.2, §70.4, §58, §64.
 * Constitution: Principle 1 (facts not code), Principle 2 (Agent
 * is the handler), Principle 6 (policy gate before execution, no bypass), Principle 8 (one kernel
 * bus), Principle 9 (least privilege / runtime install), Principle 10 (reviewable/reversible).
 *
 * LOAD-BEARING INVARIANT: every primitive edits DATA in the repo and re-renders; the review surface
 * is the rendered page, not a patch (§70.2; FR-028). Every primitive is gated by the ONE permission
 * model + the policy-before-execution gate — it widens what the console can DO, never what it may
 * BYPASS (§70.4; NFR-004).
 *
 * This file is authoritative for the data model; illustrative TypeScript, not an implementation.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Permission model — FIVE modes; `plan` is the fifth, propose-only (§39, §70.2)
// ─────────────────────────────────────────────────────────────────────────────

export type PermissionMode =
  | 'plan' // NEW: propose data diff + preview render, apply NOTHING (FR-014)
  | 'read-only'
  | 'accept-edits' // auto-apply data edit + re-render
  | 'prompt' // confirm each write
  | 'bypass';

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
  /** Own context window vs a scoped prompt — [NEEDS CLARIFICATION]. */
  readonly context: 'separate' | 'shared';
  readonly model?: string;
  /** Dispatchable as a background worker by a `0 loop`/`0 workflow` (§38.2, FR-017). */
  readonly background?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Console hooks — over the EXISTING @ever-zero/kernel hookable bus (§31), routed through the policy gate (§58)
// ─────────────────────────────────────────────────────────────────────────────

/** The cross-vendor event set; the MVP subset is a [NEEDS CLARIFICATION]. */
export type HookEvent =
  | 'SessionStart'
  | 'UserPromptSubmit'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'Stop'
  | 'PreCompact';

export type HookDecision = 'allow' | 'deny' | 'ask' | 'defer';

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
  readonly scope: 'project' | 'user'; // .ever/  |  ~/.ever/
  /** A declarative overlay over `ever.yml` — never executable (Principle 1). Secrets BY NAME (§33). */
  readonly overlay: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────────────────────
// MCP-prompt commands — /mcp__<server>__<prompt> ; bidirectional with @ever-zero/proto-mcp (§39.1, §64)
// ─────────────────────────────────────────────────────────────────────────────

export interface McpPromptCommand {
  readonly server: string; // e.g. "ever"
  readonly prompt: string; // e.g. "expose_graphql"
  readonly slash: `/mcp__${string}__${string}`;
  readonly source: 'connected-mcp-server'; // dynamically discovered (§39.1)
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
  init(): Promise<{ instructions: '.ever/instructions.md'; journal: '.ever/journal/' }>;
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
  readonly teach: readonly ['/fact', '/correct', '/forget', '/prefer', '/always', '/never', '/tone', '/learn', '/connect'];
  readonly direct: readonly ['/goal', '/loop', '/workflow'];
  readonly inspect: readonly ['/why', '/sources', '/diff', '/undo', '/review', '/eval', '/usage'];
  readonly operate: readonly ['/preview', '/deploy', '/mode', '/plan', '/agents', '/compact', '/context', '/resume', '/model', '/effort', '/clear', '/rewind'];
  /** Dynamically discovered from connected MCP servers (FR-022). */
  readonly mcp: readonly McpPromptCommand[];
}

// ─────────────────────────────────────────────────────────────────────────────
// ADDITIVE (implemented) — the console tool host GATES *and* EXECUTES the guarded tool (FR-036).
// `ToolHost.guard()` is the ONLY path a contributed/MCP/sub-agent tool reaches the agent: it routes
// the call through the PreToolUse hooks + the one gate, and ONLY after the gate clears runs
// `tool.invoke`; it then asserts the produced edit is not-code and re-gates the REAL edit. The gate
// widens DOING, never BYPASS (NFR-004, Principle 1/6). Authoritative-as-illustrative; realized by
// `apps/cli/src/console/{tool-host,turn-loop,launch}.ts`.
// ─────────────────────────────────────────────────────────────────────────────

/** Why a guarded call did not produce a result (a `deny`/`ask`/`defer` stops it BEFORE `invoke`). */
export type GuardStopReason = 'denied' | 'undeclared-capability' | 'ask' | 'defer';

export type GuardedResult =
  | { readonly ok: true; readonly edit?: unknown; readonly result?: unknown }
  | { readonly ok: false; readonly reason: GuardStopReason };

/** Additive construction options for the tool host (defaults preserve historical behavior). */
export interface ToolHostOptions {
  /** Forwarded to the underlying five-mode gate (e.g. a widened code-extension set, FR-032). */
  readonly gate?: unknown; // PermissionGateOptions in the impl
  /** Opt-in least-privilege: stop a write/build/deploy tool whose KIND is not in its `capabilities`. */
  readonly enforceCapabilities?: boolean;
}

/**
 * The single gate+execute seam. On a `deny`/`ask`/`defer` it NEVER calls `invoke`; on clear it runs
 * `invoke` with the (possibly hook-modified) input, asserts the produced edit is not-code, and
 * re-gates the ACTUAL edit so `prompt`/`deny`/an allow-rule apply to the real write (FR-036).
 */
export interface GuardedToolHost {
  guard(tool: unknown, ctx: unknown): (args: unknown) => Promise<GuardedResult>;
}

/** `launchConsole(...)` returns a handle whose `submit` drives a REAL gated turn (FR-036). */
export interface SubmitOptions {
  /** A tighter trajectory budget than the default `stepCountIs(20)` for this turn (§9.1). */
  readonly stopWhen?: unknown;
  /**
   * When `true`, `submit` THROWS the "no model resolved" error with no agent (historical behavior).
   * Default `false`: with no agent the turn DEGRADES GRACEFULLY to a non-crashing result carrying the
   * clear notice — "do not crash" when no model is provisioned (Principle 8).
   */
  readonly throwWhenNoAgent?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// ADDITIVE (implemented) — catalog-driven `0 add` (FR-035). `0 add <name>` dispatches by KIND: a
// catalogued SKILL installs as a FACT into `.ever/skills/<name>/SKILL.md`; otherwise a PLUGIN package
// resolved CATALOG-FIRST and wired into `ever.yml` plugins:. The Skill-install + ever.yml-wiring
// halves are REAL; the node_modules install + the skill-registry levels-2/3 fetch are the named
// `TODO(M2)` live halves. Realized by `apps/cli/src/{commands/add,package-name}.ts` + `@ever-zero/catalog`.
// ─────────────────────────────────────────────────────────────────────────────

export type AddKind = 'skill' | 'plugin';

/** The deterministic, creds-free result `0 add <skill>` reports for a catalogued Skill (FR-035). */
export interface AddSkillResult {
  readonly kind: 'skill';
  readonly skill: string;
  readonly path: string; // `.ever/skills/<name>/SKILL.md`
  readonly status: 'installed' | 'exists' | 'updated';
  /** `true` until the registry fetch of disclosure levels 2/3 (the named `TODO(M2)` live half). */
  readonly bodyPending: boolean;
}

/** The result `0 add <plugin>` reports — the reviewable `ever.yml` plugins: diff (FR-035, FR-029). */
export interface AddPluginResult {
  readonly kind: 'plugin';
  readonly package: string; // catalog-first: a real `@ever-zero/*` package, else `ever-plugin-<name>`
  readonly plugins: readonly string[];
}
