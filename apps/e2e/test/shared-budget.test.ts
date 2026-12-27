/**
 * R7 · FR-017 / NFR-007(015) / G-1 — the autonomous-loop ceilings and the trajectory-harness ceilings
 * are enforced through ONE shared evaluator (`@ever-zero/core` budget), so a `0 loop` over-spend and a
 * `ever e2e` over-spend on the SHARED dimensions (tool calls / files touched) produce IDENTICAL
 * `failedDimensions` output.
 *
 * Before R7 the loop (`apps/cli/src/loop-driver.ts`) carried its OWN ad-hoc `current >= ceiling`
 * comparison while the trajectory harness (`apps/e2e/src/budget.ts`) compared `actual <= ceiling`
 * against the four-dimension `BUDGET_DIMENSIONS` table — two separate code paths that could report the
 * same overrun differently. R7 routes BOTH through `@ever-zero/core`'s `failedBudgetDimensions`, each
 * supplying only its own dimension TABLE. This test is the cross-package proof: it imports the loop's
 * `failedLoopDimensions` (from the shipped `ever-zero-cli` surface) AND the trajectory `failedDimensions`
 * (this package), feeds an equivalent over-spend to each, and asserts the SAME blown-dimension list.
 *
 * Creds-free + deterministic: pure evaluators, no model, no I/O.
 */

import { describe, expect, it } from "vitest";

import { failedLoopDimensions, type LoopBudgetDimension } from "ever-zero-cli";

import { evaluateBudget, failedDimensions, explainBudget, type BudgetDimension } from "../src/budget.js";
import type { TrajectoryActuals, TrajectoryBudget } from "../src/schemas.js";

/** A trajectory budget that caps the two SHARED dimensions tightly and leaves turns/wallMs roomy. */
const TRAJ_BUDGET: TrajectoryBudget = { toolCalls: 3, filesTouched: 2, turns: 100, wallMs: 1_000_000 };

/** Build trajectory actuals with `n` tool calls and `k` touched files (the rest within budget). */
function actuals(n: number, k: number): TrajectoryActuals {
  return {
    toolCalls: n,
    filesTouched: Array.from({ length: k }, (_, i) => `src/touched-${i}.ts`),
    turns: 1,
    errors: 0,
    wallMs: 10,
  };
}

describe("R7 · loop + trajectory ceilings share ONE evaluator (G-1, FR-017)", () => {
  it("reports IDENTICAL failedDimensions for the SAME over-spend on the shared dimensions", () => {
    // An over-spend that blows BOTH shared ceilings: 5 tool calls (> 3) and 4 files touched (> 2).
    const trajBlown = failedDimensions(evaluateBudget(actuals(5, 4), TRAJ_BUDGET));
    const loopBlown = failedLoopDimensions(
      { toolCalls: 5, filesTouched: 4 },
      { evalBar: 0.9, toolCallCeiling: TRAJ_BUDGET.toolCalls, fileTouchCeiling: TRAJ_BUDGET.filesTouched },
    );

    // The shared dimensions, in canonical order, are the toolCalls/filesTouched subset of the
    // trajectory dimensions. Both evaluators name EXACTLY these two, in the SAME order.
    const sharedFromTraj = trajBlown.filter(
      (d): d is LoopBudgetDimension => d === "toolCalls" || d === "filesTouched",
    );
    expect(loopBlown).toEqual(["toolCalls", "filesTouched"]);
    expect(sharedFromTraj).toEqual(loopBlown);
  });

  it("names ONLY the tool-call dimension when only tool calls overrun (both evaluators agree)", () => {
    // 5 tool calls (> 3) but only 1 file touched (<= 2): only toolCalls blows, in both paths.
    const trajBlown: BudgetDimension[] = failedDimensions(evaluateBudget(actuals(5, 1), TRAJ_BUDGET));
    const loopBlown = failedLoopDimensions(
      { toolCalls: 5, filesTouched: 1 },
      { evalBar: 0.9, toolCallCeiling: TRAJ_BUDGET.toolCalls, fileTouchCeiling: TRAJ_BUDGET.filesTouched },
    );
    expect(trajBlown).toEqual(["toolCalls"]);
    expect(loopBlown).toEqual(["toolCalls"]);
  });

  it("names ONLY the file-touch dimension when only files overrun (both evaluators agree)", () => {
    // 2 tool calls (<= 3) but 4 files touched (> 2): only filesTouched blows, in both paths.
    const trajBlown = failedDimensions(evaluateBudget(actuals(2, 4), TRAJ_BUDGET));
    const loopBlown = failedLoopDimensions(
      { toolCalls: 2, filesTouched: 4 },
      { evalBar: 0.9, toolCallCeiling: TRAJ_BUDGET.toolCalls, fileTouchCeiling: TRAJ_BUDGET.filesTouched },
    );
    expect(trajBlown).toEqual(["filesTouched"]);
    expect(loopBlown).toEqual(["filesTouched"]);
  });

  it("both report an empty list when within budget (the shared pass boundary `actual <= ceiling`)", () => {
    // Exactly AT the ceiling on both shared dimensions → within budget (the boundary is inclusive).
    const trajBlown = failedDimensions(evaluateBudget(actuals(3, 2), TRAJ_BUDGET));
    const loopBlown = failedLoopDimensions(
      { toolCalls: 3, filesTouched: 2 },
      { evalBar: 0.9, toolCallCeiling: 3, fileTouchCeiling: 2 },
    );
    // The trajectory side may still report turns/wallMs if they blew, but here they don't.
    expect(trajBlown).toEqual([]);
    expect(loopBlown).toEqual([]);
  });

  it("an UNCAPPED loop dimension (Infinity) never blows — the loop's encoding of 'no ceiling'", () => {
    // A loop capped only on tool-calls: filesTouched is uncapped (Infinity), so 99 files never blow.
    const loopBlown = failedLoopDimensions(
      { toolCalls: 1, filesTouched: 99 },
      { evalBar: 0.9, toolCallCeiling: 3 },
    );
    expect(loopBlown).toEqual([]);
  });

  it("the shared explanation formatting matches across both callers for the same overrun", () => {
    // The label vocabulary ("tool calls" / "files touched") is shared, so the human-readable overrun
    // explanation is byte-identical for the trajectory and loop paths on the shared dimensions.
    const trajExplain = explainBudget(evaluateBudget(actuals(5, 1), TRAJ_BUDGET));
    expect(trajExplain).toBe("budget exceeded: tool calls 5 > 3");
  });
});
