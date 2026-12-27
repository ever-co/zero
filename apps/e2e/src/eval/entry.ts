/**
 * @ever-zero/eval (co-located in apps/e2e) — the `RenderEvalEntry` adapter for the trajectory handoff.
 *
 * `handoff.ts` defines the INJECTED `RenderEvalEntry` seam (the single coupling between the two
 * harnesses) and ships two trivial entries: `alwaysPassEntry` (dry runs) and `alwaysFailEntry`
 * (fail-closed default). This adapter is the REAL one the §017 contract's `TODO(M2)` promised: it wraps
 * `runRenderEval` so the trajectory runner's artifact-boundary handoff actually runs render-eval over
 * what the agent left in the sandbox — an unfaithful page now FAILS the gate instead of silently
 * passing (FR-013/014).
 *
 * It is the build's resolved bridge: `apps/e2e`'s CLI/wiring passes this in so `handoff.ts` keeps no
 * dependency on the harness internals (the coupling stays a function call).
 */

import type { RenderEvalEntry } from "../handoff.js";
import { runRenderEval, type RunRenderEvalOptions } from "./harness.js";

/**
 * Build the production {@link RenderEvalEntry} backed by {@link runRenderEval}. The narrowing to
 * `{ pass }` happens in `makeHandoff` (NFR-010), so this returns the full verdict and lets the boundary
 * keep only the boolean.
 *
 * @param options corpus dir / a11y-checker overrides forwarded to {@link runRenderEval}
 */
export function makeRenderEvalEntry(options: RunRenderEvalOptions = {}): RenderEvalEntry {
  return {
    async evaluateSandbox(input: { cwd: string; fixture: string }) {
      const verdict = await runRenderEval({ cwd: input.cwd, fixture: input.fixture }, options);
      return { pass: verdict.pass };
    },
  };
}
