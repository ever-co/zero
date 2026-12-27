/**
 * @ever-zero/e2e — the CLI gate semantics (contracts/cli.md) + the single artifact-boundary coupling.
 *
 * Exercises REAL behavior with everything external MOCKED:
 *   - a fake `AgentProvider` (canned `stream` → one `final` delta) drives `recordAgentRun` so the
 *     `0`-agent-under-test seam is exercised without a live model (NFR-007);
 *   - a fake `RenderEvalEntry` (spy) stands in for `@ever-zero/eval` at the artifact boundary;
 *   - `e2eRun` opens real ephemeral sandboxes from the package's own fixtures (temp-dir copies).
 *
 * Asserts:
 *   - `makeHandoff` is the SINGLE, one-directional coupling: called EXACTLY ONCE per case, with the
 *     sandbox's cwd+fixture, and only `.pass` crosses back (FR-013/014, acceptance #7).
 *   - `e2eRun --corpus` exit code follows the corpus pass-rate gate (acceptance #8).
 *   - a single-case run fails (exit 1) when render-eval fails even though the budget passes
 *     (PASS_REQUIRES_BOTH); and `recordAgentRun`'s zeroed actuals keep budget within ceilings.
 */

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import type { AgentProvider, Delta, Output } from "@ever-zero/core";

import { e2eRun, evalRun, resolveRenderEvalEntry, type CliDeps } from "../src/cli.js";
import { makeHandoff, alwaysPassEntry, type RenderEvalEntry } from "../src/handoff.js";
import { makeRenderEvalEntry } from "../src/eval/entry.js";
import { corpusPassRate } from "../src/corpus.js";
import { recordAgentRun, runTrajectory } from "../src/runner.js";
import { loadTask, tasksRoot } from "../src/tasks.js";

// ── A fake AgentProvider: streams a single terminal `final` delta, no real model ───────────────
const fakeOutput = { plan: { type: "Doc", props: {} } } as unknown as Output;

function fakeAgent(deltas: Delta[] = [{ kind: "final", output: fakeOutput }]): AgentProvider {
  return {
    generate: vi.fn(async () => fakeOutput),
    stream: vi.fn(function (): AsyncIterable<Delta> {
      return (async function* () {
        for (const d of deltas) yield d;
      })();
    }),
  };
}

// ── A fake render-eval entry whose verdict we control + can spy on ─────────────────────────────
function fakeRenderEval(pass: boolean): RenderEvalEntry & {
  evaluateSandbox: ReturnType<typeof vi.fn>;
} {
  return {
    evaluateSandbox: vi.fn(async () => ({ pass })),
  };
}

const CONTACT_TASK = join(tasksRoot(), "add-contact-form.yaml");

describe("recordAgentRun — drives the real AgentProvider stream seam (no live model)", () => {
  it("counts one turn per terminal `final` delta and zero errors on a clean stream", async () => {
    const agent = fakeAgent([
      { kind: "partial", patch: {} },
      { kind: "final", output: fakeOutput },
    ]);
    const actuals = await recordAgentRun(agent, "add a contact form");
    expect(agent.stream).toHaveBeenCalledWith("add a contact form");
    expect(actuals.turns).toBe(1);
    expect(actuals.errors).toBe(0);
    // M5 stubs (documented TODO): tool calls + files are zeroed until an adapter wires them.
    expect(actuals.toolCalls).toBe(0);
    expect(actuals.filesTouched).toEqual([]);
    expect(actuals.wallMs).toBeGreaterThanOrEqual(0);
  });

  it("records an error (not a throw) when the stream rejects mid-flight", async () => {
    const agent: AgentProvider = {
      generate: vi.fn(async () => fakeOutput),
      stream: vi.fn(function (): AsyncIterable<Delta> {
        return (async function* () {
          yield { kind: "partial", patch: {} };
          throw new Error("model exploded");
        })();
      }),
    };
    const actuals = await recordAgentRun(agent, "do thing");
    expect(actuals.errors).toBe(1);
    expect(actuals.turns).toBe(0);
  });
});

describe("makeHandoff — the SINGLE artifact-boundary coupling (FR-013/014, acceptance #7)", () => {
  it("calls evaluateSandbox exactly once with the sandbox cwd+fixture, returns only .pass", async () => {
    const entry = fakeRenderEval(true);
    const handoff = makeHandoff(entry);
    const sandbox = {
      fixture: "fixture://acme-careers",
      cwd: "/tmp/sbx",
      dispose: async () => {},
    };
    const verdict = await handoff(sandbox);

    expect(entry.evaluateSandbox).toHaveBeenCalledTimes(1);
    expect(entry.evaluateSandbox).toHaveBeenCalledWith({
      cwd: "/tmp/sbx",
      fixture: "fixture://acme-careers",
    });
    // Only `.pass` crosses the boundary — the verdict is the narrow render slice.
    expect(verdict).toEqual({ pass: true });
  });
});

describe("e2eRun single task (contracts/cli.md exit codes)", () => {
  it("exit 0 when budget passes AND render-eval passes", async () => {
    const render = fakeRenderEval(true);
    const deps: CliDeps = { agent: fakeAgent(), renderEval: render };
    const outcome = await e2eRun({ taskFile: CONTACT_TASK }, deps);

    expect(outcome.exitCode).toBe(0);
    const result = outcome.result as { pass: boolean; budgetPass: boolean; renderEval: boolean };
    expect(result.budgetPass).toBe(true);
    expect(result.renderEval).toBe(true);
    expect(result.pass).toBe(true);
    // The artifact boundary fired exactly once for the single case.
    expect(render.evaluateSandbox).toHaveBeenCalledTimes(1);
  });

  it("exit 1 when render-eval FAILS even though the budget passes (acceptance #7 invariant)", async () => {
    const render = fakeRenderEval(false);
    const deps: CliDeps = { agent: fakeAgent(), renderEval: render };
    const outcome = await e2eRun({ taskFile: CONTACT_TASK }, deps);

    expect(outcome.exitCode).toBe(1);
    const result = outcome.result as { pass: boolean; budgetPass: boolean; renderEval: boolean };
    expect(result.budgetPass).toBe(true);
    expect(result.renderEval).toBe(false);
    expect(result.pass).toBe(false);
  });

  it("defaults to alwaysPassEntry when no renderEval is injected (dry run)", async () => {
    const deps: CliDeps = { agent: fakeAgent() };
    const outcome = await e2eRun({ taskFile: CONTACT_TASK }, deps);
    expect(outcome.exitCode).toBe(0);
  });

  it("throws when neither a task file nor --corpus is given", async () => {
    const deps: CliDeps = { agent: fakeAgent() };
    await expect(e2eRun({}, deps)).rejects.toThrow(/task\.yaml|--corpus/);
  });
});

describe("e2eRun --corpus → the pass-rate release gate (acceptance #8)", () => {
  it("exit 0 when every case passes (rate 1.0 >= 0.90)", async () => {
    const deps: CliDeps = { agent: fakeAgent(), renderEval: fakeRenderEval(true) };
    const outcome = await e2eRun({ corpus: true }, deps);

    expect(outcome.exitCode).toBe(0);
    const results = outcome.result as unknown[];
    // The framework-owned corpus has at least the two worked-example tasks.
    expect(results.length).toBeGreaterThanOrEqual(2);
  });

  it("exit 1 when render-eval fails the whole corpus (rate 0.0 < 0.90) — blocks the release", async () => {
    const deps: CliDeps = { agent: fakeAgent(), renderEval: fakeRenderEval(false) };
    const outcome = await e2eRun({ corpus: true }, deps);
    expect(outcome.exitCode).toBe(1);
  });

  it("honors a threshold override: a passing corpus under an impossible threshold blocks", async () => {
    const deps: CliDeps = { agent: fakeAgent(), renderEval: fakeRenderEval(true) };
    // rate is 1.0, but >1 is impossible, so the gate can never pass.
    const outcome = await e2eRun({ corpus: true, threshold: 1.0001 }, deps).catch((e) => e);
    // threshold > 1 is rejected by the CorpusPassRate schema (min/max 0..1) — fail loud at the boundary.
    expect(outcome).toBeInstanceOf(Error);
  });
});

// ── FR-013: the SHIPPED gate defaults to the REAL render-eval, not a pass-through ───────────────
// The gap this closes: `runDepsFrom` used to default to `alwaysPassEntry`, so the corpus/release gate
// never actually ran render-faithfulness — a budget-passing but UNFAITHFUL page would pass. These
// tests drive the DEFAULT resolver (no injected `renderEval`) so the REAL `makeRenderEvalEntry` runs,
// and prove an unfaithful produced repo fails the case overall (and thus the corpus gate).

/** The FR-013 fixture task (lives under fixtures/, NOT the shipped corpus root). */
const UNFAITHFUL_TASK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
  "tasks",
  "unfaithful-page.yaml",
);

describe("resolveRenderEvalEntry — the shipped gate defaults to the REAL render-eval (FR-013)", () => {
  it("an injected entry always wins (the seam callers are unaffected)", () => {
    const injected = fakeRenderEval(false);
    expect(resolveRenderEvalEntry({ agent: fakeAgent(), renderEval: injected }, {})).toBe(injected);
  });

  it("with NO injected entry the release gate resolves the REAL entry (not the pass-through)", () => {
    const entry = resolveRenderEvalEntry({ agent: fakeAgent() }, { corpus: true });
    // NOT the pass-through stub — the real adapter that walks the produced repo through render-eval.
    expect(entry).not.toBe(alwaysPassEntry);
  });

  it("a `--keep-sandbox` dry run still defaults to the pass-through (the debugging escape hatch)", () => {
    const entry = resolveRenderEvalEntry({ agent: fakeAgent() }, { keepSandbox: true });
    expect(entry).toBe(alwaysPassEntry);
  });
});

describe("e2eRun DEFAULT gate over the REAL render-eval — an unfaithful page fails overall (FR-013)", () => {
  it("single case: budget PASSES but the REAL render-eval strips a fabricated claim → exit 1", async () => {
    // No `renderEval` injected → the gate resolves `makeRenderEvalEntry()` itself. The offline agent
    // writes nothing (budget within every ceiling), but the fixture's render-eval case cites a
    // fabricated URI grounding never returns, so the REAL faithfulness gate strips it and the
    // artifact-boundary handoff returns `{pass:false}`.
    const deps: CliDeps = { agent: fakeAgent() };
    const outcome = await e2eRun({ taskFile: UNFAITHFUL_TASK }, deps);

    const result = outcome.result as { pass: boolean; budgetPass: boolean; renderEval: boolean };
    expect(result.budgetPass).toBe(true); // every budget ceiling met…
    expect(result.renderEval).toBe(false); // …but the REAL render-eval failed the produced page…
    expect(result.pass).toBe(false); // …so the case does NOT pass overall (PASS_REQUIRES_BOTH).
    expect(outcome.exitCode).toBe(1); // the gate blocks the release (never users — FR-015/016).
  });

  it("corpus path: a budget-passing but unfaithful case drops the pass-rate below threshold → gate blocks", async () => {
    // Drive the corpus gate's SHIPPED machinery over the unfaithful case with the REAL entry: the case
    // fails, so a one-case corpus is rate 0.0 < 0.90 and the release gate blocks. This exercises exactly
    // the `runTrajectory → makeRenderEvalEntry → corpusPassRate` path `e2eRun --corpus` runs.
    const task = await loadTask(UNFAITHFUL_TASK);
    const runDeps = {
      runAgent: (prompt: string, sandbox: import("../src/sandbox.js").Sandbox) =>
        recordAgentRun(fakeAgent(), prompt, { sandbox }),
      handoff: makeHandoff(makeRenderEvalEntry()),
    };
    const result = await runTrajectory(task, runDeps);
    expect(result.budgetPass).toBe(true);
    expect(result.renderEval).toBe(false);
    expect(result.pass).toBe(false);

    const gate = corpusPassRate([result], 0.9);
    expect(gate.gatePass).toBe(false);
    expect(gate.blocks).toBe("cli-console-release");
  });
});

describe("evalRun — the render-faithfulness verb seam (contracts/cli.md)", () => {
  it("exit 0 informationally (no --gate) even if the verdict is consulted", async () => {
    const outcome = await evalRun({}, alwaysPassEntry);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.result.pass).toBe(true);
  });

  it("--gate maps a failing verdict to exit 1 (FR-007); the judge never flips it", async () => {
    const failing: RenderEvalEntry = { evaluateSandbox: async () => ({ pass: false }) };
    const outcome = await evalRun({ gate: true }, failing);
    expect(outcome.exitCode).toBe(1);
    expect(outcome.result.pass).toBe(false);
  });

  it("--gate with a passing verdict is exit 0", async () => {
    const outcome = await evalRun({ gate: true }, alwaysPassEntry);
    expect(outcome.exitCode).toBe(0);
  });
});
