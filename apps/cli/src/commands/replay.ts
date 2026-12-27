/**
 * `0 replay [--since <tag>] [--model <m>] [--kit <k>] [--fork <repo>]` — re-run the teaching
 * journal over the current model + kit (FR-020; §38.2, §15.2; replay.contract.ts).
 *
 * Re-runs the journalled intents IN ORIGINAL ORDER over the chosen target, reconstructs learned
 * behaviour, and reports golden-eval scores. It NEVER auto-promotes (D6) and NEVER re-runs
 * side-effecting actions (FR-011) — those entries are reported as skipped.
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, JournalEntry } from "../contracts.js";
import { replayEntries, isExcluded, type EvalScore, type ReplayTarget } from "../replayer.js";

// Re-export the replay contract types/helpers so existing importers of this module are unaffected
// (the re-run logic now lives in ../replayer.ts; these names resolve there).
export { isExcluded };
export type { EvalScore, ReplayTarget };

/** The result of a replay run (replay.contract.ts ReplayRun). */
export interface ReplayRun {
  target: ReplayTarget;
  since?: string;
  appliedOrdinals: number[];
  skippedSideEffecting: number[];
  evalScores: EvalScore[];
  /** Replay reconstructs + reports; adoption is a separate gated step (D6). */
  promoted: false;
  startedAt: string;
  finishedAt: string;
}

/** Restrict to entries after a tag OR journal ordinal (FR-008, D5). */
function applySince(entries: JournalEntry[], since: string | undefined): JournalEntry[] {
  if (since === undefined) return entries;
  const asOrdinal = Number(since);
  if (Number.isInteger(asOrdinal)) return entries.filter((e) => e.index > asOrdinal);
  // A tag references the entry it was placed after; entries carry an optional `tag`.
  const idx = entries.findIndex((e) => e.tag === since);
  return idx < 0 ? entries : entries.slice(idx + 1);
}

export default class Replay extends EverCommand {
  static override summary = "Re-run the teaching journal over the current model + kit.";
  static override description =
    "Re-runs the journalled intents IN ORIGINAL ORDER over the chosen target, reconstructs learned " +
    "behaviour, and reports golden-eval scores. It NEVER auto-promotes and NEVER re-runs " +
    "side-effecting entries — those are reported as skipped (FR-011, FR-020). `--since` accepts a " +
    "tag or a journal ordinal.";
  static override examples = [
    "0 replay                       # re-run the full journal on the current target",
    "0 replay --since 12            # re-run only entries after ordinal 12",
    "0 replay --model gpt-5 --kit shadcn",
  ];
  static override flags = {
    since: Flags.string({ description: "re-apply only entries after this tag or ordinal" }),
    model: Flags.string({ description: "replay onto a different model" }),
    kit: Flags.string({ description: "replay onto a different render kit" }),
    fork: Flags.string({ description: "replay onto a forked data repo" }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Replay);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    if (ctx.agent === null) {
      return this.fail({ error: "no-agent", hint: "replay re-runs intents through the Agent (Principle 8)" }, 2);
    }

    const startedAt = new Date().toISOString();
    const all = await ctx.journal.list();
    const selected = applySince(all, flags.since);
    const appliedEntries: JournalEntry[] = [];
    const skipped: number[] = [];
    for (const entry of selected) {
      if (isExcluded(entry)) skipped.push(entry.index);
      else appliedEntries.push(entry);
    }

    const target: ReplayTarget = {};
    if (flags.model !== undefined) target.model = flags.model;
    if (flags.kit !== undefined) target.kit = flags.kit;
    if (flags.fork !== undefined) target.forkRepo = flags.fork;

    // RE-EXECUTE each applied (non-side-effecting) intent IN ORDER through the resolved Agent onto
    // `target`, reconstruct the learned behaviour, and collect a REAL golden-eval score per entry
    // (no longer an empty list). Determinism: the offline provider is pure + seeded, so the same
    // journal over the same target yields the same scores (NFR-007). Replay NEVER auto-promotes (D6).
    const replayed = await replayEntries(ctx.agent, appliedEntries, target);

    const run: ReplayRun = {
      target,
      ...(flags.since !== undefined ? { since: flags.since } : {}),
      appliedOrdinals: replayed.map((r) => r.ordinal),
      skippedSideEffecting: skipped,
      evalScores: replayed.map((r) => r.score),
      promoted: false,
      startedAt,
      finishedAt: new Date().toISOString(),
    };
    return this.ok(run);
  }
}
