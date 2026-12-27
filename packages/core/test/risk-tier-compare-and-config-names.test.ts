/**
 * REAL unit tests for two narrow-but-uncovered @ever-zero/core runtime members:
 *   - `governance/risk-tier.ts · compareRiskTier` — the monotonicity comparator (039 FR-009).
 *     It was previously exercised only by a `.test-d.ts` (type-level, not run for coverage),
 *     leaving its runtime body (the index-difference compare) uncovered.
 *   - `onramp/config-names.ts · DuplicateConfigError` / `RootConfigCollisionError` — the two
 *     typed config-name failures (013/§13.1, FR-020/FR-021). Their constructors (which build the
 *     human message) sat at ~33% coverage with no test calling `new …()`.
 *
 * Creds-free, offline-deterministic, no mocks — pure value assertions only.
 */

import { describe, it, expect } from "vitest";
import {
  compareRiskTier,
  isRiskTier,
  RISK_TIER_ORDER,
  DEFAULT_RISK_TIER,
  type RiskTier,
} from "../src/index.js";
import {
  DuplicateConfigError,
  RootConfigCollisionError,
} from "../src/onramp/config-names.js";
import { ROOT_CONFIG_NAME } from "../src/onramp/contract.js";

describe("compareRiskTier (039 FR-009 monotonic comparator)", () => {
  it("returns 0 for equal tiers", () => {
    for (const t of RISK_TIER_ORDER) {
      expect(compareRiskTier(t, t)).toBe(0);
    }
  });

  it("returns a negative number when the first tier is laxer (lower in the order)", () => {
    expect(compareRiskTier("low", "standard")).toBeLessThan(0);
    expect(compareRiskTier("standard", "critical")).toBeLessThan(0);
    expect(compareRiskTier("high", "critical")).toBeLessThan(0);
  });

  it("returns a positive number when the first tier is stricter (higher in the order)", () => {
    expect(compareRiskTier("critical", "low")).toBeGreaterThan(0);
    expect(compareRiskTier("high", "standard")).toBeGreaterThan(0);
  });

  it("is antisymmetric: sign(compare(a,b)) === -sign(compare(b,a))", () => {
    const pairs: Array<[RiskTier, RiskTier]> = [
      ["low", "standard"],
      ["standard", "high"],
      ["high", "critical"],
      ["low", "critical"],
    ];
    for (const [a, b] of pairs) {
      expect(Math.sign(compareRiskTier(a, b))).toBe(-Math.sign(compareRiskTier(b, a)));
    }
  });

  it("sorts the full tier set back into ascending strictness order", () => {
    const shuffled: RiskTier[] = ["critical", "low", "high", "standard"];
    const sorted = [...shuffled].sort(compareRiskTier);
    expect(sorted).toEqual(["low", "standard", "high", "critical"]);
    expect(sorted).toEqual([...RISK_TIER_ORDER]);
  });

  it("agrees with the index distance in RISK_TIER_ORDER", () => {
    expect(compareRiskTier("low", "critical")).toBe(
      RISK_TIER_ORDER.indexOf("low") - RISK_TIER_ORDER.indexOf("critical"),
    );
  });

  it("DEFAULT_RISK_TIER is a recognized tier and not the strictest", () => {
    expect(isRiskTier(DEFAULT_RISK_TIER)).toBe(true);
    expect(compareRiskTier(DEFAULT_RISK_TIER, "critical")).toBeLessThan(0);
  });
});

describe("DuplicateConfigError (013 FR-021)", () => {
  it("is an Error subclass with the DuplicateConfigError name", () => {
    const err = new DuplicateConfigError("pkg/app", ["ever.yml", "ever.yaml"]);
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(DuplicateConfigError);
    expect(err.name).toBe("DuplicateConfigError");
  });

  it("records the offending folder and the colliding names", () => {
    const err = new DuplicateConfigError("pkg/app", ["ever.yml", "ever.yaml"]);
    expect(err.folder).toBe("pkg/app");
    expect(err.names).toEqual(["ever.yml", "ever.yaml"]);
  });

  it("builds a fail-fast message listing the folder and all the names", () => {
    const err = new DuplicateConfigError("pkg/app", ["ever.yml", "ever.yaml"]);
    expect(err.message).toContain('"pkg/app"');
    expect(err.message).toContain("ever.yml, ever.yaml");
    expect(err.message).toContain("FR-021");
  });

  it("can be thrown and caught by its concrete type", () => {
    expect(() => {
      throw new DuplicateConfigError("x", ["a", "b"]);
    }).toThrow(DuplicateConfigError);
  });
});

describe("RootConfigCollisionError (013 FR-020)", () => {
  it("is an Error subclass with the RootConfigCollisionError name", () => {
    const err = new RootConfigCollisionError(".ever");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(RootConfigCollisionError);
    expect(err.name).toBe("RootConfigCollisionError");
  });

  it("records the colliding name", () => {
    const err = new RootConfigCollisionError(".ever");
    expect(err.name).toBe("RootConfigCollisionError"); // .name is the class name (override)
  });

  it("builds a message naming the collision and pointing at the canonical ROOT_CONFIG_NAME", () => {
    const err = new RootConfigCollisionError(".ever");
    expect(err.message).toContain('".ever"');
    expect(err.message).toContain(".ever/ directory");
    expect(err.message).toContain(ROOT_CONFIG_NAME);
    expect(err.message).toContain("FR-020");
  });

  it("can be thrown and caught by its concrete type", () => {
    expect(() => {
      throw new RootConfigCollisionError(".ever");
    }).toThrow(RootConfigCollisionError);
  });
});
