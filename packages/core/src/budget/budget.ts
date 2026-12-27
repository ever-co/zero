/**
 * @ever-zero/core · budget.ts — the ONE shared budget-ceiling evaluator (§76.5 / §76.1; 015 FR-017, 017
 * FR-010/012). Vendor-free, allocation-light, never throws.
 *
 * Bounded autonomy has TWO callers that must enforce ceilings through ONE code path so a cap hit is
 * judged identically wherever it happens (G-1):
 *   - the CLI autonomous loop (`0 loop` / `0 goal`) — bounded by a {@link LoopBudget}'s tool-call /
 *     file-touch ceilings (apps/cli);
 *   - the CLI-trajectory harness (`ever e2e run`) — bounded by a per-task budget over tool-calls /
 *     files-touched / turns / wall-clock ms (apps/e2e).
 *
 * Before this module each caller carried its OWN ad-hoc ceiling comparison, so the same over-spend
 * could be reported two different ways. This is the single source of truth both consume: a generic
 * `actual <= ceiling` evaluator over a NAMED dimension set, returning a per-dimension breakdown, the
 * all-pass roll-up, the ordered list of blown dimensions, and a one-line human explanation. Adding a
 * dimension is a single-row change here, never parallel edits in two packages.
 *
 * The dimension set is a TYPE PARAMETER so a 4-dimension trajectory budget and a 2-dimension loop
 * budget reuse the exact same functions and produce IDENTICAL `failedDimensions` output for the
 * dimensions they share. A ceiling of `Infinity` means "uncapped on this dimension" (it can never
 * fail) — the natural encoding for a dimension a given caller does not bound.
 */

/** One budget dimension's verdict: the observed actual, its ceiling, and whether it stayed within. */
export interface BudgetLine {
  readonly actual: number;
  readonly ceiling: number;
  /** within budget on this dimension iff `actual <= ceiling`. */
  readonly pass: boolean;
}

/**
 * A per-dimension breakdown keyed by the caller's dimension names. `Record<K, BudgetLine>` so a
 * consumer with keys `"toolCalls" | "filesTouched" | "turns" | "wallMs"` gets exactly those four
 * lines, and a loop consumer with `"toolCalls" | "filesTouched"` gets exactly those two.
 */
export type BudgetBreakdown<K extends string> = Readonly<Record<K, BudgetLine>>;

/**
 * One dimension's definition: a stable key, a human-facing label, and how to read the comparable
 * scalar ACTUAL and its CEILING off the caller's own actuals/budget shapes. Callers describe their
 * dimensions ONCE as a `BudgetDimensions` table; every function below is derived from it, so the
 * dimension set can never drift from the gate.
 */
export interface BudgetDimensionSpec<A, B, K extends string> {
  /** the stable dimension key (a `BudgetBreakdown` field). */
  readonly key: K;
  /** a human-facing label used in {@link explainBudget}, e.g. "tool calls". */
  readonly label: string;
  /** read the comparable scalar actual for this dimension. */
  readonly actualOf: (actuals: A) => number;
  /** read the ceiling for this dimension; return `Infinity` for "uncapped on this dimension". */
  readonly ceilingOf: (budget: B) => number;
}

/** A caller's full, ordered dimension table: the single source of truth for its budget gate. */
export type BudgetDimensions<A, B, K extends string> = ReadonlyArray<BudgetDimensionSpec<A, B, K>>;

/** Build one dimension's verdict line. Within budget iff `actual <= ceiling` (`Infinity` never fails). */
function line(actual: number, ceiling: number): BudgetLine {
  return { actual, ceiling, pass: actual <= ceiling };
}

/**
 * Evaluate `actuals` against `budget` over `dimensions`, producing a per-dimension breakdown. Each
 * line is `actual <= ceiling`. Pure: never mutates either input, never throws. The returned object
 * carries exactly the keys the dimension table enumerates, so it stays in lock-step with
 * {@link budgetPass} / {@link failedDimensions}.
 */
export function evaluateBudget<A, B, K extends string>(
  actuals: A,
  budget: B,
  dimensions: BudgetDimensions<A, B, K>,
): BudgetBreakdown<K> {
  const out = {} as Record<K, BudgetLine>;
  for (const dim of dimensions) {
    out[dim.key] = line(dim.actualOf(actuals), dim.ceilingOf(budget));
  }
  return out;
}

/** `budgetPass` = every dimension within its ceiling. Equivalent to `failedDimensions(...).length === 0`. */
export function budgetPass<A, B, K extends string>(
  breakdown: BudgetBreakdown<K>,
  dimensions: BudgetDimensions<A, B, K>,
): boolean {
  return dimensions.every((dim) => breakdown[dim.key].pass);
}

/**
 * The dimensions (if any) that exceeded their ceiling, in the table's canonical order. Empty ⇒ the
 * run is within budget. Lets a caller report EXACTLY which ceilings blew without re-deriving the
 * comparison — the IDENTICAL output both bounded-autonomy callers report (G-1).
 */
export function failedDimensions<A, B, K extends string>(
  breakdown: BudgetBreakdown<K>,
  dimensions: BudgetDimensions<A, B, K>,
): K[] {
  return dimensions.filter((dim) => !breakdown[dim.key].pass).map((dim) => dim.key);
}

/**
 * A one-line, human-readable explanation of a budget failure, e.g.
 * `"budget exceeded: tool calls 13 > 12, files touched 5 > 4"`. Returns an empty string when the run
 * is within budget. Purely derived from the breakdown + the table's labels — never throws/mutates.
 */
export function explainBudget<A, B, K extends string>(
  breakdown: BudgetBreakdown<K>,
  dimensions: BudgetDimensions<A, B, K>,
): string {
  const failed = dimensions.filter((dim) => !breakdown[dim.key].pass);
  if (failed.length === 0) return "";
  const parts = failed.map((dim) => {
    const { actual, ceiling } = breakdown[dim.key];
    return `${dim.label} ${actual} > ${ceiling}`;
  });
  return `budget exceeded: ${parts.join(", ")}`;
}

/** Convenience: actuals + budget + dimensions → the boolean budget verdict in one call. */
export function withinBudget<A, B, K extends string>(
  actuals: A,
  budget: B,
  dimensions: BudgetDimensions<A, B, K>,
): boolean {
  return budgetPass(evaluateBudget(actuals, budget, dimensions), dimensions);
}
