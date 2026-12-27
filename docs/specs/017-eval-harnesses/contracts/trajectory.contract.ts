/**
 * Contract: CLI-trajectory harness (@ever-zero/e2e)
 * Feature 017-eval-harnesses · traces FR-009..017, NFR-006
 *
 * Uses a *trajectory* model (tool-calls, files, turns,
 * errors, wall-clock; sandbox; pass-rate gate) — implemented in TS
 * (§9.1/§76.1). The two harnesses meet EXACTLY ONCE, at the artifact boundary
 * (`renderEval`); they otherwise share no gate and no budget (FR-014, NFR-010).
 *
 * AS-BUILT (apps/e2e/src/): this contract is implemented in `schemas.ts` (TrajectoryBudget/
 * Task/Actuals/Result, CorpusPassRate) with these ADDITIVE members beyond the sketch below,
 * all backward-compatible (FR-024..029):
 *   - schemas.ts: `DEFAULT_CORPUS_THRESHOLD = 0.9` (ratifies the threshold clarification),
 *     `WORKED_EXAMPLE_BUDGET = {12,4,6,90_000}`, `overallPass({budgetPass,renderEval})`,
 *     `PASS_REQUIRES_BOTH`; tightened `id`/`prompt` min(1); the `sandboxFixture` scheme uses the
 *     `FIXTURE_SCHEME` constant.
 *   - budget.ts: `BUDGET_DIMENSIONS` table + `evaluateBudget`/`budgetPass`/`withinBudget`/
 *     `failedDimensions`/`explainBudget`.
 *   - sandbox.ts: `openSandbox`/`withSandbox` (OS-tmpdir fixture copy; isomorphic-git path TODO M5),
 *     `OpenSandboxOptions {prefix?, requireFixture?}`, `fixtureName` guard.
 *   - corpus.ts: `corpusPassRate(results, threshold | {threshold?, isPass?})` — empty-corpus + range guards.
 *   - handoff.ts: the boundary is an INJECTED `RenderEvalEntry.evaluateSandbox({cwd,fixture}) → {pass}`
 *     (FR-024) rather than a direct `RenderEvalResult` import; `makeHandoff` narrows to `{pass}`;
 *     `alwaysPassEntry` (dry-run) / `alwaysFailEntry` (fail-closed). The `Sandbox` shape below matches.
 *   - runner.ts: `recordAgentRun` drives `AgentProvider.stream` (turns/errors/wall real;
 *     toolCalls/filesTouched stubbed 0 pending M5); `RunOptions {seed?, keepSandbox?, signal?, sandbox?}`.
 */
import { z } from "zod";
import type { RenderEvalResult } from "./render-eval.contract";

// ── Task + budget (FR-010) — §76.1 worked example values are illustrative ─────
export const TrajectoryBudget = z.object({
  toolCalls: z.number().int().positive(),     // e.g. <= 12
  filesTouched: z.number().int().positive(),  // e.g. <= 4
  turns: z.number().int().positive(),         // e.g. <= 6
  wallMs: z.number().int().positive(),        // e.g. <= 90_000
});

export const TrajectoryTask = z.object({
  id: z.string(),                              // "add-contact-form"
  prompt: z.string(),                          // "add a contact form to /contact, wired to the email tool"
  sandboxFixture: z.string().startsWith("fixture://"),  // ephemeral data repo (FR-011, NFR-006)
  budget: TrajectoryBudget,
});
export type TrajectoryTask = z.infer<typeof TrajectoryTask>;

// ── Recorded actuals (FR-012) ────────────────────────────────────────────────
export const TrajectoryActuals = z.object({
  toolCalls: z.number().int().nonnegative(),
  filesTouched: z.array(z.string()),
  turns: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative(),
  wallMs: z.number().int().nonnegative(),
});

// ── Result (FR-012/013/014) — pass requires BOTH budget AND render-eval ───────
export const TrajectoryResult = z.object({
  task: z.string(),
  actuals: TrajectoryActuals,
  budgetPass: z.boolean(),     // every actual <= its ceiling
  renderEval: z.boolean(),     // FR-013 — the artifact-boundary handoff verdict (RenderEvalResult.pass)
  pass: z.boolean(),           // = budgetPass && renderEval
});
export type TrajectoryResult = z.infer<typeof TrajectoryResult>;

// ── Corpus gate (FR-015/016) ─────────────────────────────────────────────────
export const CorpusPassRate = z.object({
  total: z.number().int().positive(),
  passed: z.number().int().nonnegative(),
  rate: z.number().min(0).max(1),
  threshold: z.number().min(0).max(1).default(0.9),  // RATIFIED: DEFAULT_CORPUS_THRESHOLD = 0.9 (apps/e2e/src/schemas.ts); overridable per-call/--threshold
  gatePass: z.boolean(),                              // rate >= threshold
  blocks: z.enum(["cli-console-release"]).nullable(), // blocks the RELEASE, not users
});
export type CorpusPassRate = z.infer<typeof CorpusPassRate>;

/**
 * The trajectory harness surface. The sandbox + GitProvider are injected so the runner
 * NEVER reaches a production repo/DB (NFR-006, P4). `handoff` is the SINGLE coupling to
 * the render harness (FR-014): one-directional, called once per case.
 */
export interface TrajectoryHarness {
  /** Run one task in its ephemeral sandbox, record actuals, then hand off to render-eval. */
  runTrajectory(
    task: TrajectoryTask,
    deps: {
      runAgent(prompt: string, sandbox: Sandbox): Promise<TrajectoryActuals>;
      handoff(sandbox: Sandbox): Promise<RenderEvalResult>;   // FR-013 — the one boundary
    },
  ): Promise<TrajectoryResult>;

  /** Aggregate a corpus run into the release gate (FR-015). */
  corpusPassRate(results: TrajectoryResult[], threshold?: number): CorpusPassRate;
}

export interface Sandbox {
  fixture: string;                 // "fixture://acme-careers"
  cwd: string;                     // throwaway fs path — disposed after the run
  dispose(): Promise<void>;        // ephemeral (FR-011)
}

/**
 * INVARIANT (trajectory.test): TrajectoryResult.pass === (budgetPass && renderEval).
 * A run that blows any ceiling fails even if the page would pass render-eval (FR-009);
 * a run inside budget whose page fails render-eval also fails (FR-013).
 *
 * LOOP CEILING (FR-017): an autonomous `0 loop` run is itself bound by a TrajectoryBudget,
 * so a runaway loop is caught by the same limits.
 */
export const PASS_REQUIRES_BOTH = true as const;
