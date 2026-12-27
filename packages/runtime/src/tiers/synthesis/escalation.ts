/**
 * The escalation policy — attempt index → generation params (029, §9.3, FR-005/FR-015).
 *
 * The first pass runs at `baseTemperature`; each subsequent attempt adds `temperatureStep` (LLMloop
 * +0.1/iter — feeding location+type back AND nudging temperature is the high-yield repair signal). A stronger model may be used on the FINAL attempt only, and only when the model
 * bump is enabled (§9.3 "and/or model on later attempts"). The param sequence is DETERMINISTIC in
 * structure: the same `(policy, attempts)` yields the same sequence (FR-015, Principle 3).
 *
 * Grounding: §9.3 (escalate temperature/model on later attempts), FR-005, FR-015, §25.
 */

import type { EscalationPolicy, GenerationParams, ModelRef } from './contracts.js';

/** The base model — used on every attempt unless the final-attempt model bump applies. */
export interface BaseModel {
  model: ModelRef;
}

/** The default escalation policy: temp 0.2 → +0.1/attempt, NO model bump (the reproducible default). */
export const DEFAULT_ESCALATION: EscalationPolicy = {
  baseTemperature: 0.2,
  temperatureStep: 0.1,
  modelBumpEnabled: false,
};

/**
 * Resolve the generation params for attempt `index` (1-based) out of `attempts` total.
 *   - attempt 1 → baseTemperature (the first pass);
 *   - attempt k>1 → baseTemperature + (k-1)*temperatureStep;
 *   - the FINAL attempt → finalAttemptModel iff modelBumpEnabled, else the base model.
 *
 * TODO(NEEDS-CLARIFICATION, 029 spec Clarification #1, #5): the model-bump DEFAULT (currently off)
 *   and its cache-key effect — a bumped model changes model-version (§25), so a healed artifact may
 *   not be hit by the next base-model request. Routed to Governance.
 */
export function paramsFor(
  policy: EscalationPolicy,
  index: number,
  attempts: number,
  base: ModelRef,
): GenerationParams {
  const i = Math.max(1, index);
  const temperature = policy.baseTemperature + (i - 1) * policy.temperatureStep;

  const isFinal = i === attempts;
  const model =
    isFinal && policy.modelBumpEnabled && policy.finalAttemptModel
      ? policy.finalAttemptModel
      : base;

  return { temperature, model };
}

/** Whether this attempt applied a model bump — for the HealEvent escalation record (FR-012). */
export function modelBumped(policy: EscalationPolicy, index: number, attempts: number): boolean {
  return index === attempts && policy.modelBumpEnabled && !!policy.finalAttemptModel;
}
