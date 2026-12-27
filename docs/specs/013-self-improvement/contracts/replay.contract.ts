/**
 * Contract: the `0 replay` CLI surface + the Replayer / SideEffectFilter interfaces.
 *
 * Feature: 013-self-improvement
 * Traces: design §38.1 (teaching is replayable history; education portable across models),
 *         §38.2 Table 31 (`0 replay [--since <tag>]`), §15.2 (full provenance → exact replay),
 *         Constitution §2 (the model is a swappable field; replay re-runs intents through the Agent),
 *         §5 (replay keeps content grounded), §10 (reviewed/gated; replay reports, never auto-adopts).
 *
 * DESIGN SKETCH, not the shipped module. Defines the surfaces (FR-006–011); the implementation
 * lives in `packages/runtime/src/improve/replay/` and `apps/cli/src/commands/replay.ts`.
 *
 * AS-BUILT (added during the docs↔code alignment pass — additive; this sketch is retained):
 *   The shipped replay lives ENTIRELY in `apps/cli/src/commands/replay.ts` (there is no
 *   `packages/runtime/src/improve/replay/` tree — research.md D15). That file ships `EvalScore`,
 *   `ReplayTarget`, `ReplayRun` (matching the shapes below), `isExcluded(entry)` (the SideEffectFilter,
 *   keying on `entry.sideEffecting === true`), and `applySince(entries, since)` (the `--since`
 *   resolver: numeric ⇒ `e.index > Number(since)`, else match an entry `tag`). The `Replayer` re-run-
 *   through-Agent + golden-eval collection is `TODO(M2)` — `evalScores` is `[]` and `promoted` is
 *   always `false` today (research.md G2). The COMPLEMENTARY trace replay (NFR-007, byte-exact
 *   reproduction from a generation trace) ships in `packages/runtime/src/trace/replay.ts`
 *   (`isReplayable`/`replayDrift` over the data/model/kit triple) — distinct from this journal replay.
 */

import type { JournalEntry, TeachingJournal } from './journal-entry.schema';

/** A golden-eval result reported for a reconstructed behaviour (FR-009). */
export interface EvalScore {
  scenario: string;
  /** 0..1 golden / faithfulness score. */
  score: number;
  baseline?: number;
}

/** The triple a replay reconstructs onto (FR-007/010). Omitted fields = current config. */
export interface ReplayTarget {
  model?: string; // FR-007: --model <new-model>
  kit?: string;   // FR-007: --kit (RenderEngine swap)
  forkRepo?: string; // FR-010: replay onto a forked data repo
}

/* -------------------------------------------------------------------------- */
/* `0 replay` CLI surface — oclif verb (§38.2 Table 31)                         */
/* -------------------------------------------------------------------------- */

/**
 *   0 replay [--since <tag>] [--model <m>] [--kit <k>] [--fork <repo>]
 *
 * Re-runs the journalled intents in original order over the chosen target,
 * reconstructs learned behaviour, and reports golden-eval scores.
 * It NEVER auto-promotes (D6) and NEVER re-runs side-effecting actions (FR-011).
 */
export interface ReplayCommandFlags {
  /** Re-apply only entries recorded after this Git tag OR journal ordinal (FR-008, D5). */
  since?: string;
  model?: string; // FR-007
  kit?: string;   // FR-007
  fork?: string;  // FR-010
}

/** The result of a replay run (FR-006–011). Reports; the owner decides to adopt (spec 2/3). */
export interface ReplayRun {
  target: ReplayTarget;
  since?: string;
  /** Entries actually re-applied, in order. */
  appliedOrdinals: number[];
  /** Entries skipped because side-effecting (FR-011 / D7) — never re-run. */
  skippedSideEffecting: number[];
  /** Golden-eval scores for the reconstructed behaviour (FR-009). */
  evalScores: EvalScore[];
  /** Replay reconstructs + reports; adoption is a separate gated step (D6, FR-024/025). */
  promoted: false;
  startedAt: string;
  finishedAt: string;
}

/* -------------------------------------------------------------------------- */
/* Provider seams                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Decides which entries replay may re-apply (FR-011 / D7).
 * A side-effecting action (mutation/POST, capability/tool call) is never re-run.
 */
export interface SideEffectFilter {
  /** True ⇒ the entry is excluded from replay and stays on the origin. */
  isExcluded(entry: JournalEntry): boolean;
}

/**
 * The replay engine (FR-006–011). Re-runs the ordered journal through the Agent
 * (the model behind AgentProvider — constitution §2) to reconstruct learned behaviour,
 * then reports golden-eval scores. Determinism: the same journal over the same target
 * yields the same resolved end state (NFR-007, D4 — last-writer-wins per fact).
 */
export interface Replayer {
  /**
   * @param journal  the ordered teaching history (read-only).
   * @param target   model/kit/fork to reconstruct onto.
   * @param opts.since  restrict to entries after a tag/ordinal (FR-008).
   * @returns a ReplayRun with eval scores; never auto-promotes (D6).
   */
  replay(
    journal: TeachingJournal,
    target: ReplayTarget,
    opts?: { since?: string },
  ): Promise<ReplayRun>;
}

/* Invariants asserted by tests (see plan.md Gate F):
 *  - replay(journal, T) twice ⇒ identical resolved end state (NFR-007).
 *  - replay over model A vs model B ⇒ same applied set, possibly different evalScores (FR-007/009).
 *  - a sideEffecting entry is in skippedSideEffecting, never appliedOrdinals (FR-011).
 *  - a corrected fact (later entry) supersedes the earlier one in the end state (D4).
 *  - run.promoted === false always (D6).
 */
