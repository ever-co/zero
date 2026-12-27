/**
 * @ever-zero/e2e — REAL `recordAgentRun` actuals: tool-call count + sandbox file-diff (FR-009/012/030, G-2).
 *
 * The trajectory recorder used to hard-wire `toolCalls: 0` + `filesTouched: []` (TODO M5), which made
 * the budget gate provably UNABLE to fail on tool-call / file-touch over-spend (AS-9 unfalsifiable).
 * These tests prove the recorder now derives BOTH from real signals, creds-free + deterministic:
 *
 *   - `toolCalls` = the number of `{ kind: "tool-call" }` deltas the agent's REAL stream emits (the
 *     optional bounded-loop observer added to `@ever-zero/core`'s `Delta` union, §16b.3);
 *   - `filesTouched` = the REAL changed-path set from snapshotting the sandbox tree before the run and
 *     diffing it after (the `Sandbox.snapshot()`/`diffSince()` seam) — added, modified, and deleted.
 *
 * No model, no network: a deterministic fixture agent emits the deltas and writes/edits/deletes files
 * in the throwaway sandbox tree.
 */

import { afterEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import type { AgentProvider, Delta, GenOpts, Prompt } from "@ever-zero/core";
import { makeOutput, toolCall, final as coreFinal, partial as corePartial } from "@ever-zero/core";

import { recordAgentRun } from "../src/runner.js";
import { evaluateBudget, budgetPass, failedDimensions } from "../src/budget.js";
import { openSandbox, snapshotTree, diffTrees, type Sandbox } from "../src/sandbox.js";
import { WORKED_EXAMPLE_BUDGET, type TrajectoryActuals } from "../src/schemas.js";

const PASSTHROUGH = {
  "~standard": { version: 1 as const, vendor: "e2e-record-test", validate: (value: unknown) => ({ value }) },
};

/**
 * A deterministic fixture agent (no model). Its stream emits `toolCallCount` `tool-call` deltas, then,
 * each time it is driven, performs `fsEffect` against the sandbox cwd (writing/editing/deleting files)
 * before the terminal `final`. The fs side effect is how a real agent's tool loop touches the repo.
 */
function fixtureAgent(opts: {
  toolCallCount: number;
  cwd: string;
  fsEffect?: (cwd: string) => Promise<void>;
}): AgentProvider {
  const output = makeOutput({ plan: { type: "Text", props: { text: "ok" } }, schema: PASSTHROUGH });
  return {
    async generate(_p: Prompt, _o?: GenOpts) {
      return output;
    },
    stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      const count = opts.toolCallCount;
      const effect = opts.fsEffect;
      const cwd = opts.cwd;
      return {
        async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
          yield corePartial({ partialPlan: output });
          for (let i = 0; i < count; i++) {
            // Each tool call performs its share of the fs effect — but to keep the test deterministic we
            // run the whole effect once, on the first tool call (a real loop interleaves; the COUNT and
            // the touched-set are what matter for the budget gate).
            if (i === 0 && effect) await effect(cwd);
            yield toolCall(`tool-${i}`);
          }
          yield coreFinal(output);
        },
      };
    },
  };
}

const sandboxes: Sandbox[] = [];
async function freshSandbox(): Promise<Sandbox> {
  // A real (empty-seeded) throwaway sandbox under the OS temp dir — `requireFixture: false` lets the
  // unknown fixture name seed an empty tree we then write into via the fixture agent's fs effect.
  const sb = await openSandbox("fixture://record-agent-run-test");
  sandboxes.push(sb);
  return sb;
}

afterEach(async () => {
  while (sandboxes.length) await sandboxes.pop()!.dispose().catch(() => {});
});

describe("snapshotTree + diffTrees (the file-diff primitive)", () => {
  it("reports added, modified, and deleted paths; ignores unchanged + .git", async () => {
    const sb = await freshSandbox();
    await fs.writeFile(path.join(sb.cwd, "keep.md"), "same", "utf8");
    await fs.writeFile(path.join(sb.cwd, "edit.md"), "v1", "utf8");
    await fs.writeFile(path.join(sb.cwd, "del.md"), "bye", "utf8");
    await fs.mkdir(path.join(sb.cwd, ".git"), { recursive: true });
    await fs.writeFile(path.join(sb.cwd, ".git", "HEAD"), "ref", "utf8");

    const before = await snapshotTree(sb.cwd);

    await fs.writeFile(path.join(sb.cwd, "edit.md"), "v2", "utf8"); // modify
    await fs.writeFile(path.join(sb.cwd, "new.md"), "hello", "utf8"); // add
    await fs.rm(path.join(sb.cwd, "del.md")); // delete
    await fs.writeFile(path.join(sb.cwd, ".git", "index"), "x", "utf8"); // ignored churn

    const after = await snapshotTree(sb.cwd);
    const changed = diffTrees(before, after);

    expect(changed).toEqual(["del.md", "edit.md", "new.md"]); // sorted; keep.md + .git excluded
  });
});

describe("recordAgentRun — real toolCalls (FR-030)", () => {
  it("counts every tool-call delta the agent stream emits", async () => {
    const sb = await freshSandbox();
    const agent = fixtureAgent({ toolCallCount: 3, cwd: sb.cwd });
    const actuals = await recordAgentRun(agent, "do work", { sandbox: sb });
    expect(actuals.toolCalls).toBe(3);
    expect(actuals.turns).toBe(1); // one terminal final
    expect(actuals.errors).toBe(0);
  });

  it("stays at 0 tool calls for a pure stream (backward-compatible)", async () => {
    const sb = await freshSandbox();
    const agent = fixtureAgent({ toolCallCount: 0, cwd: sb.cwd });
    const actuals = await recordAgentRun(agent, "do work"); // no sandbox → filesTouched stays []
    expect(actuals.toolCalls).toBe(0);
    expect(actuals.filesTouched).toEqual([]);
  });
});

describe("recordAgentRun — real filesTouched (FR-012, AS-9)", () => {
  it("records the K files the agent writes in the sandbox", async () => {
    const sb = await freshSandbox();
    const agent = fixtureAgent({
      toolCallCount: 2,
      cwd: sb.cwd,
      async fsEffect(cwd) {
        await fs.writeFile(path.join(cwd, "content", "a.md"), "A", "utf8").catch(async () => {
          await fs.mkdir(path.join(cwd, "content"), { recursive: true });
          await fs.writeFile(path.join(cwd, "content", "a.md"), "A", "utf8");
        });
        await fs.writeFile(path.join(cwd, "b.md"), "B", "utf8");
        await fs.writeFile(path.join(cwd, "c.md"), "C", "utf8");
      },
    });
    const actuals = await recordAgentRun(agent, "write three files", { sandbox: sb });
    expect(actuals.filesTouched.length).toBe(3);
    expect(actuals.filesTouched).toEqual(expect.arrayContaining(["content/a.md", "b.md", "c.md"]));
    expect(actuals.toolCalls).toBe(2);
  });
});

describe("the budget gate can now FAIL on over-editing (AS-9, the anti-thrash gate)", () => {
  it("a fixture agent that writes 3 files blows a filesTouched: 1 ceiling", async () => {
    const sb = await freshSandbox();
    const agent = fixtureAgent({
      toolCallCount: 5,
      cwd: sb.cwd,
      async fsEffect(cwd) {
        for (const name of ["x.md", "y.md", "z.md"]) {
          await fs.writeFile(path.join(cwd, name), name, "utf8");
        }
      },
    });
    const actuals: TrajectoryActuals = await recordAgentRun(agent, "over-edit", { sandbox: sb });
    // The page might pass render-eval, but the BUDGET must catch the thrash (AS-9).
    const tightBudget = { ...WORKED_EXAMPLE_BUDGET, filesTouched: 1, toolCalls: 2 };
    const breakdown = evaluateBudget(actuals, tightBudget);
    expect(budgetPass(breakdown)).toBe(false);
    expect(failedDimensions(breakdown)).toEqual(expect.arrayContaining(["filesTouched", "toolCalls"]));
  });
});
