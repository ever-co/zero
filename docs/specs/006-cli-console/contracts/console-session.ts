/**
 * Contract: the agentic console session, turn loop, and permission model.
 * Feature 006-cli-console · grounded in design doc §39 / §39.1 / §38.1 / Appendix H.
 *
 * This is a TYPE contract (no runtime), the authoritative shape `apps/cli/src/console/`
 * implements. It deliberately names NO model vendor: the console drives the resolved
 * `AgentProvider` (feature 007) and the footer reflects whatever the Gateway routed
 * (Constitution Principle 8 / NFR-005). Every change lands as a repo diff — content or
 * `.ever/` guidance — never code (Constitution Principle 1 / NFR-001).
 */

/**
 * ALIGNMENT (added after the shipped console; additive, no removals): this contract is the 006
 * baseline, vendored verbatim into `apps/cli/src/console/contracts.ts`. Feature 034 added a fifth
 * propose-only `plan` permission mode plus the v2 primitives (sub-agents, hooks, profiles,
 * MCP-prompt slashes, checkpoint/rewind), vendored alongside at
 * `apps/cli/src/console/contracts-v2.ts`. The five-mode gate (`permission/modes.ts` `FiveModeGate`)
 * REUSES this four-mode `PermissionMode`/`PermissionGate` verbatim; it extends, never replaces. The
 * shipped `PermissionGate` is a class (`permission.ts`) that additionally exposes a configurable
 * `codeExtensions` set (defaulting to a frozen `DEFAULT_CODE_EXTENSIONS`) — a host may only WIDEN the
 * rejected set, never weaken it (NFR-011). The interface below remains the authoritative shape.
 */

/** permission modes (§39, FR-006). */
export type PermissionMode = 'read-only' | 'accept-edits' | 'prompt' | 'bypass';
// Shipped superset (contracts-v2.ts): 'plan' | 'read-only' | 'accept-edits' | 'prompt' | 'bypass'.

/** Where a console-produced edit may land. NEVER code (Principle 1). */
export type EditTarget = 'content' | 'guidance' | 'journal';

/** A reviewable repo edit (surfaced by /diff, reverted by /undo). */
export interface RepoEdit {
  readonly path: string;          // e.g. content/home.md | .ever/instructions.md | .ever/journal/NNN.md
  readonly target: EditTarget;    // gate REJECTS anything code-shaped
  readonly diff: string;          // unified diff
}

/** A per-repo allow-rule the user granted; persists across sessions (FR-008). */
export interface AllowRule {
  readonly repoRoot: string;
  readonly pattern: string;       // tool name | path glob | capability
  readonly grantedAt: string;     // ISO-8601
}

/** One streaming-first turn (FR-002): prompt → context → stream → tools → results → re-render. */
export interface Turn {
  readonly id: string;
  readonly sessionId: string;
  readonly prompt: UserInput;
  readonly edits: ReadonlyArray<RepoEdit>;
  readonly status: 'streaming' | 'awaiting-confirm' | 'applied' | 'declined' | 'error';
  readonly startedAt: string;
  readonly endedAt?: string;
}

export type UserInput =
  | { readonly kind: 'prompt'; readonly text: string }
  | { readonly kind: 'slash'; readonly name: string; readonly args: string };

/** A durable, resumable session (§39, FR-015). Holds CONVERSATION state, not facts. */
export interface AgenticConsoleSession {
  readonly id: string;
  readonly repo: { readonly root: string; readonly branch: string };
  mode: PermissionMode;
  /** Append-only transcript (FR-003): entries are added, never edited or removed. */
  readonly transcript: ReadonlyArray<TranscriptEntry>;
  goal: string | null;            // active /goal objective carried across turns (FR-010)
  readonly allowRules: ReadonlyArray<AllowRule>;
}

export interface TranscriptEntry {
  readonly turnId: string;
  readonly role: 'user' | 'agent' | 'system';
  readonly content: string;
  readonly at: string;
}

/**
 * The single gate every write/build passes (§39, FR-006/-007).
 * Read-only tools may run in parallel; edits/builds run sequentially.
 */
export interface PermissionGate {
  /** Decide whether a pending write is allowed, blocked, or needs user confirmation. */
  evaluate(input: {
    readonly mode: PermissionMode;
    readonly edit: RepoEdit;
    readonly allowRules: ReadonlyArray<AllowRule>;
  }): 'allow' | 'confirm' | 'deny';

  /** Reject any code-shaped write outright (Principle 1, NFR-001). */
  assertNotCode(edit: RepoEdit): asserts edit is RepoEdit & { target: EditTarget };
}

/** Session persistence: resume + compaction over unstorage (FR-015). */
export interface SessionStore {
  load(sessionId: string): Promise<AgenticConsoleSession | null>;
  save(session: AgenticConsoleSession): Promise<void>;
  /** Compact long context on resume; /why and /diff MUST still answer afterward. */
  compact(sessionId: string): Promise<void>;
}
