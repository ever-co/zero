/**
 * `@ever-zero/core` budget seam — the ONE shared budget-ceiling evaluator both bounded-autonomy callers
 * consume (the CLI loop in apps/cli + the trajectory harness in apps/e2e), so a cap hit is judged
 * through a single code path (G-1; §76.5 / §76.1). Vendor-free; depends on nothing.
 */
export type {
  BudgetLine,
  BudgetBreakdown,
  BudgetDimensionSpec,
  BudgetDimensions,
} from "./budget.js";
export {
  evaluateBudget,
  budgetPass,
  failedDimensions,
  explainBudget,
  withinBudget,
} from "./budget.js";
