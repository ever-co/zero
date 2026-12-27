/**
 * Contract: CompileError — the exact error fed back to the model on each heal retry.
 *
 * Feature 029-self-healing-codegen. Spec ../spec.md · Data model ../data-model.md.
 * Design anchors: §9.3 ("re-prompts the model with the EXACT compiler/validator error
 * (message, location, offending span)"), §58 (the policy gate whose reject reason a validation
 * failure carries), the design (Self-Debug / LLMloop: feeding location+type back is
 * the highest-yield, most sample-efficient repair signal — beats 10× brute-force resampling).
 *
 * This is the LOAD-BEARING input of the whole feature (FR-002, FR-014). A generic "it failed"
 * is insufficient: the specificity here is what makes the loop converge in N≈3 instead of
 * blind resampling. The three failure stages (transpile / validate / sandbox-load) all produce
 * a CompileError; only `validate` carries a policy rule id (FR-014).
 */

/** Which stage of the Tier-3 pipeline failed (§9.3). All three feed the same loop (FR-003). */
export type FailureStage = "transpile" | "validate" | "sandbox-load";

export interface Position {
  line: number; // 1-based
  column: number; // 1-based
}

/** The offending source span the model is asked to repair (§9.3 "offending span"). */
export interface SourceSpan {
  start: Position;
  end: Position;
}

/** A §58 policy reject reason, mirrored from feature 016's GateReject.reason (FR-014). */
export type PolicyRejectReason =
  | "banned-pattern"
  | "module-not-allowed"
  | "network-not-allowed"
  | "budget-exceeded"
  | "sri-mismatch"
  | "spend-cap-exceeded";

/**
 * The exact failure fed back to the model on a retry. Built by the heal loop's `feedback`
 * module from the failing seam's diagnostic (FR-002).
 */
export interface CompileError {
  /** Which stage failed — the model must know whether to fix syntax, a policy violation, or a
   *  load fault (FR-014). */
  stage: FailureStage;

  /** The exact diagnostic message from the transpiler / validator / sandbox (FR-002, §9.3). */
  message: string;

  /** The error location, when the diagnostic provides one (§9.3). */
  location?: Position;

  /** The offending source span, when available — the snippet the model should repair (§9.3). */
  span?: SourceSpan;

  /**
   * Only when `stage === "validate"`: the §58 policy rule / reject reason that tripped, so the
   * model repairs the actual constraint rather than guessing (FR-014). MUST NOT be used to
   * weaken the profile — the loop changes the code, never the gate (NFR-003).
   */
  ruleId?: string;
  rejectReason?: PolicyRejectReason;

  /**
   * The raw diagnostic source, for observability / classification (FR-012). Not sent verbatim to
   * the model if it leaks unsafe detail; the prompt-templating of this is a plan-level HOW.
   */
  raw?: unknown;
}

/**
 * INVARIANTS (asserted by ../quickstart.md and the contract tests):
 *  - For `stage === "validate"`, `ruleId` (or `rejectReason`) MUST be present (FR-014).
 *  - `message` MUST be specific, not a generic failure string (FR-002).
 *  - A CompileError with no `location`/`span` is the degenerate case:
 *    [NEEDS CLARIFICATION — does it still re-prompt, or short-circuit to fallback? Spec
 *    Clarification #3.]
 *
 * SHIPPED DEFAULT (FR-016, pending Governance ratification of Clarification #3 — see
 * packages/runtime/src/tiers/synthesis/feedback.ts): `isRepromptable` returns true when `message`
 * is SPECIFIC (non-empty and not one of "error"/"failed"/"it failed"/"unknown error") and, for
 * `stage === "validate"`, a `ruleId`/`rejectReason` is present. A missing `location`/`span` does
 * NOT by itself make the error non-repromptable — only an absent/generic message (or a ruleless
 * validate error) does. The controller short-circuits a non-repromptable error to the safe
 * fallback rather than blind-resampling.
 */
export declare function isRepromptable(error: CompileError): boolean;
