/**
 * @ever-zero/e2e — per-task budget ceilings (FR-010/012).
 *
 * Compares recorded {@link TrajectoryActuals} against a {@link TrajectoryBudget}. A run that blows
 * ANY ceiling fails the budget gate even if the page would pass render-eval (§76.1, FR-009). The
 * `filesTouched` actual is a list of paths; its COUNT is what the ceiling bounds.
 *
 * The four dimensions are described ONCE in {@link BUDGET_DIMENSIONS} so the breakdown, the
 * all-pass roll-up, and any caller that wants to enumerate or render the dimensions stay in lock-step
 * (DRY): adding a future ceiling is a single-row change, not four parallel edits.
 *
 * G-1 / FR-017: the COMPARISON + roll-up + explanation are NOT re-implemented here — they are the ONE
 * shared `@ever-zero/core` budget evaluator the CLI autonomous loop also consumes, so an `ever e2e` budget
 * overrun and a `0 loop` overrun on the shared dimensions are judged identically. This module only
 * supplies the trajectory dimension TABLE (its four keys + how to read them off `TrajectoryActuals`);
 * the public surface below is unchanged (thin adapters over the core functions).
 */

import {
  evaluateBudgetDimensions,
  budgetDimensionsPass,
  failedBudgetDimensions,
  explainBudgetDimensions,
  withinBudgetDimensions,
  type BudgetDimensions,
  type BudgetLine as CoreBudgetLine,
} from "@ever-zero/core";
import type { TrajectoryActuals, TrajectoryBudget } from "./schemas.js";

/** The four budget dimensions, each reported as a pass/fail with its actual and ceiling. */
export interface BudgetBreakdown {
  toolCalls: BudgetLine;
  filesTouched: BudgetLine;
  turns: BudgetLine;
  wallMs: BudgetLine;
}

/** One budget dimension's verdict (the shared `@ever-zero/core` line shape). */
export type BudgetLine = CoreBudgetLine;

/**
 * The stable keys of {@link BudgetBreakdown} — exactly the dimensions a run is gated on. Useful for
 * iterating dimensions generically (rendering a CI table, listing failures) without re-typing the
 * four names. Adding a dimension here keeps {@link evaluateBudget}/{@link budgetPass} aligned.
 */
export type BudgetDimension = keyof BudgetBreakdown;

/**
 * The single source of truth describing each budget dimension: a stable key, a human-facing label,
 * how to read the ACTUAL value off {@link TrajectoryActuals} (the `filesTouched` reader returns the
 * list LENGTH — the ceiling bounds the count, not the paths), and how to read the CEILING off the
 * {@link TrajectoryBudget}. This is the trajectory half of the SHARED budget vocabulary (G-1): the
 * loop supplies its own two-dimension table against the SAME `@ever-zero/core` evaluator. The breakdown
 * and the all-pass roll-up are both derived from this table, so the dimension set is defined once.
 */
export const BUDGET_DIMENSIONS: BudgetDimensions<TrajectoryActuals, TrajectoryBudget, BudgetDimension> = [
  { key: "toolCalls", label: "tool calls", actualOf: (a) => a.toolCalls, ceilingOf: (b) => b.toolCalls },
  {
    key: "filesTouched",
    label: "files touched",
    actualOf: (a) => a.filesTouched.length,
    ceilingOf: (b) => b.filesTouched,
  },
  { key: "turns", label: "turns", actualOf: (a) => a.turns, ceilingOf: (b) => b.turns },
  { key: "wallMs", label: "wall-clock ms", actualOf: (a) => a.wallMs, ceilingOf: (b) => b.wallMs },
] as const;

/**
 * Produce a per-dimension breakdown of actuals vs ceilings. Each line is `actual <= ceiling`.
 * `filesTouched` is bounded by the LENGTH of the touched-paths list. Delegates to the SHARED
 * `@ever-zero/core` evaluator over {@link BUDGET_DIMENSIONS}, so the returned object always carries exactly
 * the four gated dimensions and stays aligned with {@link budgetPass}.
 */
export function evaluateBudget(
  actuals: TrajectoryActuals,
  budget: TrajectoryBudget,
): BudgetBreakdown {
  // The shared evaluator returns `Record<BudgetDimension, BudgetLine>`, which is exactly the
  // (mutable) `BudgetBreakdown` shape — the cast only drops the `Readonly` the core helper applies.
  return evaluateBudgetDimensions(actuals, budget, BUDGET_DIMENSIONS) as BudgetBreakdown;
}

/** `budgetPass` = every dimension within its ceiling (FR-012). */
export function budgetPass(breakdown: BudgetBreakdown): boolean {
  return budgetDimensionsPass(breakdown, BUDGET_DIMENSIONS);
}

/** Convenience: actuals + budget → boolean budget verdict. */
export function withinBudget(
  actuals: TrajectoryActuals,
  budget: TrajectoryBudget,
): boolean {
  return withinBudgetDimensions(actuals, budget, BUDGET_DIMENSIONS);
}

/**
 * The dimensions (if any) that exceeded their ceiling, in the canonical {@link BUDGET_DIMENSIONS}
 * order. Empty ⇒ the run is within budget. Lets a caller (CLI renderer, CI annotation) report
 * EXACTLY which ceilings blew without re-deriving the comparison — `budgetPass(b)` is equivalent to
 * `failedDimensions(b).length === 0`. The SAME shared function the loop's `failedLoopDimensions` uses.
 */
export function failedDimensions(breakdown: BudgetBreakdown): BudgetDimension[] {
  return failedBudgetDimensions(breakdown, BUDGET_DIMENSIONS);
}

/**
 * A one-line, human-readable explanation of a budget failure, e.g.
 * `"budget exceeded: tool calls 13 > 12, files touched 5 > 4"`. Returns an empty string when the run
 * is within budget. Purely derived from the breakdown — never throws, never mutates.
 */
export function explainBudget(breakdown: BudgetBreakdown): string {
  return explainBudgetDimensions(breakdown, BUDGET_DIMENSIONS);
}
