/**
 * Heal-loop observability events (029, §76.2 / 017, FR-012).
 *
 * A `HealEvent` is emitted for EVERY attempt and EVERY fallback so heal-rate
 * (`healed / (healed + fallback)`) and fallback-rate are derivable from the stream — not silent
 * retries. The events feed the eval/observability surface (017) and the promotion/self-improvement
 * signal (013), but the loop itself lands no commits (Principle 10).
 *
 * Grounding: §76.2 (tracing a non-deterministic web), FR-012.
 */

import type {
  EscalationPolicy,
  FailureStage,
  HealEvent,
  HealOutcome,
} from './contracts.js';
import { modelBumped } from './escalation.js';

/** A sink that records HealEvents — wired to the runtime OTel sink (§76.2 / 017). */
export type HealEventSink = (event: HealEvent) => void;

/** A no-op event sink — the default when no observability is wired. */
export const NOOP_HEAL_EVENTS: HealEventSink = () => {};

/** Build an `attempt` event (per attempt, with the escalation applied + the failing stage). */
export function attemptEvent(args: {
  routeId: string;
  index: number;
  temperature: number;
  policy: EscalationPolicy;
  attempts: number;
  stage?: FailureStage;
  errorClass?: string;
  at?: string;
}): HealEvent {
  const e: HealEvent = {
    kind: 'attempt',
    attemptIndex: args.index,
    escalation: { temperature: args.temperature, modelBumped: modelBumped(args.policy, args.index, args.attempts) },
    routeId: args.routeId,
    at: args.at ?? new Date().toISOString(),
  };
  if (args.stage) e.stage = args.stage;
  if (args.errorClass) e.errorClass = args.errorClass;
  return e;
}

/** Build the terminal event (first-pass / healed / fallback) carrying the outcome kind. */
export function outcomeEvent(args: {
  routeId: string;
  outcome: HealOutcome;
  at?: string;
}): HealEvent {
  const kind: HealEvent['kind'] = args.outcome.kind === 'fallback' ? 'fallback' : args.outcome.kind;
  return {
    kind,
    attemptIndex: args.outcome.attempts,
    outcome: args.outcome.kind,
    routeId: args.routeId,
    at: args.at ?? new Date().toISOString(),
  };
}
