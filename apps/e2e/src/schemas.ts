/**
 * @ever-zero/e2e — Zod-via-Standard-Schema entities for the CLI-trajectory harness.
 * Feature 017-eval-harnesses · mirrors docs/specs/017-eval-harnesses/contracts/trajectory.contract.ts.
 *
 * These are the runtime schemas the contract sketches; Zod keeps the validator swappable
 * (Valibot/ArkType) via Standard Schema (Appendix L.3). Nothing here imports a model/git
 * vendor — the trajectory harness reaches capabilities only through the injected seams.
 */

import { z } from "zod";

import { FIXTURE_SCHEME } from "./sandbox.js";

// ── Task + budget (FR-010) — §76.1 worked-example ceilings are illustrative ───
export const TrajectoryBudget = z
  .object({
    toolCalls: z.number().int().positive().describe("max tool calls, e.g. <= 12"),
    filesTouched: z.number().int().positive().describe("max files touched, e.g. <= 4"),
    turns: z.number().int().positive().describe("max agent turns, e.g. <= 6"),
    wallMs: z.number().int().positive().describe("wall-clock ceiling in ms, e.g. <= 90_000"),
  })
  .describe("Per-task budget ceilings (FR-010); every ceiling must be a positive integer.");
export type TrajectoryBudget = z.infer<typeof TrajectoryBudget>;

/**
 * The §76.1 worked-example budget — the illustrative ceilings the `add-contact-form` task ships
 * with. Exported so callers can author a task in code (not only YAML) against a known-good default,
 * and so the docs/tests reference ONE constant instead of re-typing the four numbers.
 */
export const WORKED_EXAMPLE_BUDGET: TrajectoryBudget = TrajectoryBudget.parse({
  toolCalls: 12,
  filesTouched: 4,
  turns: 6,
  wallMs: 90_000,
});

export const TrajectoryTask = z
  .object({
    id: z.string().min(1).describe('stable task id, e.g. "add-contact-form"'),
    prompt: z
      .string()
      .min(1)
      .describe('the agent instruction, e.g. "add a contact form to /contact"'),
    // ephemeral data repo (FR-011, NFR-006) — the scheme constant is the single source of truth.
    sandboxFixture: z
      .string()
      .startsWith(FIXTURE_SCHEME, `sandbox fixture must use the ${FIXTURE_SCHEME} scheme (NFR-006)`)
      .describe("fixture:// ref of the throwaway sandbox repo"),
    budget: TrajectoryBudget,
  })
  .describe("One trajectory eval case (FR-010); validated at load so a malformed task never runs.");
export type TrajectoryTask = z.infer<typeof TrajectoryTask>;

// ── Recorded actuals (FR-012) ────────────────────────────────────────────────
export const TrajectoryActuals = z.object({
  toolCalls: z.number().int().nonnegative(),
  filesTouched: z.array(z.string()),
  turns: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative(),
  wallMs: z.number().int().nonnegative(),
});
export type TrajectoryActuals = z.infer<typeof TrajectoryActuals>;

// ── Result (FR-012/013/014) — pass requires BOTH budget AND render-eval ───────
export const TrajectoryResult = z.object({
  task: z.string(),
  actuals: TrajectoryActuals,
  budgetPass: z.boolean(), // every actual <= its ceiling
  renderEval: z.boolean(), // FR-013 — the artifact-boundary handoff verdict (RenderEvalResult.pass)
  pass: z.boolean(), // = budgetPass && renderEval
});
export type TrajectoryResult = z.infer<typeof TrajectoryResult>;

// ── Corpus gate (FR-015/016) ─────────────────────────────────────────────────

/**
 * The ratified corpus pass-rate threshold. Resolves the contract's
 * `[NEEDS CLARIFICATION: ratified constant]` to the §76.1 worked-example value (>= 0.90).
 */
export const DEFAULT_CORPUS_THRESHOLD = 0.9 as const;

export const CorpusPassRate = z.object({
  total: z.number().int().positive(),
  passed: z.number().int().nonnegative(),
  rate: z.number().min(0).max(1),
  threshold: z.number().min(0).max(1).default(DEFAULT_CORPUS_THRESHOLD),
  gatePass: z.boolean(), // rate >= threshold
  blocks: z.enum(["cli-console-release"]).nullable(), // blocks the RELEASE, not users
});
export type CorpusPassRate = z.infer<typeof CorpusPassRate>;

/**
 * INVARIANT (trajectory.test): TrajectoryResult.pass === (budgetPass && renderEval).
 * Re-exported as a value so the test can assert against it.
 */
export const PASS_REQUIRES_BOTH = true as const;

/**
 * The single definition of the overall pass rule (FR-013/014): a case passes iff BOTH the budget
 * gate and the render-eval handoff pass. The runner derives `TrajectoryResult.pass` from this, so the
 * `PASS_REQUIRES_BOTH` invariant lives in ONE place instead of being re-`&&`-ed at each call site.
 */
export function overallPass(parts: {
  readonly budgetPass: boolean;
  readonly renderEval: boolean;
}): boolean {
  return parts.budgetPass && parts.renderEval;
}
