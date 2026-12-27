/**
 * @ever-zero/e2e — the trajectory runner (FR-009/012) + the `TrajectoryHarness` surface (FR-014).
 *
 * Uses a *trajectory* model (tool-calls / files / turns / errors /
 * wall-clock + pass-rate gate) — implemented in TS (§9.1/§76.1). The `0` agent
 * under test is driven through the injected `AgentProvider` seam, never a hard-wired vendor
 * (NFR-007). The two harnesses meet EXACTLY ONCE here, at the artifact boundary (`handoff`).
 */

import type { AgentProvider, GenOpts } from "@ever-zero/core";
import { isToolCall } from "@ever-zero/core";

import { evaluateBudget, budgetPass, type BudgetBreakdown } from "./budget.js";
import { corpusPassRate } from "./corpus.js";
import { openSandbox, type OpenSandboxOptions, type Sandbox } from "./sandbox.js";
import {
  overallPass,
  type CorpusPassRate,
  type TrajectoryActuals,
  type TrajectoryResult,
  type TrajectoryTask,
} from "./schemas.js";

/** A render-eval verdict at the artifact boundary. Only `.pass` crosses into the trajectory side. */
export interface RenderEvalVerdict {
  readonly pass: boolean;
}

/** The dependencies a single trajectory run is injected with (the contract's `deps`). */
export interface RunDeps {
  /** Drive the agent against the prompt inside the sandbox, recording actuals (FR-012). */
  runAgent(prompt: string, sandbox: Sandbox): Promise<TrajectoryActuals>;
  /** The SINGLE coupling to the render harness (FR-013/014): one call per case, one-directional. */
  handoff(sandbox: Sandbox): Promise<RenderEvalVerdict>;
}

/** Options threaded from the CLI (`--seed`, `--keep-sandbox`). */
export interface RunOptions {
  /** Pin the agent seed for variance control (edge case Q4). */
  readonly seed?: number;
  /** Do not dispose the fixture after the run (debugging only; default disposes — FR-011). */
  readonly keepSandbox?: boolean;
  /**
   * Cancellation for a long/stuck run. Forwarded to the agent recorder (the adapter aborts its
   * stream); the sandbox is still disposed in `finally` (FR-011). Absent ⇒ no cancellation, the
   * current behavior.
   */
  readonly signal?: AbortSignal;
  /**
   * Sandbox-open knobs (temp prefix, `requireFixture`). Defaults preserve current behavior; lets a
   * caller demand the fixture exist before a run rather than silently seeding an empty tree.
   */
  readonly sandbox?: OpenSandboxOptions;
}

/**
 * Run ONE task in its ephemeral sandbox, record actuals against the per-task budget, then hand the
 * produced repo to render-eval. `pass = budgetPass && renderEval` (FR-013/014, PASS_REQUIRES_BOTH).
 *
 * The sandbox is ALWAYS disposed in `finally` (unless `keepSandbox`), even if `runAgent`/`handoff`
 * throws — a fixture never leaks across runs (FR-011).
 */
export async function runTrajectory(
  task: TrajectoryTask,
  deps: RunDeps,
  options: RunOptions = {},
): Promise<TrajectoryResult> {
  const sandbox = await openSandbox(task.sandboxFixture, options.sandbox);
  try {
    const actuals = await deps.runAgent(task.prompt, sandbox);
    const breakdown: BudgetBreakdown = evaluateBudget(actuals, task.budget);
    const okBudget = budgetPass(breakdown);

    // The artifact boundary (FR-014): the ONLY place trajectory reads render quality.
    const verdict = await deps.handoff(sandbox);
    const renderEval = verdict.pass;

    return {
      task: task.id,
      actuals,
      budgetPass: okBudget,
      renderEval,
      // BOTH required (FR-013, PASS_REQUIRES_BOTH) — derived from the single pass rule.
      pass: overallPass({ budgetPass: okBudget, renderEval }),
    };
  } finally {
    if (!options.keepSandbox) await sandbox.dispose().catch(() => {});
  }
}

/**
 * The `TrajectoryHarness` surface (contracts/trajectory.contract.ts): `runTrajectory` + the corpus
 * pass-rate rollup. Constructed over the injected `AgentProvider` so no vendor is hard-wired.
 */
export interface TrajectoryHarness {
  runTrajectory(
    task: TrajectoryTask,
    deps: RunDeps,
    options?: RunOptions,
  ): Promise<TrajectoryResult>;
  corpusPassRate(results: TrajectoryResult[], threshold?: number): CorpusPassRate;
}

/**
 * Build a trajectory harness bound to an `AgentProvider`. The provider is the `0` agent under test;
 * it is one swappable field (Principle 2/NFR-007), not baked in.
 *
 * TODO(M5): the default `runAgent` instrumentation (counting tool calls, turns, files touched,
 * errors, wall-clock) is adapter-internal — the AgentProvider seam deliberately keeps the
 * plan→act→observe tool loop OFF its surface (see @ever-zero/core agent-provider.ts D2/C4). Until an
 * adapter exposes a trajectory trace, callers inject their own `RunDeps.runAgent`. The provider is
 * held so future adapters can attach a recording wrapper here without changing this surface.
 */
export function createTrajectoryHarness(
  agent: AgentProvider,
): TrajectoryHarness {
  // `agent` is held for the future default `runAgent` wrapper (TODO M5); referenced so the
  // binding is real and not dropped by `noUnusedLocals`-style lint.
  void agent;
  return {
    runTrajectory,
    corpusPassRate,
  };
}

/** Options for {@link recordAgentRun}; every field defaults to the current behavior. */
export interface RecordAgentRunOptions {
  /** Pin the agent seed for reproducibility (forwarded as `GenOpts.seed`). */
  readonly seed?: number;
  /** Cancellation forwarded as `GenOpts.signal`; an aborted stream is recorded as an error, not a throw. */
  readonly signal?: AbortSignal;
  /**
   * The sandbox the agent writes into. When present, the recorder snapshots the file tree BEFORE the
   * run and diffs it after, populating `filesTouched` with the REAL changed paths (the §9.1 anti-thrash
   * dimension, AS-9). Absent ⇒ `filesTouched` stays `[]` (the prior behaviour — no fs to diff).
   */
  readonly sandbox?: Sandbox;
}

/**
 * Drive the agent's REAL streaming seam and record actuals from it:
 *   - `toolCalls`  — the number of `{ kind: "tool-call" }` deltas the bounded render loop emitted
 *     (§16b.3); a pure template-fill render emits none (count 0), exactly as before.
 *   - `filesTouched` — when a {@link RecordAgentRunOptions.sandbox} is supplied, the REAL set of paths
 *     that changed in the sandbox tree across the run (snapshot-before / diff-after). Otherwise `[]`.
 *   - `turns`/`errors`/`wallMs` — one terminal `final` is a turn; a thrown/aborted stream is an error.
 *
 * Backward-compatible: called as `recordAgentRun(agent, prompt)` it behaves exactly as before
 * (`toolCalls: 0` only because no tool-call deltas are emitted, `filesTouched: []` because no sandbox
 * was given). Passing {@link RecordAgentRunOptions} forwards `seed`/`signal` as `GenOpts` to the stream
 * (reproducible / cancellable — the §76.1 `--seed` lever) and opts into the fs diff via `sandbox`.
 */
export async function recordAgentRun(
  agent: AgentProvider,
  prompt: string,
  options: RecordAgentRunOptions = {},
): Promise<TrajectoryActuals> {
  let turns = 0;
  let toolCalls = 0;
  let errors = 0;
  const startedAt = Date.now();
  // Snapshot the sandbox tree BEFORE the agent runs so a post-run diff yields the touched paths.
  const before = options.sandbox ? await options.sandbox.snapshot() : undefined;
  // Only build a GenOpts when something is actually pinned, so the no-arg call path is identical to
  // before (the adapter sees `undefined`, not an empty options object).
  const genOpts: GenOpts | undefined =
    options.seed !== undefined || options.signal !== undefined
      ? { seed: options.seed, signal: options.signal }
      : undefined;
  try {
    // Touch the real streaming seam so the shape is verified; one terminal `final` ends it. Call
    // with a SINGLE arg when nothing is pinned so the no-options path is byte-identical to before
    // (the adapter — and any spy — sees `stream(prompt)`, not `stream(prompt, undefined)`).
    const stream = genOpts === undefined ? agent.stream(prompt) : agent.stream(prompt, genOpts);
    for await (const delta of stream) {
      if (isToolCall(delta)) toolCalls += 1;
      else if (delta.kind === "final") turns += 1;
    }
  } catch {
    errors += 1;
  }
  // Diff the sandbox AFTER the run — the real `filesTouched` actual the budget ceiling bounds (AS-9).
  const filesTouched = before && options.sandbox ? await options.sandbox.diffSince(before) : [];
  return {
    toolCalls,
    filesTouched,
    turns,
    errors,
    wallMs: Date.now() - startedAt,
  };
}
