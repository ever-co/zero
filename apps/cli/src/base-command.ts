/**
 * base-command — the EverCommand base every `0` verb extends (cli-command.ts §54-95).
 *
 * Encodes the load-bearing guarantees of the verb register (§70.3):
 *   - a one-shot verb prints MACHINE-READABLE output, exits with a STATUS CODE, and NEVER opens
 *     an interactive prompt (FR-002);
 *   - a teaching verb submits an INTENT to the AgentProvider (never a CRUD field write), proposes
 *     a reviewable diff, and appends exactly one ordered journal entry (FR-010/011/016);
 *   - `0 why` is read-only by construction.
 *
 * Built on oclif v4 `@oclif/core` `Command`. We keep the vendor surface minimal: each verb class
 * implements `oneShot(...)` and the base turns its `VerbResult` into machine output + exit code.
 */

import { Command } from "@oclif/core";
import type { VerbResult, JournalEntry, TeachingDestination } from "./contracts.js";
import { isSideEffectingVerb } from "./contracts.js";
import { makeContext, type CommandContext } from "./kernel-bridge.js";
import { TeachingJournalStore } from "./journal.js";
import { resolveAuthor } from "./author.js";
import { projectTeaching } from "./projection.js";

/**
 * The base for every one-shot verb. Subclasses implement `oneShot(ctx)`; the base assembles the
 * `CommandContext`, prints the machine-readable result, and exits with the status code.
 *
 * INVARIANT (FR-002): the base never opens an interactive prompt. There is no `prompt()` here.
 */
export abstract class EverCommand extends Command {
  /** A one-shot verb NEVER opens an interactive prompt (FR-002). */
  readonly opensPrompt = false as const;

  /** Whether this verb needs the kernel booted (read-only diagnostics can skip it). */
  protected requiresBoot = true;

  /** Subclasses implement the one-shot body and return a machine-readable result. */
  protected abstract oneShot(ctx: CommandContext): Promise<VerbResult>;

  /** oclif entry. Builds the context, runs the one-shot body, emits machine output + exit code. */
  async run(): Promise<void> {
    // `--profile <name>` is honored by ANY verb (T041, FR-021): a declarative overlay over ever.yml,
    // resolved in makeContext. We read it from argv so subclasses need not redeclare the flag.
    const profile = readProfileFlag(this.argv);
    const ctx = await makeContext({
      cwd: process.cwd(),
      skipBoot: !this.requiresBoot,
      ...(profile !== undefined ? { profile } : {}),
    });
    const result = await this.oneShot(ctx);
    this.emit(result);
    if (!result.ok || result.exitCode !== 0) {
      // Status-code exit (FR-002). oclif maps a thrown ExitError to process exit.
      this.exit(result.exitCode === 0 ? 1 : result.exitCode);
    }
  }

  /** Print machine-readable output (JSON line) so another agent can drive `0` (§70.3, FR-030). */
  protected emit(result: VerbResult): void {
    this.log(JSON.stringify(result));
  }

  /** Build a success result. */
  protected ok(output: unknown, commit?: string): VerbResult {
    return commit === undefined
      ? { ok: true, exitCode: 0, output }
      : { ok: true, exitCode: 0, output, commit };
  }

  /** Build a failure result with a non-zero exit code. */
  protected fail(output: unknown, exitCode = 1): VerbResult {
    return { ok: false, exitCode, output };
  }
}

/** Read a `--profile <name>` / `--profile=<name>` flag from raw argv (honored by any verb, FR-021). */
function readProfileFlag(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--profile") return argv[i + 1];
    if (token.startsWith("--profile=")) return token.slice("--profile=".length);
  }
  return undefined;
}

/** The reviewable diff the model proposes for a teaching intent (with provenance). */
export interface ProposedDiff {
  /** The REAL Git commit sha the projected diff landed as (40-char hex; never a placeholder). */
  commit: string;
  /** The REAL unified file diff the commit introduced. */
  diff: string;
  /** The repo-relative paths the projection wrote (so callers/tests can assert real writes). */
  files: string[];
  /** The ISO timestamp stamped into the projected sections + the journal entry (shared provenance). */
  at: string;
}

/**
 * Mixin helpers for teaching verbs. The ONLY way a teaching verb mutates the repo is by handing
 * its intent to the model (`submitIntent`), which proposes the diff — there is no
 * `writeField(path, value)` on this surface (NFR-002).
 */
export abstract class TeachingEverCommand extends EverCommand {
  /** Where this teaching verb's result is declared to land (§38.1 Table 30). */
  protected abstract readonly declaredDestination: TeachingDestination;
  /** The teaching verb name recorded in the journal. */
  protected abstract readonly verbName: string;
  /** Whether this teaching verb appends a journal entry (every one except `why`). */
  protected appendsJournal = true;

  /**
   * Whether THIS verb's teaching triggers a real-world mutation / capability binding (FR-011 / D7).
   * Defaults from the {@link SIDE_EFFECTING_TEACHING_VERBS} registry keyed on {@link verbName} (so
   * `connect` ⇒ true, the pure fact/instruction verbs ⇒ false). The journal entry is stamped from
   * this value; `0 replay` SKIPS an entry whose `sideEffecting` is true — it stays on the origin and
   * is never re-run. A subclass whose side-effect class is dynamic may override this getter.
   */
  protected get sideEffecting(): boolean {
    return isSideEffectingVerb(this.verbName);
  }

  /**
   * Submit the operator's intent to the model and PROJECT the model's resolved Output into the data
   * repo, committing it as ONE reviewable diff through the resolved Git data-plane. This is the only
   * mutation path (intent-not-CRUD, §38.1; NFR-002) — the model decides WHAT, the deterministic
   * projection + GitProvider decide WHERE and commit it.
   *
   * Flow (FR-010–FR-014, FR-016, FR-019):
   *   1. submit the structured intent to the AgentProvider → a typed {@link Output} (never markup);
   *   2. project that Output to the destination's file(s) (content/instructions/skills/ever/goal);
   *   3. commit the projected files through the Git data-plane (local default = `@ever-zero/git-generic`
   *      isomorphic-git, creds-free) → a REAL commit sha + a REAL file diff.
   *
   * Returns the real commit sha, the real diff, the paths written, and the shared `at` timestamp the
   * caller stamps onto the journal entry so the commit + journal share provenance.
   */
  protected async submitIntent(intent: string, ctx: CommandContext): Promise<ProposedDiff> {
    if (ctx.agent === null) {
      throw new Error(
        `No AgentProvider resolved — '0 ${this.verbName}' needs a model. Run '0 add <provider>' (Principle 8).`,
      );
    }
    const at = new Date().toISOString();
    const output = await ctx.agent.generate({
      intent: { verb: this.verbName, text: intent, destination: this.declaredDestination },
    });

    // Deterministically project the model's Output to the file(s) its destination declares.
    const projected = projectTeaching(this.declaredDestination, this.verbName, intent, output, at);

    // A read-only / `none` destination projects nothing — there is no diff and no commit to make.
    if (projected.length === 0) {
      return { commit: "", diff: "", files: [], at };
    }

    // Commit the projected files as ONE reviewable, reversible unit through the Git data-plane.
    const message = `${this.verbName}: ${intent}`;
    const { commit, diff } = await ctx.git.commitProjection(projected, message, {
      name: resolveAuthor(),
      email: `${resolveAuthor()}@ever-zero.local`,
    });
    return { commit, diff, files: projected.map((f) => f.path), at };
  }

  /**
   * Append exactly one ordered entry to `.ever/journal/` AFTER the content diff lands (FR-016), and
   * commit the entry FILE itself as its OWN reviewable Git artifact through the resolved data-plane
   * (FR-004 / D2) so `git log --oneline .ever/journal/` shows one commit per teaching and the file
   * never lands dirty in the working tree. The committer is the SAME `ctx.git` the content diff rode;
   * a test/host that injects a bare `ctx.journal` store without a git seam degrades to a disk-only
   * write (additive — the on-disk artifact is already the committed shape).
   */
  protected async appendJournal(
    ctx: CommandContext,
    entry: Omit<JournalEntry, "index">,
  ): Promise<JournalEntry> {
    const store = ctx.journal ?? new TeachingJournalStore(ctx.cwd);
    return store.append(entry, ctx.git ?? undefined);
  }

  /**
   * The shared teaching-verb body: submit the intent, append the journal entry, return a result.
   * Subclasses call this from `oneShot` with the operator's text.
   */
  protected async teach(intent: string, ctx: CommandContext): Promise<VerbResult> {
    if (!ctx.isEverRepo) {
      return this.fail(
        { error: "not-an-ever-repo", hint: "run `0 init` first (Clarification 1)" },
        2,
      );
    }
    const { commit, diff, files, at } = await this.submitIntent(intent, ctx);
    let journalEntry: JournalEntry | undefined;
    if (this.appendsJournal) {
      // The journal entry is appended AFTER the diff lands (FR-016) and shares the commit's `at`
      // timestamp + the REAL commit sha (provenance: the entry points at the commit it produced).
      // `sideEffecting` is stamped from the verb registry (NOT hardcoded false): a capability-binding
      // verb like `connect` is flagged TRUE so `0 replay` SKIPS it (FR-011 / D7) — a pure fact/
      // instruction verb is flagged FALSE and IS replayable. Subclasses may override
      // {@link sideEffecting} when a verb's side-effect class is dynamic.
      journalEntry = await this.appendJournal(ctx, {
        verb: this.verbName,
        intent,
        at,
        commit,
        author: resolveAuthor(),
        sideEffecting: this.sideEffecting,
      });
    }
    return this.ok(
      {
        verb: this.verbName,
        destination: this.declaredDestination,
        diff,
        files,
        journal: journalEntry
          ? {
              index: journalEntry.index,
              // The entry file's OWN commit sha (FR-004) — present when it was committed through ctx.git.
              ...(journalEntry.journalCommit !== undefined
                ? { commit: journalEntry.journalCommit }
                : {}),
            }
          : null,
      },
      commit,
    );
  }
}
