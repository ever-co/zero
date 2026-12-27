/**
 * ever-zero-cli (the `0` binary) — the authoritative TS shapes for the command surface.
 *
 * These mirror the design-time contracts in:
 *   - docs/specs/005-cli-verbs/contracts/{cli-command,command-surface}.ts
 *   - docs/specs/006-cli-console/contracts/{console-session,slash-command,console-tool}.ts
 *   - docs/specs/013-self-improvement/contracts/{replay,improvement-loop,journal-entry}.ts
 *   - docs/specs/014-shadow-mode/contracts/shadow.contract.ts
 *   - docs/specs/015-migration/contracts/migration.contract.ts
 *
 * The `0` binary carries NO model vendor: every teaching/loop/why intent reaches the model
 * through the resolved `AgentProvider` (@ever-zero/core) that the kernel handed the runtime
 * (Constitution Principle 8 / §75.3). The journal + ever.yml writes go through the GitProvider
 * seam, never a shelled-out git (§38.1). Nothing here writes code to the data repo (Principle 1).
 */

// ---------------------------------------------------------------------------
// Registers + side-effect classes (command-surface.ts §16-33)
// ---------------------------------------------------------------------------

/** Which surface an invocation uses (data-model §1). */
export type Register = "verb" | "console";

/** The side-effect class of a verb (data-model §2). */
export type SideEffectClass =
  | "read-only"
  | "data-diff"
  | "deploy"
  | "autonomous"
  | "session";

/** Where a teaching verb's result is declared to land (§38.1 Table 30). The MODEL decides the
 *  precise file; this is the doc's stated destination, not a write target. */
export type TeachingDestination =
  | "content"
  | "instructions"
  | "ever+skill"
  | "content+skills"
  | "loop-goal"
  | "none";

export interface VerbArg {
  name: string;
  required: boolean;
  variadic?: boolean;
}

export interface VerbFlag {
  name: string;
  takesValue: boolean;
  default?: string | boolean;
}

export interface VerbSpec {
  /** literal invocation token after `0` (or `topic:cmd` for contributed verbs) */
  name: string;
  /** one-line purpose, verbatim-faithful to §70.1 */
  purpose: string;
  args: VerbArg[];
  flags: VerbFlag[];
  register: Register;
  sideEffect: SideEffectClass;
  /** teaching verbs only */
  teaching?: { intent: true; destination: TeachingDestination; appendsJournal: boolean };
  /** spec requirement(s) this verb satisfies */
  fr: string[];
}

// ---------------------------------------------------------------------------
// The one-shot command base contract (cli-command.ts §33-95)
// ---------------------------------------------------------------------------

/** A machine-readable result every one-shot verb returns (FR-002). */
export interface VerbResult {
  ok: boolean;
  /** status-code exit (FR-002) — 0 on success. */
  exitCode: number;
  /** machine-readable payload (JSON/Markdown) so another agent can drive 0 (§70.3, FR-030). */
  output: unknown;
  /** the Git commit produced, if this verb wrote a reviewable diff. */
  commit?: string;
}

/** One ordered, append-only journal entry (the JSON form is teaching-journal.schema.json). */
export interface JournalEntry {
  /** strict order; 0 replay re-runs in this order (FR-020). */
  index: number;
  /** fact | correct | … | goal. */
  verb: string;
  /** the exact intent string the operator gave. */
  intent: string;
  /** ISO timestamp. */
  at: string;
  /** optional tag for `0 replay --since <tag>`. */
  tag?: string;
  /** resulting Git commit ref (provenance). */
  commit?: string;
  /** who taught it (provenance). */
  author?: string;
  /** true when the teaching triggers a mutation/capability — excluded from replay (FR-011). */
  sideEffecting?: boolean;
  /**
   * The REAL 40-char commit sha the journal ENTRY FILE (`.ever/journal/<n>-<slug>.json`) landed as its
   * OWN reviewable artifact (FR-004 / D2). Present only when the entry was written through the resolved
   * GitProvider (the shipped teaching path); absent for a disk-only append (a bare-store caller / test).
   * DISTINCT from `commit` (the teaching CONTENT diff): this is the commit that captured the entry itself.
   */
  journalCommit?: string;
}

/**
 * The teaching verbs whose intent triggers a real-world MUTATION / capability binding (a live data
 * source, a POST/tool call) rather than a pure, re-derivable fact/instruction edit. `0 replay`
 * re-runs the journal through the Agent to RECONSTRUCT taught behaviour, so a side-effecting entry
 * MUST NEVER be re-run — it stays on the origin (FR-011 / D7, replay.contract.ts SideEffectFilter).
 *
 * Today the sole capability-binding teaching verb is `connect` (binds a live data source → wiring +
 * a skill, FR-013): re-running it would re-bind the source. The pure teaching verbs (fact/correct/
 * forget/prefer/always/never/tone/learn) only project content/instructions and ARE replayable.
 *
 * This is the SINGLE SOURCE OF TRUTH the teaching base (base-command.teach) stamps `sideEffecting`
 * from and the replay filter (replayer.isExcluded) keys on — a new side-effecting verb is one entry.
 */
export const SIDE_EFFECTING_TEACHING_VERBS: ReadonlySet<string> = new Set<string>(["connect"]);

/**
 * True when a teaching `verb` triggers a mutation/capability (so its journal entry is stamped
 * `sideEffecting:true` and `0 replay` SKIPS it, FR-011). Keyed on {@link SIDE_EFFECTING_TEACHING_VERBS}.
 */
export function isSideEffectingVerb(verb: string): boolean {
  return SIDE_EFFECTING_TEACHING_VERBS.has(verb);
}

/** Budget every autonomous run MUST carry before it may start (§76.5; FR-017/NFR-004). */
export interface LoopBudget {
  evalBar: number;
  spendCeiling?: string;
  toolCallCeiling?: number;
  fileTouchCeiling?: number;
}

/** Why a bounded autonomous run stopped (data-model §5). A cap hit is traced, never silent. */
export type LoopStop = "eval-bar" | "budget" | "tool-calls" | "file-touch";
