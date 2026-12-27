/**
 * parseLoopBudget — the budget gate that bounds `0 loop` / `0 goal` (FR-017, NFR-004; §76.5).
 *
 * Acceptance scenario 8: a loop "stops when it hits an eval-quality bar or a budget/tool-call/
 * file-touch ceiling, so it cannot run away in quality or cost." The CLI REFUSES to start an
 * uncapped run: an eval bar AND at least one ceiling are required.
 */

import { describe, expect, it } from "vitest";
import {
  parseLoopBudget,
  evaluateLoopBudget,
  failedLoopDimensions,
  explainLoopBudget,
} from "../src/loop-budget.js";

describe("parseLoopBudget — bounded autonomy (NFR-004)", () => {
  it("accepts a valid eval bar + a single ceiling", () => {
    const r = parseLoopBudget({ evalBar: "0.9", maxToolCalls: "20" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.budget).toEqual({ evalBar: 0.9, toolCallCeiling: 20 });
    }
  });

  it("carries every ceiling the operator supplies", () => {
    const r = parseLoopBudget({
      evalBar: "0.5",
      spend: "$5",
      maxToolCalls: "10",
      maxFileTouches: "3",
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.budget).toEqual({
        evalBar: 0.5,
        spendCeiling: "$5",
        toolCallCeiling: 10,
        fileTouchCeiling: 3,
      });
    }
  });

  it("REFUSES to start without an eval bar (a loop cannot run uncapped)", () => {
    const r = parseLoopBudget({ maxToolCalls: "5" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/eval bar is required/i);
  });

  it("REFUSES to start with an eval bar but NO ceiling (denial-of-wallet defence)", () => {
    const r = parseLoopBudget({ evalBar: "0.9" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/budget ceiling is required/i);
  });

  it.each(["-0.1", "1.5", "abc", "NaN"])(
    "rejects an out-of-range / non-numeric eval bar %s",
    (bad) => {
      const r = parseLoopBudget({ evalBar: bad, maxToolCalls: "5" });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/eval-bar must be a number/i);
    },
  );

  it("accepts the boundary eval bars 0 and 1", () => {
    expect(parseLoopBudget({ evalBar: "0", spend: "$1" }).ok).toBe(true);
    expect(parseLoopBudget({ evalBar: "1", spend: "$1" }).ok).toBe(true);
  });

  it.each(["0", "-1", "2.5", "abc"])(
    "rejects a non-positive / non-integer max-tool-calls %s",
    (bad) => {
      const r = parseLoopBudget({ evalBar: "0.9", maxToolCalls: bad });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/max-tool-calls must be a positive integer/i);
    },
  );

  it.each(["0", "-2", "1.5"])(
    "rejects a non-positive / non-integer max-file-touches %s",
    (bad) => {
      const r = parseLoopBudget({ evalBar: "0.9", maxFileTouches: bad });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/max-file-touches must be a positive integer/i);
    },
  );

  it("treats a spend ceiling alone as sufficient (no tool/file ceiling needed)", () => {
    const r = parseLoopBudget({ evalBar: "0.8", spend: "$2.50" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.budget.spendCeiling).toBe("$2.50");
      expect(r.budget.toolCallCeiling).toBeUndefined();
    }
  });
});

describe("loop budget dimensions — the SHARED evaluator the trajectory harness also uses (R7, G-1)", () => {
  it("blows BOTH shared dimensions when both ceilings are exceeded, in canonical order", () => {
    const blown = failedLoopDimensions(
      { toolCalls: 5, filesTouched: 4 },
      { evalBar: 0.9, toolCallCeiling: 3, fileTouchCeiling: 2 },
    );
    expect(blown).toEqual(["toolCalls", "filesTouched"]);
  });

  it("is within budget exactly AT the ceiling (the inclusive `actual <= ceiling` boundary)", () => {
    const breakdown = evaluateLoopBudget(
      { toolCalls: 3, filesTouched: 2 },
      { evalBar: 0.9, toolCallCeiling: 3, fileTouchCeiling: 2 },
    );
    expect(breakdown.toolCalls.pass).toBe(true);
    expect(breakdown.filesTouched.pass).toBe(true);
    expect(failedLoopDimensions({ toolCalls: 3, filesTouched: 2 }, { evalBar: 0.9, toolCallCeiling: 3, fileTouchCeiling: 2 })).toEqual([]);
  });

  it("treats an absent ceiling as uncapped (Infinity) — that dimension never blows", () => {
    // Only tool-calls capped → filesTouched is Infinity → 99 files never fail.
    const blown = failedLoopDimensions({ toolCalls: 1, filesTouched: 99 }, { evalBar: 0.9, toolCallCeiling: 3 });
    expect(blown).toEqual([]);
    const breakdown = evaluateLoopBudget({ toolCalls: 1, filesTouched: 99 }, { evalBar: 0.9, toolCallCeiling: 3 });
    expect(breakdown.filesTouched.ceiling).toBe(Number.POSITIVE_INFINITY);
    expect(breakdown.filesTouched.pass).toBe(true);
  });

  it("explains a loop overrun with the SAME label vocabulary as the trajectory harness", () => {
    const msg = explainLoopBudget(
      { toolCalls: 13, filesTouched: 5 },
      { evalBar: 0.9, toolCallCeiling: 12, fileTouchCeiling: 4 },
    );
    expect(msg).toBe("budget exceeded: tool calls 13 > 12, files touched 5 > 4");
  });

  it("returns an empty explanation when within budget", () => {
    expect(explainLoopBudget({ toolCalls: 1, filesTouched: 1 }, { evalBar: 0.9, toolCallCeiling: 5 })).toBe("");
  });
});
