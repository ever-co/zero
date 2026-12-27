/**
 * @ever-zero/compliance-sec — T030: the canonical report module (src/report.ts) produces the honest
 * SecPostureReport from the engine-resolved posture + the SEC contribution + the disclosure findings +
 * the conforming-sink verdict.
 *
 * Creds-free / offline-deterministic. The canonical `report.ts` module is the by-path home tasks.md
 * fixes for the honest posture report (FR-012, NFR-004). It exposes `secPostureReport` (re-homed from the
 * U2 framework.ts so the report has one canonical module) PLUS the explicit operator-responsibility
 * boundary constant. `certifiesCompliance` is the literal `false`; nothing is fabricated.
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE } from "@ever-zero/core/governance";

import { secPostureReport, SEC_OPERATOR_RESPONSIBILITIES } from "../src/report.js";
import { buildSecContribution } from "../src/framework.js";
import { validateDisclosures } from "../src/disclosures/validate.js";

describe("@ever-zero/compliance-sec — report.ts (T030, FR-012/NFR-004)", () => {
  it("certifiesCompliance is ALWAYS the literal false", () => {
    const report = secPostureReport(
      TIER_POSTURE.high,
      buildSecContribution(),
      validateDisclosures({ present: ["relationship", "conflicts", "privacy-notice"] }),
      true,
    );
    expect(report.certifiesCompliance).toBe(false);
  });

  it("exposes the NON-EMPTY operator-responsibility boundary as a named constant", () => {
    expect(SEC_OPERATOR_RESPONSIBILITIES.length).toBeGreaterThan(0);
    for (const r of SEC_OPERATOR_RESPONSIBILITIES) expect(typeof r).toBe("string");
  });

  it("the report carries the operator-responsibility boundary", () => {
    const report = secPostureReport(
      TIER_POSTURE.high,
      buildSecContribution(),
      validateDisclosures({ present: [] }),
      true,
    );
    expect(report.operatorResponsibilities.length).toBeGreaterThan(0);
  });

  it("reports the effective tier, minimum tier, sink verdict, and rules honestly", () => {
    const findings = validateDisclosures({ present: ["relationship"] });
    const report = secPostureReport(TIER_POSTURE.critical, buildSecContribution(), findings, false);
    expect(report.framework).toBe("sec");
    expect(report.effectiveTier).toBe("critical");
    expect(report.minimumTier).toBe("high");
    expect(report.sinkConforms).toBe(false); // passed through, never coerced
    expect(report.rules).toContain("rule-17a-4");
    const missing = report.disclosures.filter((f) => f.status === "missing");
    expect(missing.length).toBeGreaterThan(0);
  });
});
