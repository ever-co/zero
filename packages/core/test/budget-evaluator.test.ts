/**
 * REAL unit tests for the shared budget-ceiling evaluator (§76.5 / §76.1; 015 FR-017,
 * 017 FR-010/012) — `@ever-zero/core · src/budget/budget.ts`.
 *
 * This is the ONE code path both bounded-autonomy callers use (the `0 loop`/`0 goal`
 * loop and the `ever e2e run` trajectory harness), so a cap hit is judged identically
 * wherever it happens (G-1). Previously the module was exercised only indirectly
 * (~11% line coverage); these tests call every exported function over REAL dimension
 * tables — including the two distinct dimension cardinalities the module is built for
 * (a 2-dim loop budget and a 4-dim trajectory budget) — and assert the exact
 * per-dimension breakdown, the all-pass roll-up, the ordered blown-dimension list, and
 * the human one-liner. Creds-free, offline-deterministic, no mocks.
 */

import { describe, it, expect } from "vitest";
import {
  evaluateBudget,
  budgetPass,
  failedDimensions,
  explainBudget,
  withinBudget,
  type BudgetDimensions,
} from "../src/budget/budget.js";

// ---------------------------------------------------------------------------
// The 4-dimension trajectory budget (apps/e2e): tool-calls / files-touched / turns /
// wall-clock ms — the richest caller. `wallMs` is left UNCAPPED (Infinity) in some
// cases below to exercise the "uncapped on this dimension" encoding.
// ---------------------------------------------------------------------------

interface TrajActuals {
  toolCalls: number;
  filesTouched: number;
  turns: number;
  wallMs: number;
}
interface TrajBudget {
  maxToolCalls: number;
  maxFilesTouched: number;
  maxTurns: number;
  maxWallMs: number;
}
type TrajKey = "toolCalls" | "filesTouched" | "turns" | "wallMs";

const trajDimensions: BudgetDimensions<TrajActuals, TrajBudget, TrajKey> = [
  { key: "toolCalls", label: "tool calls", actualOf: (a) => a.toolCalls, ceilingOf: (b) => b.maxToolCalls },
  { key: "filesTouched", label: "files touched", actualOf: (a) => a.filesTouched, ceilingOf: (b) => b.maxFilesTouched },
  { key: "turns", label: "turns", actualOf: (a) => a.turns, ceilingOf: (b) => b.maxTurns },
  { key: "wallMs", label: "wall ms", actualOf: (a) => a.wallMs, ceilingOf: (b) => b.maxWallMs },
];

// ---------------------------------------------------------------------------
// The 2-dimension loop budget (apps/cli): tool-calls / files-touched only — the SAME
// dimension keys the trajectory budget shares, so they must produce IDENTICAL output
// for those keys (the G-1 single-source-of-truth guarantee).
// ---------------------------------------------------------------------------

interface LoopActuals {
  toolCalls: number;
  filesTouched: number;
}
interface LoopBudget {
  maxToolCalls: number;
  maxFilesTouched: number;
}
type LoopKey = "toolCalls" | "filesTouched";

const loopDimensions: BudgetDimensions<LoopActuals, LoopBudget, LoopKey> = [
  { key: "toolCalls", label: "tool calls", actualOf: (a) => a.toolCalls, ceilingOf: (b) => b.maxToolCalls },
  { key: "filesTouched", label: "files touched", actualOf: (a) => a.filesTouched, ceilingOf: (b) => b.maxFilesTouched },
];

describe("evaluateBudget — per-dimension breakdown", () => {
  it("produces exactly the dimension keys the table enumerates, with actual/ceiling/pass", () => {
    const actuals: TrajActuals = { toolCalls: 5, filesTouched: 2, turns: 3, wallMs: 1000 };
    const budget: TrajBudget = { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: 60000 };
    const breakdown = evaluateBudget(actuals, budget, trajDimensions);

    expect(Object.keys(breakdown).sort()).toEqual(["filesTouched", "toolCalls", "turns", "wallMs"]);
    expect(breakdown.toolCalls).toEqual({ actual: 5, ceiling: 12, pass: true });
    expect(breakdown.filesTouched).toEqual({ actual: 2, ceiling: 4, pass: true });
    expect(breakdown.turns).toEqual({ actual: 3, ceiling: 6, pass: true });
    expect(breakdown.wallMs).toEqual({ actual: 1000, ceiling: 60000, pass: true });
  });

  it("treats actual === ceiling as within budget (pass on the boundary)", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 12, filesTouched: 4 },
      { maxToolCalls: 12, maxFilesTouched: 4 },
      loopDimensions,
    );
    expect(breakdown.toolCalls.pass).toBe(true);
    expect(breakdown.filesTouched.pass).toBe(true);
  });

  it("marks a dimension failed when actual exceeds its ceiling (actual > ceiling)", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 13, filesTouched: 1 },
      { maxToolCalls: 12, maxFilesTouched: 4 },
      loopDimensions,
    );
    expect(breakdown.toolCalls.pass).toBe(false);
    expect(breakdown.filesTouched.pass).toBe(true);
  });

  it("never fails an Infinity ceiling (the 'uncapped on this dimension' encoding)", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 1, filesTouched: 0, turns: 0, wallMs: Number.MAX_SAFE_INTEGER },
      { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: Infinity },
      trajDimensions,
    );
    expect(breakdown.wallMs.ceiling).toBe(Infinity);
    expect(breakdown.wallMs.pass).toBe(true);
  });

  it("does not mutate the inputs (pure)", () => {
    const actuals: LoopActuals = { toolCalls: 5, filesTouched: 2 };
    const budget: LoopBudget = { maxToolCalls: 12, maxFilesTouched: 4 };
    const frozenActuals = Object.freeze({ ...actuals });
    const frozenBudget = Object.freeze({ ...budget });
    evaluateBudget(frozenActuals, frozenBudget, loopDimensions);
    expect(frozenActuals).toEqual({ toolCalls: 5, filesTouched: 2 });
    expect(frozenBudget).toEqual({ maxToolCalls: 12, maxFilesTouched: 4 });
  });
});

describe("budgetPass — the all-pass roll-up", () => {
  it("is true iff every dimension stayed within its ceiling", () => {
    const within = evaluateBudget(
      { toolCalls: 5, filesTouched: 2, turns: 3, wallMs: 1000 },
      { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: 60000 },
      trajDimensions,
    );
    expect(budgetPass(within, trajDimensions)).toBe(true);
  });

  it("is false when any single dimension blew", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 5, filesTouched: 99, turns: 3, wallMs: 1000 },
      { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: 60000 },
      trajDimensions,
    );
    expect(budgetPass(breakdown, trajDimensions)).toBe(false);
  });

  it("equals `failedDimensions(...).length === 0`", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 13, filesTouched: 5 },
      { maxToolCalls: 12, maxFilesTouched: 4 },
      loopDimensions,
    );
    expect(budgetPass(breakdown, loopDimensions)).toBe(failedDimensions(breakdown, loopDimensions).length === 0);
  });
});

describe("failedDimensions — ordered blown-ceiling list (G-1)", () => {
  it("returns an empty list when within budget", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 1, filesTouched: 1 },
      { maxToolCalls: 12, maxFilesTouched: 4 },
      loopDimensions,
    );
    expect(failedDimensions(breakdown, loopDimensions)).toEqual([]);
  });

  it("lists ONLY the blown dimensions, in the table's canonical order", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 13, filesTouched: 1, turns: 9, wallMs: 1 },
      { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: 60000 },
      trajDimensions,
    );
    // toolCalls and turns blew (in table order); filesTouched and wallMs held.
    expect(failedDimensions(breakdown, trajDimensions)).toEqual(["toolCalls", "turns"]);
  });

  it("the SAME shared keys produce IDENTICAL output across the 2-dim and 4-dim tables", () => {
    // Same actuals/ceilings for the shared toolCalls/filesTouched dimensions.
    const loopBreakdown = evaluateBudget(
      { toolCalls: 13, filesTouched: 5 },
      { maxToolCalls: 12, maxFilesTouched: 4 },
      loopDimensions,
    );
    const trajBreakdown = evaluateBudget(
      { toolCalls: 13, filesTouched: 5, turns: 0, wallMs: 0 },
      { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: 60000 },
      trajDimensions,
    );
    const loopFailed = failedDimensions(loopBreakdown, loopDimensions);
    const trajFailedShared = failedDimensions(trajBreakdown, trajDimensions).filter(
      (k): k is LoopKey => k === "toolCalls" || k === "filesTouched",
    );
    expect(trajFailedShared).toEqual(loopFailed);
    expect(loopFailed).toEqual(["toolCalls", "filesTouched"]);
  });
});

describe("explainBudget — the human one-liner", () => {
  it("returns an empty string when within budget", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 1, filesTouched: 1 },
      { maxToolCalls: 12, maxFilesTouched: 4 },
      loopDimensions,
    );
    expect(explainBudget(breakdown, loopDimensions)).toBe("");
  });

  it("renders each blown dimension as `label actual > ceiling`, joined by commas, in order", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 13, filesTouched: 5 },
      { maxToolCalls: 12, maxFilesTouched: 4 },
      loopDimensions,
    );
    expect(explainBudget(breakdown, loopDimensions)).toBe(
      "budget exceeded: tool calls 13 > 12, files touched 5 > 4",
    );
  });

  it("includes only the blown dimensions (a single blow renders one clause)", () => {
    const breakdown = evaluateBudget(
      { toolCalls: 13, filesTouched: 1, turns: 1, wallMs: 1 },
      { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: 60000 },
      trajDimensions,
    );
    expect(explainBudget(breakdown, trajDimensions)).toBe("budget exceeded: tool calls 13 > 12");
  });
});

describe("withinBudget — the one-call convenience verdict", () => {
  it("returns true when actuals fit the budget across all dimensions", () => {
    expect(
      withinBudget(
        { toolCalls: 5, filesTouched: 2 },
        { maxToolCalls: 12, maxFilesTouched: 4 },
        loopDimensions,
      ),
    ).toBe(true);
  });

  it("returns false when any actual exceeds its ceiling", () => {
    expect(
      withinBudget(
        { toolCalls: 5, filesTouched: 2, turns: 99, wallMs: 1 },
        { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: 60000 },
        trajDimensions,
      ),
    ).toBe(false);
  });

  it("agrees with budgetPass(evaluateBudget(...)) — the documented equivalence", () => {
    const actuals: TrajActuals = { toolCalls: 13, filesTouched: 2, turns: 3, wallMs: 1000 };
    const budget: TrajBudget = { maxToolCalls: 12, maxFilesTouched: 4, maxTurns: 6, maxWallMs: 60000 };
    expect(withinBudget(actuals, budget, trajDimensions)).toBe(
      budgetPass(evaluateBudget(actuals, budget, trajDimensions), trajDimensions),
    );
  });
});
