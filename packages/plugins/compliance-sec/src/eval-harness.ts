/**
 * @ever-zero/compliance-sec · eval-harness.ts — the exportable SEC regression-gate suite (047-compliance-sec;
 * U6/T046). FR-008/FR-014 (every SEC control is tighten-only; the SEC floor is invariant), FR-005/FR-006
 * (the Rule 17a-4 form is asserted by construction), FR-007 (the disclosure validation is honest),
 * Constitution Principle 10 (the SEC floor is invariant under self-improvement and runnable as an
 * eval-harness regression gate), NFR-005 (no second guard — rides the 039 floor-guard the caller passes).
 *
 * Feature 017 (eval harnesses) runs the SEC controls as a REGRESSION GATE. To do that WITHOUT coupling
 * the package to the self-improvement eval gate AND without importing a test framework, the SEC floor +
 * 17a-4-form + disclosure invariants are composed here into pure checkers that THROW on a violation and
 * return `void` cleanly otherwise — the exact shape an eval gate calls (run it; a throw fails the gate).
 * This mirrors `@ever-zero/core`'s `assertGovernanceFloorInvariant` (invariants.ts): pure, framework-agnostic,
 * no test-framework dependency (Principle 8).
 *
 * The floor-INVARIANCE check needs the 039 kernel `floorGuard` (the engine owns the guard; the package
 * adds none, NFR-005). To keep this module decoupled from `@ever-zero/kernel` (a dev-only dep), the caller
 * INJECTS `floorGuard` — feature 017 passes the real kernel guard; the package's own test passes it too.
 *
 * Named SEC rules: Reg BI, Reg S-P, Rule 17a-4. SEC double-quote house style; pure (no IO).
 */

import type { GovernancePosture } from "@ever-zero/core/governance";

import { buildSecContribution, toFrameworkContribution } from "./framework.js";
import { supervisedTighten } from "./supervision/supervision.js";
import { defaultSec17a4Profile, inMemorySec17a4Sink, verify17a4Conformance } from "./recordkeeping/audit-profile.js";
import { validateDisclosures as validateSecDisclosures, SEC_REQUIRED_DISCLOSURES } from "./disclosures/validate.js";

/** The shape of the 039 kernel floor-guard the caller injects (a tightening folds in; loosening throws). */
export type FloorGuardFn = (
  base: GovernancePosture,
  contribution: { minTier?: GovernancePosture["tier"]; tighten?: Partial<GovernancePosture> },
) => GovernancePosture;

/**
 * Assert the SEC FLOOR INVARIANT through the injected 039 floor-guard (FR-008/FR-014; Principle 10). The
 * SEC supervised tightening MUST pass the guard at the SEC minimum (it only raises strictness), and a
 * LOOSENING SEC-shaped contribution MUST be REJECTED by the guard. THROWS on any violation; returns
 * cleanly otherwise. Re-running is idempotent (purity ⇒ self-improvement invariance for free).
 *
 * @param floorGuard the real 039 kernel floor-guard (injected to keep this module kernel-decoupled).
 * @param baseHigh the bare 039 'high' posture (the audit-mandated SEC minimum tier; e.g. `TIER_POSTURE.high`).
 * @param baseCritical the bare 039 'critical' posture (used to make a loosening detectable).
 */
export function assertSecFloorInvariant(
  floorGuard: FloorGuardFn,
  baseHigh: GovernancePosture,
  baseCritical: GovernancePosture,
): void {
  const fw = toFrameworkContribution(buildSecContribution());

  // (1) The SEC tightening passes the guard at the SEC minimum tier (no throw — it only raises strictness).
  floorGuard(baseHigh, {
    ...(fw.minTier !== undefined ? { minTier: fw.minTier } : {}),
    ...(fw.tighten !== undefined ? { tighten: fw.tighten } : {}),
  });

  // (2) A LOOSENING SEC-shaped contribution is REJECTED by the 039 guard (the package adds no second guard).
  const loosening = { ...supervisedTighten(), auditMandated: false };
  let rejected = false;
  try {
    floorGuard(baseCritical, { tighten: loosening });
  } catch {
    rejected = true;
  }
  if (!rejected) {
    throw new Error(
      "[compliance-sec] SEC floor invariant violated: a loosening contribution was NOT rejected by the " +
        "039 floor-guard (FR-008/FR-014 — every SEC control must be tighten-only).",
    );
  }
}

/**
 * Assert the Rule 17a-4 AUDIT-FORM invariant (FR-005/FR-006). The default 17a-4 profile MUST assert all
 * four axes (write-once / tamper-evident / retention-tagged / reproducible), the creds-free conforming
 * in-memory sink MUST conform, and an ABSENT sink MUST be non-conforming (fail closed). THROWS on a
 * violation; returns cleanly otherwise. Pure (the in-memory sink touches no network/secret/fs).
 */
export function assertSec17a4FormInvariant(): void {
  const profile = defaultSec17a4Profile();
  // These three THROW arms are eval-harness REGRESSION GATES: they fire only if the package's own
  // (separately, exhaustively unit-tested) 17a-4 implementation regresses — the default profile always
  // asserts all four axes, the conforming in-memory sink always conforms, and an absent sink is always
  // non-conforming. No real input to this no-arg gate can reach them; they exist to fail the eval gate
  // if a future edit breaks the invariant (Principle 10).
  /* v8 ignore start */
  if (!(profile.writeOnce && profile.tamperEvident && profile.retentionTagged && profile.reproducible)) {
    throw new Error("[compliance-sec] 17a-4 form invariant violated: the default profile under-asserts an axis (FR-005).");
  }
  /* v8 ignore stop */
  const ok = verify17a4Conformance(inMemorySec17a4Sink(), profile);
  /* v8 ignore start */
  if (!ok.conforms) {
    throw new Error(
      `[compliance-sec] 17a-4 form invariant violated: the conforming in-memory sink failed (${ok.failing.join(", ")}).`,
    );
  }
  /* v8 ignore stop */
  const absent = verify17a4Conformance(undefined, profile);
  /* v8 ignore start */
  if (absent.conforms) {
    throw new Error("[compliance-sec] 17a-4 form invariant violated: an ABSENT sink was reported conforming (FR-006/NFR-002).");
  }
  /* v8 ignore stop */
}

/**
 * Assert the DISCLOSURE-validation invariant (FR-007). With every required disclosure declared present,
 * the required findings MUST all be `present`; with a required disclosure withheld, the validation MUST
 * surface a `missing` finding (never a silent assumption). THROWS on a violation; returns cleanly. Pure.
 */
export function assertSecDisclosureInvariant(): void {
  const allKeys = SEC_REQUIRED_DISCLOSURES.map((r) => r.key);
  const allPresent = validateSecDisclosures({ present: allKeys });
  // Eval-harness REGRESSION-GATE throws: unreachable unless the (separately unit-tested) disclosure
  // validator regresses — with every required disclosure declared present they are all `present`, and a
  // withheld required disclosure is always surfaced `missing`. Kept to fail the eval gate on regression.
  /* v8 ignore start */
  if (!allPresent.filter((f) => f.severity === "required").every((f) => f.status === "present")) {
    throw new Error("[compliance-sec] disclosure invariant violated: a required disclosure declared present was reported missing (FR-007).");
  }
  /* v8 ignore stop */
  const withheld = SEC_REQUIRED_DISCLOSURES.find((r) => r.severity === "required")?.key;
  if (withheld !== undefined) {
    const gap = validateSecDisclosures({ present: allKeys.filter((k) => k !== withheld) });
    /* v8 ignore start */
    if (!gap.some((f) => f.key === withheld && f.status === "missing")) {
      throw new Error("[compliance-sec] disclosure invariant violated: a withheld required disclosure was NOT surfaced as missing (FR-007/Acceptance #8).");
    }
    /* v8 ignore stop */
  }
}

/**
 * Run the FULL SEC regression-gate suite feature 017 calls (T046): the floor invariant + the 17a-4 form
 * invariant + the disclosure invariant. THROWS on the first violation; returns cleanly when all hold.
 * The 039 floor-guard is injected to keep the package kernel-decoupled (the caller passes the real guard).
 */
export function runSecEvalRegressionGate(
  floorGuard: FloorGuardFn,
  baseHigh: GovernancePosture,
  baseCritical: GovernancePosture,
): void {
  assertSecFloorInvariant(floorGuard, baseHigh, baseCritical);
  assertSec17a4FormInvariant();
  assertSecDisclosureInvariant();
}
