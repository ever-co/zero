/**
 * Contract: the EverCommand base every `0` verb extends.
 *
 * Encodes the load-bearing guarantees of the verb register (§70.3) and the teaching-verb
 * properties (§38.1) as a typed base, so a verb cannot be authored that violates them:
 *   - a one-shot verb prints machine-readable output, exits with a status code, and NEVER
 *     opens an interactive prompt (spec FR-002; §70.3 lines 4690–4695);
 *   - a teaching verb submits an INTENT to the AgentProvider (never a CRUD field write),
 *     proposes a reviewable diff, and appends exactly one ordered journal entry
 *     (spec FR-010/FR-011/FR-016; §38.1);
 *   - `0 why` is read-only by construction — its command opens no write path
 *     (spec FR-015/NFR-006; §70.5 line 4776);
 *   - `0 loop`/`0 goal` cannot start without a LoopBudget; a cap hit is a traced event
 *     (spec NFR-004; §76.5).
 *
 * This is a CONTRACT (interfaces only). The kernel, GitProvider, AgentProvider, and runtime
 * are typed dependencies, not implemented here.
 *
 * SHIPPED-STATE NOTE (v2 / apps/cli/src/base-command.ts + kernel-bridge.ts). The as-built base
 * realizes these guarantees through a slightly richer surface than the minimal contract below; the
 * additions are ADDITIVE seams, not contract changes:
 *   - `EverCommand` is an abstract oclif `Command` whose subclasses implement `oneShot(ctx)`; the
 *     base assembles the context, prints the JSON result, and maps the status code to a process exit.
 *   - `protected requiresBoot = true` — an additive capability guard: read-only diagnostics
 *     (`validate`, `memory`, `init`, `check`, `status`, `config`) set `requiresBoot = false` so they
 *     run WITHOUT booting the kernel/AgentProvider (cheaper, and no provider needed).
 *   - A `--profile <name>` flag is honored by ANY verb (read from raw argv in the base): a
 *     declarative overlay applied on top of `ever.yml` at context-build time, secrets stay by name.
 *   - The shipped `CommandContext` (kernel-bridge) carries more than the minimal sockets here:
 *     `repo` (RepoContext), `resolved` (the boot result | null), `journal` (the store), `config`
 *     (effective ever.yml), `profile` (applied overlay | null), and a machine-readable `log(line)`;
 *     `agent` is NULLABLE (null outside an Ever Zero repo / before boot / when no provider is selected).
 *   - The shipped `JournalEntry` adds an optional `sideEffecting?: boolean` flag (see below).
 */

import type { TeachingDestination } from "./command-surface";

/** One ordered, append-only journal entry (the JSON form is teaching-journal.schema.json). */
export interface JournalEntry {
  index: number;        // strict order; 0 replay re-runs in this order (FR-020)
  verb: string;         // fact | correct | … | goal
  intent: string;       // the exact intent string the operator gave
  at: string;           // ISO timestamp
  tag?: string;         // optional tag for 0 replay --since <tag>
  commit?: string;      // resulting Git commit ref
  author?: string;      // who taught it (provenance)
  /** [v2 SHIPPED] true when the teaching triggers a mutation/capability — EXCLUDED from replay
   *  re-runs (FR-024; replay reports such entries as skipped, never re-executes side effects). */
  sideEffecting?: boolean;
}

/** A machine-readable result every one-shot verb returns (FR-002). */
export interface VerbResult {
  ok: boolean;
  exitCode: number;            // status-code exit (FR-002) — 0 on success
  /** machine-readable payload (JSON/Markdown) so another agent can drive 0 (§70.3, FR-030) */
  output: unknown;
  /** the Git commit produced, if this verb wrote a reviewable diff */
  commit?: string;
}

/** Sockets a command resolves through the kernel — never instantiated directly. */
export interface CommandContext {
  cwd: string;
  /** true iff ever.yml + .ever/ are present here (gates non-scaffold verbs) */
  isEverRepo: boolean;
  agent: AgentProviderRef;     // every teaching/loop/why intent goes through this (Principle 8)
  git: GitProviderRef;         // journal + ever.yml writes — never a shelled-out git
  deploy: DeployTargetRef;     // deploy/promote/rollback/alias/inspect/logs/link pass through
  secrets: SecretsProviderRef; // env/connect reference secrets BY NAME (Principle 9)
}

/** The base every verb extends. `run` is the one-shot body. */
export interface EverCommand {
  readonly name: string;
  readonly opensPrompt: false; // INVARIANT: a verb never opens an interactive prompt (FR-002)
  run(argv: string[], ctx: CommandContext): Promise<VerbResult>;
}

/**
 * Teaching verbs extend this. The base enforces intent-not-CRUD and append-on-teach.
 * `submitIntent` is the ONLY way a teaching verb mutates the repo: it hands the intent to the
 * model, which proposes the diff. There is no `writeField(path, value)` on this surface.
 */
export interface TeachingCommand extends EverCommand {
  readonly declaredDestination: TeachingDestination;
  /** submit the operator's intent to the model; returns the reviewable diff the model proposes */
  submitIntent(intent: string, ctx: CommandContext): Promise<{ commit: string; diff: string }>;
  /** append exactly one ordered entry to .ever/journal/ AFTER the diff lands (FR-016) */
  appendJournal(entry: Omit<JournalEntry, "index">, ctx: CommandContext): Promise<JournalEntry>;
}

/**
 * `0 why` (and the v2 `0 validate`) is read-only by construction: it implements EverCommand but is
 * statically barred from the write sockets. The type makes the violation un-writable.
 *
 * SHIPPED-STATE NOTE (v2): the as-built `why`/`validate` extend the ordinary `EverCommand`
 * (`oneShot(ctx)`) and enforce read-only BY CONSTRUCTION at the body level — they open NO write
 * path (`why` never resolves the GitProvider/secrets sockets; `validate` returns `mutated: false`
 * and `requiresBoot = false`). They do NOT take the `Omit<..., "git" | "secrets">` context shape
 * shown here; the static-omission form below is the contract's stricter ideal, which the shipped
 * code satisfies behaviorally (zero repo writes, no journal append) rather than by the Omit type.
 * Treat the Omit signature as the contract intent; the body-level invariant is the shipped reality.
 */
export interface ReadOnlyCommand extends EverCommand {
  run(argv: string[], ctx: Omit<CommandContext, "git" | "secrets">): Promise<VerbResult>;
  // no submitIntent, no appendJournal, no commit — provenance is explained, never changed
}

/** Budget every autonomous run MUST carry before it may start (§76.5; FR-017/NFR-004). */
export interface LoopBudget {
  evalBar: number;
  spendCeiling?: string;
  toolCallCeiling?: number;
  fileTouchCeiling?: number;
}

export interface AutonomousCommand extends EverCommand {
  /** start refuses unless a LoopBudget is supplied; the runtime enforces the ceilings */
  start(goal: string, budget: LoopBudget, ctx: CommandContext): Promise<VerbResult>;
  // a cap hit MUST be a traced event surfaced in VerbResult.output, never a silent stop
}

// Typed provider refs (owned by @ever-zero/core / resolved by @ever-zero/kernel — types only here).
export type AgentProviderRef = { readonly __ref: "AgentProvider" };
export type GitProviderRef = { readonly __ref: "GitProvider" };
export type DeployTargetRef = { readonly __ref: "DeployTarget" };
export type SecretsProviderRef = { readonly __ref: "SecretsProvider" };

/*
 * NOTE on imports: `TeachingDestination` is defined alongside the verb catalog
 * (command-surface.ts); in the built package these live in `@ever-zero/core` / `apps/cli/src`.
 * The cross-import here is illustrative of the contract shape, not a build dependency edge.
 */
