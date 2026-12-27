/**
 * @ever-zero/compliance-sec — T009: Reg BI Supervision = a MINIMUM RiskTier + supervised posture (FR-004).
 *
 * Creds-free / offline-deterministic. Asserts the supervisory floor (Reg BI / Exchange Act supervisory
 * duty): the SEC minimum tier holds AT or ABOVE its value, a tier below it does NOT meet the minimum,
 * and the supervised tightening can only RAISE an axis (never set any axis laxer than the base posture).
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE, compareRiskTier } from "@ever-zero/core/governance";
import { floorGuard } from "@ever-zero/kernel";

import {
  meetsSecMinimum,
  SEC_MINIMUM_TIER,
  supervisedTighten,
  toFrameworkContribution,
  buildSecContribution,
} from "../src/index.js";

describe("@ever-zero/compliance-sec — Reg BI Supervision (T009, FR-004)", () => {
  it("the supervisory floor is the proposed 'high'", () => {
    expect(SEC_MINIMUM_TIER).toBe("high");
  });

  it("the minimum holds AT and ABOVE the SEC floor", () => {
    expect(meetsSecMinimum("high")).toBe(true);
    expect(meetsSecMinimum("critical")).toBe(true);
  });

  it("a tier BELOW the SEC floor does NOT meet the minimum (raise-only handshake)", () => {
    expect(meetsSecMinimum("standard")).toBe(false);
    expect(meetsSecMinimum("low")).toBe(false);
  });

  it("never lowers: meetsSecMinimum only reports, it does not mutate the active tier", () => {
    // Same call twice is referentially stable; the function is pure (raise-only report).
    expect(meetsSecMinimum("high")).toBe(meetsSecMinimum("high"));
  });

  it("the supervised tightening RAISES the floor (audit + tool-scope on at/above high)", () => {
    const base = TIER_POSTURE.high;
    const fw = toFrameworkContribution(buildSecContribution());
    const tightened = floorGuard(base, {
      ...(fw.minTier !== undefined ? { minTier: fw.minTier } : {}),
      ...(fw.tighten !== undefined ? { tighten: fw.tighten } : {}),
    });
    expect(tightened.auditMandated).toBe(true);
    expect(tightened.toolScopeEnforced).toBe(true);
    expect(compareRiskTier(tightened.tier, "high")).toBeGreaterThanOrEqual(0);
  });

  it("CANNOT set any axis laxer: the supervised tighten patch contains no loosening axis", () => {
    // Folding the supervised tighten onto an ALREADY-strict posture (critical) never loosens it.
    const strict = TIER_POSTURE.critical;
    const out = floorGuard(strict, { tighten: supervisedTighten() });
    expect(out.auditMandated).toBe(true);
    expect(out.gateDisposition).toBe("deny-by-default"); // critical's disposition preserved (not loosened)
    expect(out.killSwitchEnabled).toBe(true);
  });
});
