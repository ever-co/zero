/**
 * @ever-zero/compliance-sec · report.ts — the honest SEC posture report (the canonical by-path module;
 * 047-compliance-sec; U5/T030). FR-012 (the framework provides MECHANICAL controls only and CERTIFIES
 * NOTHING; the report fabricates nothing), NFR-004 (a reviewable, attributable, bi-modal description),
 * NFR-006 (no SEC type crosses the 039/core seam — the report stays inside the package).
 *
 * The report reads like a description of the regulatory POSTURE in force — the controls the framework
 * added (the supervisory floor, the Rule 17a-4 form over the AuditSink, the disclosure findings + the
 * conforming-sink verdict) AND the HONEST boundary of what remains the operator's responsibility. It
 * authors no disclosure content, verifies no record truth, and `certifiesCompliance` is ALWAYS the
 * literal `false` (FR-012, Principle 5 spirit). Pure (no IO).
 *
 * This is the canonical home tasks.md fixes for the honest report (T030). The U2 `secPostureReport`
 * binding in `framework.ts` is retained as a re-export of THIS implementation so the report has exactly
 * one source of truth (additive — no existing export removed).
 *
 * Named SEC rules: Regulation Best Interest (Reg BI), Regulation S-P (Reg S-P), Rule 17a-4. SEC
 * double-quote house style.
 */

import type { GovernancePosture } from "@ever-zero/core/governance";

import type {
  DisclosureFinding,
  SecFrameworkContribution,
  SecPostureReport,
} from "./contract.js";

/**
 * The HONEST operator-responsibility boundary (FR-012; never fabricated). The framework provides
 * MECHANICAL controls only — it authors no disclosure content, attests nothing, and verifies no record
 * truth. These responsibilities remain the operator's (and their counsel's). Exported as a named
 * constant so the boundary is reviewable + reusable (NFR-004).
 */
export const SEC_OPERATOR_RESPONSIBILITIES: readonly string[] = Object.freeze([
  "Authoring the actual content + truth of every SEC disclosure (the framework checks PRESENCE only).",
  "Ensuring the configured audit transport is a genuine WORM/archive that meets Rule 17a-4 in practice.",
  "Determining whether Reg BI / Reg S-P / Rule 17a-4 apply to the deployment and obtaining counsel.",
  "Operating the controls (review, attestation, retention administration) over their full lifecycle.",
]);

/**
 * Produce the honest SEC posture report (FR-012). It records the controls added (the supervisory floor,
 * the 17a-4 form, the disclosure findings + the conforming-sink verdict) and the operator-responsibility
 * boundary — `certifiesCompliance` is ALWAYS the literal `false`. It NEVER fabricates a disclosure, a
 * record, or a "compliant" status (Principle 5 spirit). Pure (no IO); built once at boot (NFR-007).
 */
export function secPostureReport(
  posture: GovernancePosture,
  contribution: SecFrameworkContribution,
  findings: readonly DisclosureFinding[],
  sinkConforms: boolean,
): SecPostureReport {
  return {
    framework: contribution.framework,
    minimumTier: contribution.minimumTier,
    effectiveTier: posture.tier,
    auditProfile: contribution.auditProfile,
    sinkConforms,
    disclosures: findings,
    rules: contribution.rules,
    operatorResponsibilities: SEC_OPERATOR_RESPONSIBILITIES,
    certifiesCompliance: false,
  };
}
