/**
 * @ever-zero/compliance-sec — T018: the SecPostureReport is honest — it certifies nothing, states the
 * operator-responsibility boundary, and fabricates nothing (FR-012, Principle 5 spirit).
 *
 * Creds-free / offline-deterministic. The report describes the MECHANICAL controls added + the honest
 * boundary of what remains the operator's responsibility. `certifiesCompliance` is the literal `false`,
 * `operatorResponsibilities` is non-empty, and the disclosure findings + sink verdict are reported as
 * computed (never fabricated to "compliant").
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE } from "@ever-zero/core/governance";

import {
  buildSecContribution,
  secPostureReport,
  validateDisclosures,
} from "../src/index.js";

describe("@ever-zero/compliance-sec — honest coverage (T018, FR-012)", () => {
  it("certifiesCompliance is ALWAYS the literal false", () => {
    const report = secPostureReport(
      TIER_POSTURE.high,
      buildSecContribution(),
      validateDisclosures({ present: ["relationship", "conflicts", "privacy-notice"] }),
      true,
    );
    expect(report.certifiesCompliance).toBe(false);
  });

  it("states a NON-EMPTY operator-responsibility boundary", () => {
    const report = secPostureReport(
      TIER_POSTURE.high,
      buildSecContribution(),
      validateDisclosures({ present: [] }),
      true,
    );
    expect(report.operatorResponsibilities.length).toBeGreaterThan(0);
    for (const r of report.operatorResponsibilities) expect(typeof r).toBe("string");
  });

  it("fabricates nothing: a missing disclosure is reported missing, the sink verdict is passed through", () => {
    const findings = validateDisclosures({ present: ["relationship"] });
    const report = secPostureReport(TIER_POSTURE.high, buildSecContribution(), findings, false);
    expect(report.sinkConforms).toBe(false); // verdict passed through, not coerced to true
    const missing = report.disclosures.filter((f) => f.status === "missing");
    expect(missing.length).toBeGreaterThan(0);
  });

  it("reports the effective tier + minimum + rules honestly", () => {
    const report = secPostureReport(
      TIER_POSTURE.critical,
      buildSecContribution(),
      validateDisclosures({ present: [] }),
      true,
    );
    expect(report.framework).toBe("sec");
    expect(report.effectiveTier).toBe("critical");
    expect(report.minimumTier).toBe("high");
    expect(report.rules).toContain("rule-17a-4");
  });
});
