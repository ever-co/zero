/**
 * The dual-bound budget gate (029, §9.3 / §25 / §65.1, FR-004/FR-008).
 *
 * The loop terminates on whichever binds first: the attempt-count cap N (≈3) OR the per-request
 * latency/cost budget (§25). The budget is READ before each attempt and the loop stops EARLY rather
 * than overrun — a near-miss must never become N full generations and blow P99 (§26 risk; NFR-004).
 * The caps themselves are owned by 003/§25; this module only consumes the handle.
 *
 * Grounding: §9.3 (bounded retry N≈3), §25 (per-request budget), §65.1, FR-004, FR-008, NFR-004.
 */

import type { ExhaustReason, GenerationParams, RetryBudget } from './contracts.js';

/** The decision the budget gate returns before each attempt. */
export type BudgetGate =
  | { proceed: true }
  | { proceed: false; reason: ExhaustReason };

/**
 * Check whether attempt `index` (1-based) may proceed with `next` params. Stops on:
 *   - `index > maxAttempts` → `attempts-exhausted`;
 *   - `requestBudget.wouldExceed(next)` → `budget-exhausted` (read BEFORE the attempt);
 * whichever binds first (FR-004, FR-008).
 *
 * when fixed-N and the §25 budget disagree,
 *   neither is solely authoritative — the loop stops at whichever binds FIRST, so effective attempts =
 *   min(N, attempts-affordable-under-budget). The §25 budget is a one-way HARD ceiling that can only
 *   TIGHTEN the N cap, never loosen it (checked BEFORE the attempt-count test below so a budget shortfall
 *   short-circuits even within N).
 */
export function checkBudget(
  budget: RetryBudget,
  index: number,
  next: GenerationParams,
): BudgetGate {
  // The §25 budget binds first: a near-miss must never run another full generation it can't afford.
  if (budget.requestBudget.wouldExceed(next)) {
    return { proceed: false, reason: 'budget-exhausted' };
  }
  if (index > budget.maxAttempts) {
    return { proceed: false, reason: 'attempts-exhausted' };
  }
  return { proceed: true };
}
