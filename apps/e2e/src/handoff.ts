/**
 * @ever-zero/e2e — the artifact-boundary handoff (FR-013/014, NFR-010).
 *
 * The SINGLE coupling between the two harnesses. The trajectory runner hands the produced sandbox
 * repo to the render-faithfulness harness (`@ever-zero/eval`) and reads back ONLY `RenderEvalResult.pass`.
 * It is one-directional and called exactly once per case: no other trajectory field references render
 * quality, and the render harness never reaches back into the trajectory side (NFR-010 invariant).
 *
 * The render harness is INJECTED (`RenderEvalEntry`) rather than imported, so:
 *   (a) `apps/e2e` typechecks without a build-time edge into `@ever-zero/eval` internals, and
 *   (b) the judge/checker vendor stays swappable behind the seam (NFR-007).
 */

import type { RenderEvalVerdict } from "./runner.js";
import type { Sandbox } from "./sandbox.js";

/**
 * The narrow slice of the render harness the boundary needs: produce the projection the agent left
 * in the sandbox and run render-eval over it, returning the combined verdict's `.pass`.
 *
 * The real implementation lives in `@ever-zero/eval` (`runRenderEval`); it is passed in by the CLI/wiring
 * so this module carries no dependency on the eval package's internals (the single coupling stays a
 * function call, FR-014).
 */
export interface RenderEvalEntry {
  /** Run render-eval over what the agent produced in `sandbox`. Returns the combined verdict. */
  evaluateSandbox(input: {
    /** The throwaway repo the agent just wrote into. */
    cwd: string;
    /** The fixture ref, for provenance/logging. */
    fixture: string;
  }): Promise<RenderEvalVerdict>;
}

/**
 * Build the `handoff(sandbox) → RenderEvalVerdict` closure the runner calls once per case (FR-013).
 * Keeping it a factory makes the single-coupling-point auditable: the runner gets one function and
 * cannot reach any other part of the render harness.
 */
export function makeHandoff(entry: RenderEvalEntry) {
  return async function handoff(sandbox: Sandbox): Promise<RenderEvalVerdict> {
    const verdict = await entry.evaluateSandbox({ cwd: sandbox.cwd, fixture: sandbox.fixture });
    // Narrow to EXACTLY `{ pass }` so no other render field can leak across the single coupling
    // (NFR-010): only the boolean verdict crosses into the trajectory side, regardless of what the
    // injected entry returned.
    return { pass: verdict.pass };
  };
}

/**
 * A render-eval entry that always passes — used by tests and `--keep-sandbox` dry runs where no real
 * eval is wired. NOT for the release gate: the shipped `0 e2e run` / `--corpus` path now defaults to
 * the REAL `@ever-zero/eval` adapter (`makeRenderEvalEntry`, wired at the CLI seam in `cli.ts`
 * `resolveRenderEvalEntry`), so an unfaithful produced page actually FAILS the corpus gate (FR-013).
 * This pass-through remains ONLY for dry runs (`--keep-sandbox`) and the seam unit tests.
 */
export const alwaysPassEntry: RenderEvalEntry = {
  async evaluateSandbox() {
    return { pass: true };
  },
};

/**
 * A render-eval entry that always FAILS (the fail-closed counterpart of {@link alwaysPassEntry}).
 * Use it as a SAFE default where wiring a real eval is mandatory: a forgotten injection then fails
 * the gate loudly instead of silently passing every page. Tests of the fail path also use it.
 */
export const alwaysFailEntry: RenderEvalEntry = {
  async evaluateSandbox() {
    return { pass: false };
  },
};
