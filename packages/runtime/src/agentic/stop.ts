/**
 * Stop-condition constructors — the trajectory budget that bounds the render tool loop (027, §9.1).
 *
 * Mirrors AI SDK 6's `stopWhen` terminators (`stepCountIs`, `hasToolCall`, `isLoopFinished`). The
 * render layer MUST set a `stopWhen` so the loop can never thrash unbounded — the SAME trajectory
 * budget (tool-call count / turns / errors) as the `0` console agent (§9.1, FR-013, NFR-005).
 *
 * These mirror `@ever-zero/core`'s `agentic/loop.ts` stop-condition constructors STRUCTURALLY; the
 * guards/resolvers added here keep parity with that contract. DIVERGENCE, tracked together with
 * `agentic/contracts.ts`: `@ever-zero/core` now exports equivalent constructors, but the parity collapse
 * waits on the same contract-alignment pass (core's agentic shapes diverge — readonly modifiers,
 * `PolicyGateHook`, a different `ModelRef`), so it is a design call, not a behavior-neutral
 * drop-in.
 *
 * Grounding: §9.1 (the trajectory budget), §16b.3 (stopWhen default stepCountIs(20)).
 */

import type { StopCondition } from './contracts.js';

/** The render-layer default trajectory budget (§16b.3): cap at 20 steps. */
export const DEFAULT_STEP_BUDGET = 20;

/**
 * Is `n` a usable step-count budget — a positive, finite integer (§9.1)? A budget that is zero,
 * negative, fractional, or non-finite cannot bound a loop meaningfully. {@link stepCountIs} stays
 * permissive (it does not throw, preserving its existing behavior); a caller that wants to reject a
 * bad budget up front uses this guard. Mirrors `@ever-zero/core`'s `isValidStepCount` (M0 parity).
 */
export function isValidStepCount(n: number): boolean {
  return Number.isInteger(n) && n > 0;
}

/** stepCountIs(N) — cap the loop at N steps (the trajectory budget, §9.1). */
export function stepCountIs(n: number): StopCondition {
  return { kind: 'stepCount', n };
}

/** hasToolCall(name) — stop once the model requests the named tool (§16b.3). */
export function hasToolCall(name: string): StopCondition {
  return { kind: 'hasToolCall', name };
}

/** isLoopFinished() — stop once the model emits a terminal output (§16b.3). */
export function isLoopFinished(): StopCondition {
  return { kind: 'isLoopFinished' };
}

/** The default render stopWhen when a route does not declare one (FR-013). */
export const DEFAULT_STOP: StopCondition = stepCountIs(DEFAULT_STEP_BUDGET);

/**
 * Structural guard that a value is a well-formed {@link StopCondition} — one of the three
 * discriminated terminators with the right payload. Lets a runner validate a `stopWhen` arriving
 * from untyped route/output-mode config before driving the loop with it. Mirrors `@ever-zero/core`'s
 * `isStopCondition` (M0 parity).
 */
export function isStopCondition(value: unknown): value is StopCondition {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as { kind?: unknown; n?: unknown; name?: unknown };
  switch (c.kind) {
    case 'stepCount':
      return typeof c.n === 'number';
    case 'hasToolCall':
      return typeof c.name === 'string';
    case 'isLoopFinished':
      return true;
    default:
      return false;
  }
}

/**
 * Resolve an OPTIONAL `stopWhen` to a concrete {@link StopCondition}, falling back to
 * {@link DEFAULT_STOP} (`stepCountIs(20)`) when none was supplied. Encapsulates the "default budget"
 * rule so callers do not re-derive `opts.stopWhen ?? DEFAULT_STOP`. Mirrors `@ever-zero/core`'s
 * `resolveStopCondition` (M0 parity).
 */
export function resolveStopCondition(stopWhen?: StopCondition): StopCondition {
  return stopWhen ?? DEFAULT_STOP;
}
