/**
 * loop-budget — parse + validate the LoopBudget that bounds `0 loop` / `0 goal` (§76.5; NFR-004).
 *
 * An autonomous run MUST refuse to start without an eval bar + a budget. The CLI wires and
 * surfaces the caps; the runtime (feature 003/013) enforces the ceilings. A cap hit is a TRACED
 * event, never a silent stop.
 */

import {
  evaluateBudgetDimensions,
  failedBudgetDimensions,
  explainBudgetDimensions,
  type BudgetBreakdown,
  type BudgetDimensions,
} from "@ever-zero/core";
import type { LoopBudget } from "./contracts.js";

/**
 * The autonomous loop's recorded spend on the dimensions a {@link LoopBudget} can cap: tool calls
 * (one `generate()` per iteration) and file touches (one proposed target per iteration). These are
 * the loop's half of the SHARED budget dimensions the trajectory harness also gates on (G-1), so an
 * over-spend here is judged by the EXACT same evaluator and produces IDENTICAL `failedDimensions`.
 */
export interface LoopActuals {
  /** tool calls consumed so far (one per loop iteration). */
  readonly toolCalls: number;
  /** files touched so far (one proposed target per loop iteration). */
  readonly filesTouched: number;
}

/** The two budget-dimension keys a loop is bounded on — a SUBSET of the trajectory dimensions. */
export type LoopBudgetDimension = "toolCalls" | "filesTouched";

/**
 * The loop's dimension table, expressed in the SHARED `@ever-zero/core` budget vocabulary so `0 loop` and
 * a trajectory case enforce ceilings through ONE evaluator (G-1; FR-017). An absent ceiling reads as
 * `Infinity` ("uncapped on this dimension"), so a loop capped only on tool-calls never fails on
 * file-touches — exactly the prior ad-hoc behaviour, now derived from the same source of truth. The
 * labels MATCH the trajectory harness's labels so a blown ceiling explains identically in both.
 */
export const LOOP_BUDGET_DIMENSIONS: BudgetDimensions<LoopActuals, LoopBudget, LoopBudgetDimension> = [
  {
    key: "toolCalls",
    label: "tool calls",
    actualOf: (a) => a.toolCalls,
    ceilingOf: (b) => b.toolCallCeiling ?? Number.POSITIVE_INFINITY,
  },
  {
    key: "filesTouched",
    label: "files touched",
    actualOf: (a) => a.filesTouched,
    ceilingOf: (b) => b.fileTouchCeiling ?? Number.POSITIVE_INFINITY,
  },
] as const;

/** Evaluate the loop's recorded spend against its budget through the SHARED core evaluator (G-1). */
export function evaluateLoopBudget(
  actuals: LoopActuals,
  budget: LoopBudget,
): BudgetBreakdown<LoopBudgetDimension> {
  return evaluateBudgetDimensions(actuals, budget, LOOP_BUDGET_DIMENSIONS);
}

/**
 * The loop dimensions (if any) that exceeded their ceiling, in canonical order — the SAME shape the
 * trajectory harness reports, so a `0 loop` over-spend and a trajectory over-spend on the shared
 * dimensions are indistinguishable in their `failedDimensions` output (the G-1 proof).
 */
export function failedLoopDimensions(actuals: LoopActuals, budget: LoopBudget): LoopBudgetDimension[] {
  return failedBudgetDimensions(evaluateLoopBudget(actuals, budget), LOOP_BUDGET_DIMENSIONS);
}

/** A one-line explanation of a loop budget overrun (empty when within budget) — shared formatting. */
export function explainLoopBudget(actuals: LoopActuals, budget: LoopBudget): string {
  return explainBudgetDimensions(evaluateLoopBudget(actuals, budget), LOOP_BUDGET_DIMENSIONS);
}

export interface LoopFlagInput {
  evalBar?: string;
  spend?: string;
  maxToolCalls?: string;
  maxFileTouches?: string;
}

/** The result of validating loop flags into a LoopBudget. */
export type BudgetParse =
  | { ok: true; budget: LoopBudget }
  | { ok: false; reason: string };

/**
 * Parse + validate flags into a LoopBudget. An autonomous run cannot start uncapped (NFR-004):
 * the eval bar is REQUIRED; at least one spend/tool/file ceiling is REQUIRED.
 */
export function parseLoopBudget(input: LoopFlagInput): BudgetParse {
  if (input.evalBar === undefined) {
    return { ok: false, reason: "an eval bar is required (--eval-bar <0..1>): a loop cannot run uncapped (NFR-004)" };
  }
  const evalBar = Number(input.evalBar);
  if (!Number.isFinite(evalBar) || evalBar < 0 || evalBar > 1) {
    return { ok: false, reason: "--eval-bar must be a number in [0,1]" };
  }

  const budget: LoopBudget = { evalBar };
  if (input.spend !== undefined) budget.spendCeiling = input.spend;
  if (input.maxToolCalls !== undefined) {
    const n = Number(input.maxToolCalls);
    if (!Number.isInteger(n) || n <= 0) return { ok: false, reason: "--max-tool-calls must be a positive integer" };
    budget.toolCallCeiling = n;
  }
  if (input.maxFileTouches !== undefined) {
    const n = Number(input.maxFileTouches);
    if (!Number.isInteger(n) || n <= 0) return { ok: false, reason: "--max-file-touches must be a positive integer" };
    budget.fileTouchCeiling = n;
  }

  const hasCeiling =
    budget.spendCeiling !== undefined ||
    budget.toolCallCeiling !== undefined ||
    budget.fileTouchCeiling !== undefined;
  if (!hasCeiling) {
    return {
      ok: false,
      reason:
        "a budget ceiling is required (--spend, --max-tool-calls, or --max-file-touches): denial-of-wallet defence (§76.5)",
    };
  }
  return { ok: true, budget };
}
