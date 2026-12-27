/**
 * T010 — invalid-tier rejection (039-risk-tiers; Acceptance #13, FR-016).
 * @ever-zero/core · packages/core/src/governance/__tests__/invalid-tier.test.ts
 *
 * Asserts an unknown `risk_tier` value is REJECTED by `isRiskTier` (the config-validation predicate),
 * never silently defaulted or admitted. The four tiers are the TOTAL set; anything else (a typo, a
 * near-miss like `"medium"`, a non-string, a case variant) is not a tier. A host validator built on
 * `isRiskTier` must surface a clear error rather than coercing to the default. Creds-free, IO-free.
 *
 * TDD note: the @ever-zero/core governance slice is already landed (U1); this suite is the U6 acceptance
 * lock for the invalid-tier path — it exercises the REAL public surface (`isRiskTier`).
 */

import { describe, it, expect } from "vitest";
import { isRiskTier, RISK_TIER_ORDER, DEFAULT_RISK_TIER, type RiskTier } from "../index.js";

/**
 * A minimal config-validator built on the REAL `isRiskTier` predicate — the shape a host (`0 validate`,
 * the kernel `Selection`) uses. It THROWS on an unknown tier (FR-016 — never defaulted, never admitted).
 */
function validateRiskTier(value: unknown): RiskTier {
  if (!isRiskTier(value)) {
    throw new Error(
      `invalid risk_tier: ${JSON.stringify(value)} (must be one of ${RISK_TIER_ORDER.join(", ")})`,
    );
  }
  return value;
}

describe("T010 · invalid risk_tier is rejected, never defaulted (Acceptance #13, FR-016)", () => {
  it("each of the four tiers is accepted", () => {
    for (const tier of RISK_TIER_ORDER) {
      expect(isRiskTier(tier)).toBe(true);
      expect(validateRiskTier(tier)).toBe(tier);
    }
  });

  it("a near-miss value (`medium`) is rejected — not coerced to the default", () => {
    expect(isRiskTier("medium")).toBe(false);
    expect(() => validateRiskTier("medium")).toThrow(/invalid risk_tier/);
  });

  it("an unknown / typo value is rejected with a clear error naming the valid set", () => {
    for (const bad of ["MEDIUM", "Low", "HIGH", "criticial", "none", "off", ""]) {
      expect(isRiskTier(bad)).toBe(false);
      expect(() => validateRiskTier(bad)).toThrow(/must be one of low, standard, high, critical/);
    }
  });

  it("a non-string value is rejected (never admitted as a tier)", () => {
    for (const bad of [undefined, null, 0, 1, true, {}, [], { risk_tier: "high" }]) {
      expect(isRiskTier(bad)).toBe(false);
      expect(() => validateRiskTier(bad)).toThrow(/invalid risk_tier/);
    }
  });

  it("an invalid tier is NOT silently replaced by the default tier", () => {
    expect(() => validateRiskTier("medium")).toThrow();
    // The default exists for an ABSENT value (T009), not for an INVALID one — the two paths differ.
    expect(isRiskTier(DEFAULT_RISK_TIER)).toBe(true);
  });
});
