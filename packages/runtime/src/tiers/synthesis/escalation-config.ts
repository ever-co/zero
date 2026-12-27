/**
 * The governance config seam for the opt-in last-attempt model bump (029, §9.3, FR-005/FR-005a;
 * Spec Clarification #1/#5; escalation-policy.schema.json `escalation.modelBumpEnabled`).
 *
 * Governance decision: the Tier-3 self-heal loop MAY opt in to escalating to a
 * stronger model ON THE LAST PERMITTED ATTEMPT ONLY. This module is the SMALL, declarative bridge
 * from the operator-facing config flag `synthesis.escalation.modelBumpOnLastAttempt` to the existing
 * {@link EscalationPolicy} the heal loop already honors (`modelBumpEnabled` + `finalAttemptModel`,
 * ./escalation.ts `paramsFor`/`modelBumped`). It adds NO new escalation behavior — the loop's
 * final-attempt model bump was always structurally supported; this seam just makes it OPERATOR-
 * CONFIGURABLE under a stable, named flag (additive — every field is optional and the default
 * reproduces today's deterministic behavior exactly).
 *
 * DETERMINISM TRADE-OFF (the opt-in cost — RESOLVED, Governance, Clarification #1/#5; FR-005a/FR-009a):
 *   With the flag OFF (the default) the retry stays on the SAME model on every attempt, so a healed
 *   render is reproducible under the §25 cache key `(intent, dataVersion, modelVersion, seed,
 *   kitVersion)` — the golden-snapshot key is stable. With the flag ON, the LAST attempt escalates to
 *   the stronger `finalAttemptModel`; an artifact produced by that attempt is NOT reproducible under
 *   the BASE model-version. That is by design and never silently breaks the key: when the bump
 *   actually heals the artifact, the ESCALATED model-version is recorded in the artifact's cache key
 *   (../synthesis/outcome.ts `annotate`), so a later BASE-model request does not falsely hit the
 *   escalated-model artifact, and the escalated artifact is pinned to the model that produced it.
 *   This is the documented price of opting in (a stronger last shot at the cost of cross-model
 *   reproducibility), NOT a regression.
 *
 * Grounding: §9.3 ("escalate temperature and/or model on later attempts"; healed at most once),
 *   §25 (the per-request cache key), FR-005, FR-005a, FR-009a, Clarification #1/#5, Principle 3.
 */

import { DEFAULT_ESCALATION } from "./escalation.js";
import type { EscalationPolicy, ModelRef } from "./contracts.js";

/**
 * The operator-facing escalation config (the `synthesis.escalation.*` block). EVERY field is
 * optional and defaults to today's deterministic behavior, so an absent/empty config yields the
 * {@link DEFAULT_ESCALATION} policy unchanged (additive — never breaks the public API).
 */
export interface SynthesisEscalationConfig {
  /** The first attempt's temperature (§9.3). Defaults to {@link DEFAULT_ESCALATION}.baseTemperature (0.2). */
  baseTemperature?: number;
  /** δ added per attempt after the first (FR-005). Defaults to {@link DEFAULT_ESCALATION}.temperatureStep (0.1). */
  temperatureStep?: number;
  /**
   * OPT-IN: when `true`, the LAST permitted heal attempt escalates to {@link strongerModel} (§9.3
   * "and/or model on later attempts"). DEFAULT `false` = the current deterministic behavior (same
   * model on every attempt; the §25 cache key stays reproducible). See the module header for the
   * determinism trade-off this flag opts into.
   */
  modelBumpOnLastAttempt?: boolean;
  /**
   * The stronger model the last attempt escalates to when {@link modelBumpOnLastAttempt} is `true`.
   * Referenced BY NAME (resolved through the AgentProvider, 007) — never a vendor binding. When the
   * bump is enabled but NO stronger model is supplied, the bump is INERT (the loop keeps the base
   * model and stays deterministic) rather than escalating to nothing.
   */
  strongerModel?: ModelRef;
}

/**
 * The whole `synthesis` config block this seam reads. Only the `escalation` sub-block is consumed
 * here; the wrapper type exists so callers can pass their resolved `config.synthesis` straight in
 * and so the flag's fully-qualified path is the documented `synthesis.escalation.modelBumpOnLastAttempt`.
 */
export interface SynthesisConfig {
  escalation?: SynthesisEscalationConfig;
}

/**
 * Build the {@link EscalationPolicy} the heal loop runs from the operator's `synthesis.escalation`
 * config. This is the ONLY place the governance flag is mapped onto the policy the loop already
 * honors — additive and defaulting:
 *
 *   - no config / empty config            → {@link DEFAULT_ESCALATION} (temp-only, NO model bump; the
 *                                            current deterministic default — §25 key reproducible);
 *   - `modelBumpOnLastAttempt: false`     → same as today (model bump disabled), even if a
 *                                            `strongerModel` is supplied;
 *   - `modelBumpOnLastAttempt: true` + a
 *      `strongerModel`                    → the LAST attempt escalates to that model (the opt-in cost
 *                                            documented in the header);
 *   - `modelBumpOnLastAttempt: true` with
 *      NO `strongerModel`                 → the bump is INERT (base model, deterministic) — opting in
 *                                            without naming a model never escalates to nothing.
 *
 * @param config the resolved `synthesis` config block (or its `escalation` sub-block via the wrapper);
 *   `undefined`/`{}` yields {@link DEFAULT_ESCALATION}.
 */
export function escalationPolicyFromConfig(config?: SynthesisConfig): EscalationPolicy {
  const esc = config?.escalation;
  if (!esc) return { ...DEFAULT_ESCALATION };

  const baseTemperature =
    typeof esc.baseTemperature === "number" && Number.isFinite(esc.baseTemperature)
      ? esc.baseTemperature
      : DEFAULT_ESCALATION.baseTemperature;
  const temperatureStep =
    typeof esc.temperatureStep === "number" && Number.isFinite(esc.temperatureStep)
      ? esc.temperatureStep
      : DEFAULT_ESCALATION.temperatureStep;

  // The bump is ENABLED only when the operator both opted in AND named a stronger model — opting in
  // without a target model must not escalate to `undefined` (it stays deterministic on the base model).
  const optedIn = esc.modelBumpOnLastAttempt === true;
  const hasStronger = !!esc.strongerModel;
  const modelBumpEnabled = optedIn && hasStronger;

  const policy: EscalationPolicy = {
    baseTemperature,
    temperatureStep,
    modelBumpEnabled,
  };
  // Carry the stronger model only when it is actually used — keep the policy shape clean otherwise.
  if (modelBumpEnabled) policy.finalAttemptModel = esc.strongerModel;
  return policy;
}
