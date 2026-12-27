/**
 * @ever-zero/eval (co-located in apps/e2e) — the DETERMINISTIC a11y + policy hard gate (FR-005, NFR-009).
 *
 * The render-eval authority order (render-eval.contract.ts §76.1) puts a BINARY, deterministic
 * schema+policy+a11y gate ABOVE every probabilistic signal: it "never a score", and no LLM judge can
 * flip it (`GATE_BEATS_JUDGE`). This module is the a11y + policy half of that hard gate (the schema half
 * is the kit-schema check the runtime's validate stage already runs — consumed, not re-built).
 *
 * NFR-011 (reuse, do not fork): the deterministic a11y/policy RULE SET is the one the self-building gate
 * owns (`@ever-zero/plugin-self-building` `gate/deterministic-gate.ts`) — re-exported here so the render-eval
 * harness and the synthesis gate enforce the SAME binary checks from ONE implementation. This module
 * only adds the `deterministicHardGate` that AND-s schema + policy + a11y into one verdict.
 */

import {
  checkPolicy as sbCheckPolicy,
  defaultA11yChecker as sbDefaultA11yChecker,
  deterministicGateOverHtml,
  type A11yChecker as SbA11yChecker,
  type DeterministicCheck as SbDeterministicCheck,
} from "@ever-zero/plugin-self-building";

/** A binary check result — pass/fail plus the human-readable violations (never a score). */
export type DeterministicCheck = SbDeterministicCheck;

/**
 * A pluggable a11y checker over the projected HTML (NFR-012 seam). The default is the deterministic
 * rule set the self-building gate owns; a heavier axe-core-backed checker can be injected with the SAME
 * shape so the gate stays vendor-swappable without touching its consumers.
 */
export type A11yChecker = SbA11yChecker;

/** The default deterministic a11y checker (img-alt / label-for / heading-order / lang / landmark). */
export const defaultA11yChecker: A11yChecker = sbDefaultA11yChecker;

/** The deterministic policy gate (no script / iframe / inline-handler / javascript-url). Binary. */
export const checkPolicy: (html: string) => DeterministicCheck = sbCheckPolicy;

/**
 * The combined deterministic HARD gate over a projected page: schema (caller-supplied — the kit-schema
 * verdict the runtime already computed), policy, and a11y, AND-ed into ONE binary pass (never a score).
 * This is the gate the render-eval contract puts at the TOP of the authority order; a judge can never
 * flip it (`GATE_BEATS_JUDGE`).
 *
 * @param html        the projected inert HTML to check
 * @param schemaPass  the kit-schema verdict (from the runtime's validate stage; defaults true when the
 *                    caller has no schema verdict to contribute — the a11y+policy floor still applies)
 * @param a11y        the a11y checker (default {@link defaultA11yChecker}; an axe-core checker injects here)
 */
export function deterministicHardGate(
  html: string,
  schemaPass = true,
  a11y: A11yChecker = defaultA11yChecker,
): {
  readonly pass: boolean;
  readonly schema: DeterministicCheck;
  readonly policy: DeterministicCheck;
  readonly a11y: DeterministicCheck;
} {
  const schema: DeterministicCheck = schemaPass
    ? { pass: true, violations: [] }
    : { pass: false, violations: ["schema: projection failed the kit-schema validation"] };
  const { a11y: a11yResult, policy } = deterministicGateOverHtml(html, a11y);
  return {
    pass: schema.pass && policy.pass && a11yResult.pass,
    schema,
    policy,
    a11y: a11yResult,
  };
}
