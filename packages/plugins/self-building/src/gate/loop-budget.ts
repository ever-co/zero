/**
 * @ever-zero/plugin-self-building — the autonomous synthesis loop's budget ceiling (017 FR-017, G-1).
 *
 * The offline synthesis pass (`pipeline.runSynthesis`, the loop the kernel schedules and `0 synthesize`
 * drives) iterates over demand clusters, grounding/proposing/gating each and committing admitted
 * routes. Before this module the ONLY bounds on that loop were the faithfulness bars + review mode
 * (gate/autonomy.ts) — NOTHING capped how many tool calls (ground-check/propose/gate operations) or
 * file touches (committed route-manifest diffs) an autonomous run could rack up. A trajectory eval
 * case is bounded by a {@link TrajectoryBudget}'s tool-call / file-touch ceilings (017 FR-017); an
 * autonomous self-building run was NOT. That asymmetry is the gap this closes (spec-017 G-1 / T057).
 *
 * The ceiling is enforced through the ONE shared `@ever-zero/core` budget evaluator — the SAME code path
 * the CLI `0 loop` (apps/cli) and the trajectory harness (apps/e2e) use — so a synthesis over-spend is
 * judged IDENTICALLY to a trajectory over-spend on the shared `toolCalls` / `filesTouched` dimensions
 * (G-1). Adding a dimension is a single-row change here; the comparison itself is never re-implemented.
 *
 * Default-permissive + additive: with no ceiling wired the loop is UNCAPPED (an absent ceiling reads
 * as `Infinity`), so existing callers see no behavior change; only a configured ceiling halts a run.
 */

import {
  evaluateBudgetDimensions,
  failedBudgetDimensions,
  explainBudgetDimensions,
  type BudgetBreakdown,
  type BudgetDimensions,
} from '@ever-zero/core';

/**
 * The tool-call / file-touch ceilings that bound an autonomous synthesis run — the SAME two
 * dimensions the trajectory {@link TrajectoryBudget} and the CLI {@link LoopBudget} cap (G-1). Either
 * may be omitted; an omitted ceiling reads as `Infinity` ("uncapped on this dimension").
 */
export interface SynthesisLoopBudget {
  /** the max tool calls (ground-check/propose/gate operations) the run may consume. */
  readonly toolCallCeiling?: number;
  /** the max files (committed route-manifest diffs) the run may touch. */
  readonly fileTouchCeiling?: number;
}

/** The autonomous synthesis loop's recorded spend on the dimensions its budget can cap. */
export interface SynthesisLoopActuals {
  /** tool calls consumed so far (ground-check + propose + gate per processed cluster). */
  readonly toolCalls: number;
  /** files touched so far (one committed route-manifest diff per admitted route). */
  readonly filesTouched: number;
}

/** The two budget-dimension keys a synthesis loop is bounded on — a SUBSET of the trajectory set. */
export type SynthesisLoopDimension = 'toolCalls' | 'filesTouched';

/**
 * The loop's dimension table in the SHARED `@ever-zero/core` budget vocabulary, so a synthesis over-spend
 * and a trajectory over-spend gate through ONE evaluator (G-1; 017 FR-017). An absent ceiling reads as
 * `Infinity` — uncapped on that dimension. Labels MATCH the trajectory harness's so a blown ceiling
 * explains identically wherever it is reported.
 */
export const SYNTHESIS_LOOP_BUDGET_DIMENSIONS: BudgetDimensions<
  SynthesisLoopActuals,
  SynthesisLoopBudget,
  SynthesisLoopDimension
> = [
  {
    key: 'toolCalls',
    label: 'tool calls',
    actualOf: (a) => a.toolCalls,
    ceilingOf: (b) => b.toolCallCeiling ?? Number.POSITIVE_INFINITY,
  },
  {
    key: 'filesTouched',
    label: 'files touched',
    actualOf: (a) => a.filesTouched,
    ceilingOf: (b) => b.fileTouchCeiling ?? Number.POSITIVE_INFINITY,
  },
] as const;

/** Evaluate the loop's recorded spend against its ceiling through the SHARED core evaluator (G-1). */
export function evaluateSynthesisLoopBudget(
  actuals: SynthesisLoopActuals,
  budget: SynthesisLoopBudget,
): BudgetBreakdown<SynthesisLoopDimension> {
  return evaluateBudgetDimensions(actuals, budget, SYNTHESIS_LOOP_BUDGET_DIMENSIONS);
}

/**
 * The loop dimensions (if any) that exceeded their ceiling, in canonical order — the SAME shape the
 * trajectory harness reports (G-1). Empty ⇒ within budget. `toolCalls` is checked before
 * `filesTouched`, so a run that blows both is halted naming the tool-call ceiling first.
 */
export function failedSynthesisLoopDimensions(
  actuals: SynthesisLoopActuals,
  budget: SynthesisLoopBudget,
): SynthesisLoopDimension[] {
  return failedBudgetDimensions(evaluateSynthesisLoopBudget(actuals, budget), SYNTHESIS_LOOP_BUDGET_DIMENSIONS);
}

/** True iff a ceiling is actually configured (an all-`undefined` budget never halts — uncapped). */
export function hasSynthesisLoopCeiling(budget: SynthesisLoopBudget | undefined): budget is SynthesisLoopBudget {
  return (
    budget !== undefined &&
    (budget.toolCallCeiling !== undefined || budget.fileTouchCeiling !== undefined)
  );
}

/** A one-line explanation of a synthesis-loop overrun (empty when within budget) — shared formatting. */
export function explainSynthesisLoopBudget(
  actuals: SynthesisLoopActuals,
  budget: SynthesisLoopBudget,
): string {
  return explainBudgetDimensions(evaluateSynthesisLoopBudget(actuals, budget), SYNTHESIS_LOOP_BUDGET_DIMENSIONS);
}

/** Thrown/raised when an autonomous synthesis run is HALTED for blowing a budget ceiling (FR-017). */
export interface SynthesisLoopHalt {
  /** the dimension that ended the run (the first blown, canonical order). */
  readonly stoppedBy: SynthesisLoopDimension;
  /** the recorded spend at the halt. */
  readonly actuals: SynthesisLoopActuals;
  /** a one-line, human-readable explanation of the overrun (the SHARED formatting). */
  readonly reason: string;
}
