/**
 * @ever-zero/kit-html — the DECLARATIVE heal-policy loader (029-self-healing-codegen, task T029).
 *
 * The self-healing Tier-3 loop READS its configuration as DATA, not code (Constitution Principle 1):
 * a deployment's `ever.yml` carries a `heal` block — the dual retry bound (`maxAttempts` + the §25
 * budget binding) and the escalation policy (temperature ramp + the opt-in stronger-model bump) —
 * which this loader VALIDATES against `docs/specs/029-self-healing-codegen/contracts/
 * escalation-policy.schema.json` and turns into the in-code shapes {@link createHealController}
 * consumes ({@link EscalationPolicy} + the `maxAttempts` bound).
 *
 * Before this, only the in-code default existed and the loop was hard-wired to it: a deployment could
 * not declaratively configure its heal loop. This is the loader that closes that gap — additive, the
 * default is preserved (absence ⇒ {@link DEFAULT_HEAL_POLICY}), and a malformed override fails LOUDLY
 * at load time (a typed {@link HealPolicyError}) rather than silently mis-configuring a heal pass —
 * the same fail-loud posture as `@ever-zero/plugin-self-building`'s `validateConfig`.
 *
 * SCOPE (decision-free slice, per the verified P2 plan): the schema shape, the temperature ramp, the
 * opt-in model bump, `maxAttempts`, the fallback target, and `healedAtMostOnce` are all RESOLVED and
 * loaded here. The `budgetBinding` field's RESOLVED default (`"whichever-binds-first"`, Clarification
 * #14: whichever bound binds first — the §25 budget can only TIGHTEN the fixed-N cap) is accepted and
 * applied; the OPERATIONAL semantics of the `"attempts-only"` / `"budget-only"` OVERRIDES remain an
 * decision (029 Clarification #2). The loader VALIDATES those values (they are legal
 * schema enum members) but treats a non-default binding as a typed no-op-with-warning until the override semantics
 * lands — it never silently changes the loop's bound semantics.
 *
 * Creds-free + deterministic: pure validation over a parsed object (the YAML/JSON parse is the
 * caller's concern); no model, network, or filesystem.
 */

import type { EscalationPolicy, ModelRef } from "./heal.js";
import { modelVersionString } from "./heal.js";

// ---------------------------------------------------------------------------
// Defaults (mirror the schema `default`s + the in-code DEFAULT escalation)
// ---------------------------------------------------------------------------

/** N — the default attempt-count bound (§9.3 "bounded retry, N≈3"; §65.1; schema `maxAttempts.default`). */
export const DEFAULT_HEAL_MAX_ATTEMPTS = 3;

/** The schema bounds on `maxAttempts` (`minimum`/`maximum` in escalation-policy.schema.json). */
const MAX_ATTEMPTS_MIN = 1;
const MAX_ATTEMPTS_MAX = 8;

/** The schema bounds on the escalation temperatures. */
const BASE_TEMPERATURE_MIN = 0;
const BASE_TEMPERATURE_MAX = 2;
const TEMPERATURE_STEP_MIN = 0;
const TEMPERATURE_STEP_MAX = 1;

/** How `maxAttempts` and the §25 per-request budget combine (schema `budgetBinding.enum`). */
export type BudgetBinding = "whichever-binds-first" | "attempts-only" | "budget-only";

/** The legal `budgetBinding` enum members (schema-mirrored, for validation). */
const BUDGET_BINDINGS: readonly BudgetBinding[] = [
  "whichever-binds-first",
  "attempts-only",
  "budget-only",
];

/** The default that maps to `EscalationPolicy.finalAttemptModel` absence when the bump is off. */
const DEFAULT_FINAL_MODEL_VERSION = "1";

/**
 * The default escalation policy — temperature-only on the same model (the LLMloop +0.1/iter ramp),
 * with the stronger-model final attempt OFF (RESOLVED — Governance, Clarification #1/#5). Matches the
 * schema escalation `default`s (`baseTemperature: 0.2`, `temperatureStep: 0.1`, `modelBumpEnabled:
 * false`). The cache-key / reproducibility guarantee holds by construction on this default path.
 */
export const DEFAULT_HEAL_POLICY: EscalationPolicy = Object.freeze({
  baseTemperature: 0.2,
  temperatureStep: 0.1,
  modelBumpEnabled: false,
});

/** The fully-loaded heal configuration the runtime threads into the heal loop. */
export interface LoadedHealPolicy {
  /** The escalation policy {@link createHealController} consumes (temperature ramp + opt-in bump). */
  readonly policy: EscalationPolicy;
  /** N — the attempt-count bound to seed `RetryBudget.maxAttempts` with (FR-004). */
  readonly maxAttempts: number;
  /**
   * How `maxAttempts` + the §25 budget combine. The RESOLVED default `"whichever-binds-first"` is
   * applied; the `"attempts-only"`/`"budget-only"` overrides are VALIDATED but not yet operationally
   * applied (029 Clarification #2) — see {@link LoadedHealPolicy.warnings}.
   */
  readonly budgetBinding: BudgetBinding;
  /** The valid-by-construction fallback target on exhaustion (FR-007; schema `fallback.onExhaustion`). */
  readonly fallbackOnExhaustion: "tier-2-template" | "constrained-dsl";
  /** Always `true` — an invariant surfaced for documentation (FR-009, NFR-002; schema `const: true`). */
  readonly healedAtMostOnce: true;
  /**
   * Non-fatal advisories raised during load (e.g. a non-default `budgetBinding` whose override
   * semantics are deferred). Empty on the fully-default / fully-resolved path. A caller MAY
   * surface these; they never block the load (the resolved default is always applied).
   */
  readonly warnings: readonly string[];
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Thrown when a declarative heal policy is malformed or out of the schema's range. */
export class HealPolicyError extends Error {
  constructor(message: string) {
    super(`@ever-zero/kit-html: invalid heal policy — ${message}`);
    this.name = "HealPolicyError";
  }
}

// ---------------------------------------------------------------------------
// Validation helpers (fail loud on the first problem)
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Assert a value is a finite number within an inclusive range, else throw a {@link HealPolicyError}. */
function assertNumberInRange(label: string, value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new HealPolicyError(`${label} must be a finite number (got ${describe(value)}).`);
  }
  if (value < min || value > max) {
    throw new HealPolicyError(`${label} must be in [${min}, ${max}] (got ${value}).`);
  }
  return value;
}

/** Assert a value is an integer within an inclusive range, else throw a {@link HealPolicyError}. */
function assertIntegerInRange(label: string, value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new HealPolicyError(`${label} must be an integer (got ${describe(value)}).`);
  }
  if (value < min || value > max) {
    throw new HealPolicyError(`${label} must be in [${min}, ${max}] (got ${value}).`);
  }
  return value;
}

/** A short, log-safe rendering of an unexpected value for an error message. */
function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value;
}

/**
 * Bridge the schema's `finalAttemptModel` (a model id-by-NAME string, never a vendor binding —
 * resolved through the AgentProvider at runtime) to kit-html's {@link ModelRef} `{ id, version }`.
 * Accepts either the bare id (`"strong"` → `{ id: "strong", version: "1" }`) or the canonical
 * `"id@version"` cache-key form (`"strong@2"` → `{ id: "strong", version: "2" }`, the inverse of
 * {@link modelVersionString}) so the loaded policy round-trips against the cache-key string the
 * escalated-model heal records.
 */
function parseFinalAttemptModel(raw: unknown): ModelRef {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new HealPolicyError(
      `escalation.finalAttemptModel must be a non-empty model id when modelBumpEnabled is true (got ${describe(raw)}).`,
    );
  }
  const trimmed = raw.trim();
  const at = trimmed.lastIndexOf("@");
  // `id@version` (the cache-key form) splits on the LAST `@`; a bare id defaults the version to "1".
  if (at > 0 && at < trimmed.length - 1) {
    return { id: trimmed.slice(0, at), version: trimmed.slice(at + 1) };
  }
  return { id: trimmed, version: DEFAULT_FINAL_MODEL_VERSION };
}

// ---------------------------------------------------------------------------
// The loader
// ---------------------------------------------------------------------------

/**
 * Validate a parsed `ever.yml` heal block (or `undefined`/`null` for absence) and load it into the
 * in-code {@link LoadedHealPolicy} the heal loop consumes.
 *
 * Behavior:
 *  - ABSENCE (`undefined` / `null`) ⇒ the {@link DEFAULT_HEAL_POLICY} + {@link DEFAULT_HEAL_MAX_ATTEMPTS}
 *    (a regression-safe no-op for existing deployments that declare no `heal` block).
 *  - A WELL-FORMED block loads into the exact {@link EscalationPolicy} + bound; the opt-in model bump,
 *    when `modelBumpEnabled: true`, requires a `finalAttemptModel` (bridged to a {@link ModelRef}).
 *  - A MALFORMED block (wrong type, out-of-range number, unknown enum, missing required field) throws
 *    a typed {@link HealPolicyError} at load time — fail loud, never silently mis-configure.
 *  - A non-default `budgetBinding` (`attempts-only` / `budget-only`) is accepted + validated but its
 *    override semantics are DEFERRED (029 Clarification #2): the resolved default binding is
 *    applied and a warning is recorded (the loader never silently changes the loop's bound).
 *
 * @param raw the parsed `heal` block (an object), or `undefined`/`null` for "no heal config".
 */
export function loadHealPolicy(raw: unknown): LoadedHealPolicy {
  // Absence → the resolved default (regression guard: existing callers see no behavior change).
  if (raw === undefined || raw === null) {
    return {
      policy: DEFAULT_HEAL_POLICY,
      maxAttempts: DEFAULT_HEAL_MAX_ATTEMPTS,
      budgetBinding: "whichever-binds-first",
      fallbackOnExhaustion: "tier-2-template",
      healedAtMostOnce: true,
      warnings: [],
    };
  }

  if (!isPlainObject(raw)) {
    throw new HealPolicyError(`the heal block must be an object (got ${describe(raw)}).`);
  }

  const warnings: string[] = [];

  // --- maxAttempts (required by the schema; default 3) ---
  const maxAttempts =
    raw["maxAttempts"] === undefined
      ? DEFAULT_HEAL_MAX_ATTEMPTS
      : assertIntegerInRange("maxAttempts", raw["maxAttempts"], MAX_ATTEMPTS_MIN, MAX_ATTEMPTS_MAX);

  // --- budgetBinding (schema enum; RESOLVED default applied, overrides deferred) ---
  let budgetBinding: BudgetBinding = "whichever-binds-first";
  if (raw["budgetBinding"] !== undefined) {
    const candidate = raw["budgetBinding"];
    if (typeof candidate !== "string" || !BUDGET_BINDINGS.includes(candidate as BudgetBinding)) {
      throw new HealPolicyError(
        `budgetBinding must be one of ${BUDGET_BINDINGS.map((b) => `"${b}"`).join(", ")} (got ${describe(candidate)}).`,
      );
    }
    budgetBinding = candidate as BudgetBinding;
    if (budgetBinding !== "whichever-binds-first") {
      // The override is a legal value but its operational semantics are not yet resolved. Apply
      // the resolved default binding and advise — never silently flip the loop's bound semantics.
      warnings.push(
        `budgetBinding "${budgetBinding}" is accepted but its override semantics are not decided ` +
          `yet (029 Clarification #2); the resolved default "whichever-binds-first" is ` +
          `applied for now.`,
      );
      budgetBinding = "whichever-binds-first";
    }
  }

  // --- escalation (required by the schema) ---
  const policy = loadEscalation(raw["escalation"]);

  // --- fallback.onExhaustion (schema enum; default tier-2-template) ---
  const fallbackOnExhaustion = loadFallback(raw["fallback"]);

  // --- healedAtMostOnce (schema const: true — an invariant, reject any attempt to disable it) ---
  if (raw["healedAtMostOnce"] !== undefined && raw["healedAtMostOnce"] !== true) {
    throw new HealPolicyError(
      `healedAtMostOnce is an invariant and MUST be true if present (got ${describe(raw["healedAtMostOnce"])}).`,
    );
  }

  return {
    policy,
    maxAttempts,
    budgetBinding,
    fallbackOnExhaustion,
    healedAtMostOnce: true,
    warnings,
  };
}

/** Load + validate the `escalation` sub-object into an {@link EscalationPolicy}. */
function loadEscalation(raw: unknown): EscalationPolicy {
  // Absence → the default escalation (temperature-only, bump off). The schema marks `escalation`
  // required, but a heal block that omits it is treated as "use the default ramp" (lenient + safe).
  if (raw === undefined || raw === null) return DEFAULT_HEAL_POLICY;
  if (!isPlainObject(raw)) {
    throw new HealPolicyError(`escalation must be an object (got ${describe(raw)}).`);
  }

  const baseTemperature =
    raw["baseTemperature"] === undefined
      ? DEFAULT_HEAL_POLICY.baseTemperature
      : assertNumberInRange(
          "escalation.baseTemperature",
          raw["baseTemperature"],
          BASE_TEMPERATURE_MIN,
          BASE_TEMPERATURE_MAX,
        );

  const temperatureStep =
    raw["temperatureStep"] === undefined
      ? DEFAULT_HEAL_POLICY.temperatureStep
      : assertNumberInRange(
          "escalation.temperatureStep",
          raw["temperatureStep"],
          TEMPERATURE_STEP_MIN,
          TEMPERATURE_STEP_MAX,
        );

  const modelBumpEnabled = (() => {
    if (raw["modelBumpEnabled"] === undefined) return DEFAULT_HEAL_POLICY.modelBumpEnabled;
    if (typeof raw["modelBumpEnabled"] !== "boolean") {
      throw new HealPolicyError(
        `escalation.modelBumpEnabled must be a boolean (got ${describe(raw["modelBumpEnabled"])}).`,
      );
    }
    return raw["modelBumpEnabled"];
  })();

  // The stronger-model final attempt (opt-in). REQUIRED when the bump is on (else it is a no-op the
  // loader would silently ignore). Bridged to a ModelRef so the escalated-model heal can key under it.
  if (modelBumpEnabled) {
    const finalAttemptModel = parseFinalAttemptModel(raw["finalAttemptModel"]);
    return { baseTemperature, temperatureStep, modelBumpEnabled: true, finalAttemptModel };
  }
  // Bump off: a `finalAttemptModel` MAY still be declared (staged for a later opt-in) — validate it
  // if present so a typo fails loud, but it stays inert while the bump is off.
  if (raw["finalAttemptModel"] !== undefined) {
    const finalAttemptModel = parseFinalAttemptModel(raw["finalAttemptModel"]);
    return { baseTemperature, temperatureStep, modelBumpEnabled: false, finalAttemptModel };
  }
  return { baseTemperature, temperatureStep, modelBumpEnabled: false };
}

/** Load + validate the `fallback.onExhaustion` enum (schema default `tier-2-template`). */
function loadFallback(raw: unknown): "tier-2-template" | "constrained-dsl" {
  if (raw === undefined || raw === null) return "tier-2-template";
  if (!isPlainObject(raw)) {
    throw new HealPolicyError(`fallback must be an object (got ${describe(raw)}).`);
  }
  const onExhaustion = raw["onExhaustion"];
  if (onExhaustion === undefined) return "tier-2-template";
  if (onExhaustion !== "tier-2-template" && onExhaustion !== "constrained-dsl") {
    throw new HealPolicyError(
      `fallback.onExhaustion must be "tier-2-template" or "constrained-dsl" (got ${describe(onExhaustion)}).`,
    );
  }
  return onExhaustion;
}
