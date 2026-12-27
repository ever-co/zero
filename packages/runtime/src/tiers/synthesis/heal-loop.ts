/**
 * The bounded self-healing compile loop for Tier-3 codegen (029, §9.3).
 *
 * `createHealController(deps).heal(intent, ctx)` runs the Tier-3 pipeline as a bounded retry loop:
 * on any failure it re-prompts the Agent with the EXACT error, regenerates with escalated params
 * (temperature +δ; optional model bump on the final attempt), and loops until success OR the dual
 * bound (N≈3 AND the §25 budget — whichever binds first) is exhausted, then falls back to the
 * constrained DSL / Tier-2 template — never broken code. The passing artifact is cached + promoted,
 * healed at most once. Every attempt passes the SAME immutable §58 profile; a retry never bypasses
 * the gate. A `HealEvent` is emitted per attempt and per fallback. `heal` NEVER throws on a
 * generation failure — it falls back.
 *
 * The loop ORCHESTRATES the consumed seams; it imports no vendor (NFR-007, P8). It runs ONLY on the
 * cold Tier-3 miss path (FR-013, NFR-002) — a cache hit or a cheap tier never reaches here.
 *
 * Grounding: §9.3 (self-healing on compile failure), §9, §58, §25, §26, FR-001..012, NFR-001/003.
 */

import { runAttempt } from './attempt.js';
import { checkBudget } from './budget.js';
import { modelBumped, paramsFor } from './escalation.js';
import { attemptEvent, outcomeEvent } from './events.js';
import { selectFallback } from './fallback.js';
import { classify, isRepromptable } from './feedback.js';
import { fallbackOutcome, passOutcome } from './outcome.js';
import type {
  CompileError,
  HealContext,
  HealController,
  HealControllerDeps,
  HealOutcome,
  ModelRef,
  Tier3Intent,
} from './contracts.js';

/** The base model the escalation policy escalates FROM. Defaults to a stable pinned model id. */
const DEFAULT_BASE_MODEL: ModelRef = { id: 'base', version: '1' };

/**
 * Construct a HealController wired to its consumed seams (DI; no vendor referenced — P8, NFR-007).
 * Pass an optional `baseModel` so the escalation policy escalates from the route's pinned model.
 */
export function createHealController(
  deps: HealControllerDeps,
  baseModel: ModelRef = DEFAULT_BASE_MODEL,
): HealController {
  return {
    async heal(intent: Tier3Intent, ctx: HealContext): Promise<HealOutcome> {
      const { budget, policy, profile, routeId } = ctx;
      const attempts = Math.max(1, budget.maxAttempts);
      let lastError: CompileError | undefined;

      for (let index = 1; index <= attempts; index++) {
        const params = paramsFor(policy, index, attempts, baseModel);

        // Budget gate BEFORE the attempt — stop early rather than overrun (FR-008, NFR-004).
        const gate = checkBudget(budget, index, params);
        if (!gate.proceed) {
          const fallback = await selectFallback(deps.fallback, intent, gate.reason);
          const outcome = fallbackOutcome(fallback, index - 1);
          deps.emit(outcomeEvent({ routeId, outcome }));
          return outcome;
        }

        // On a retry, only re-prompt with a usable diagnostic (FR-002, FR-014); a degenerate error
        // (no specific message) short-circuits to the fallback rather than blind resampling.
        const feedback = index > 1 ? lastError : undefined;
        if (index > 1 && feedback && !isRepromptable(feedback)) {
          const fallback = await selectFallback(deps.fallback, intent, 'attempts-exhausted');
          const outcome = fallbackOutcome(fallback, index - 1);
          deps.emit(outcomeEvent({ routeId, outcome }));
          return outcome;
        }

        const result = await runAttempt({
          intent,
          params,
          profile, // the SAME immutable profile every attempt (FR-011, NFR-003)
          deps,
          ...(feedback ? { feedback } : {}),
        });

        if (result.ok) {
          // When the OPT-IN last-attempt model bump produced this passing artifact, pin it to the
          // ESCALATED model-version in the §10 cache key (FR-005a/FR-009a) so a base-model request
          // does not falsely hit it — the documented opt-in cost (Clarification #5). Off by default
          // ⇒ no escalated version ⇒ the artifact keys identically to a first-pass one (FR-009).
          const escalatedModelVersion = modelBumped(policy, index, attempts)
            ? params.model.version
            : undefined;
          // Build the outcome FIRST so the artifact carries its final provenance + (when the bump
          // applied) the escalated-model cache key, then cache THAT exact artifact so the cached
          // entry and the served outcome key identically (healed at most once, §8).
          const outcome = passOutcome(result.artifact, index, escalatedModelVersion);
          if (outcome.kind !== 'fallback') await deps.cache.put(outcome.artifact);
          deps.emit(
            attemptEvent({ routeId, index, temperature: params.temperature, policy, attempts }),
          );
          deps.emit(outcomeEvent({ routeId, outcome }));
          return outcome;
        }

        lastError = result.error;
        deps.emit(
          attemptEvent({
            routeId,
            index,
            temperature: params.temperature,
            policy,
            attempts,
            stage: result.error.stage,
            errorClass: classify(result.error),
          }),
        );
      }

      // N attempts exhausted with no pass → safe fallback (never broken code, FR-007, NFR-001).
      const fallback = await selectFallback(deps.fallback, intent, 'attempts-exhausted');
      const outcome = fallbackOutcome(fallback, attempts);
      deps.emit(outcomeEvent({ routeId, outcome }));
      return outcome;
    },
  };
}
