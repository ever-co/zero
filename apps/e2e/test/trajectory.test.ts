/**
 * @ever-zero/e2e — trajectory pass-semantics + schema/budget tests (FR-012/013/014/015).
 * Asserts the PASS_REQUIRES_BOTH invariant and the corpus gate (contracts/trajectory.contract.ts).
 */

import { describe, expect, it } from "vitest";

import { withinBudget } from "../src/budget.js";
import { corpusPassRate } from "../src/corpus.js";
import { runTrajectory, type RunDeps } from "../src/runner.js";
import {
  CorpusPassRate,
  TrajectoryTask,
  type TrajectoryActuals,
  type TrajectoryResult,
} from "../src/schemas.js";

const task = TrajectoryTask.parse({
  id: "t",
  prompt: "do the thing",
  sandboxFixture: "fixture://acme-careers",
  budget: { toolCalls: 12, filesTouched: 4, turns: 6, wallMs: 90000 },
});

const within: TrajectoryActuals = {
  toolCalls: 9,
  filesTouched: ["content/contact.md", "ever.yml", ".ever/kit/ContactForm.schema"],
  turns: 4,
  errors: 0,
  wallMs: 12000,
};

function deps(actuals: TrajectoryActuals, renderPass: boolean): RunDeps {
  return {
    async runAgent() {
      return actuals;
    },
    async handoff() {
      return { pass: renderPass };
    },
  };
}

describe("budget gate (FR-012)", () => {
  it("passes when every actual is within its ceiling", () => {
    expect(withinBudget(within, task.budget)).toBe(true);
  });
  it("fails when files touched exceeds the ceiling", () => {
    const blown = { ...within, filesTouched: ["a", "b", "c", "d", "e"] };
    expect(withinBudget(blown, task.budget)).toBe(false);
  });
});

describe("PASS_REQUIRES_BOTH (FR-013/014)", () => {
  it("budget pass + render pass → overall pass", async () => {
    const r = await runTrajectory(task, deps(within, true), { keepSandbox: false });
    expect(r.budgetPass).toBe(true);
    expect(r.renderEval).toBe(true);
    expect(r.pass).toBe(true);
  });

  it("budget pass + render FAIL → overall fail", async () => {
    const r = await runTrajectory(task, deps(within, false));
    expect(r.budgetPass).toBe(true);
    expect(r.renderEval).toBe(false);
    expect(r.pass).toBe(false);
  });

  it("budget blown + render pass → overall fail", async () => {
    const blown = { ...within, toolCalls: 99 };
    const r = await runTrajectory(task, deps(blown, true));
    expect(r.budgetPass).toBe(false);
    expect(r.pass).toBe(false);
  });
});

describe("corpus pass-rate gate (FR-015)", () => {
  const mk = (pass: boolean): TrajectoryResult => ({
    task: "t",
    actuals: within,
    budgetPass: pass,
    renderEval: pass,
    pass,
  });

  it("47/50 over 0.90 → gatePass, no block", () => {
    const results = [...Array(47).fill(mk(true)), ...Array(3).fill(mk(false))];
    const gate = corpusPassRate(results, 0.9);
    expect(gate.rate).toBeCloseTo(0.94, 2);
    expect(gate.gatePass).toBe(true);
    expect(gate.blocks).toBeNull();
  });

  it("below threshold → blocks the cli-console-release", () => {
    const results = [...Array(40).fill(mk(true)), ...Array(10).fill(mk(false))];
    const gate = corpusPassRate(results, 0.9);
    expect(gate.gatePass).toBe(false);
    expect(gate.blocks).toBe("cli-console-release");
    // schema round-trip holds
    expect(() => CorpusPassRate.parse(gate)).not.toThrow();
  });

  it("defaults the threshold to 0.90", () => {
    const gate = corpusPassRate([mk(true)]);
    expect(gate.threshold).toBe(0.9);
  });
});
