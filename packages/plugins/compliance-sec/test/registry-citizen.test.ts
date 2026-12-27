/**
 * @ever-zero/compliance-sec — T008: behaves as ONE citizen of an extensible framework registry (CON-002).
 *
 * Creds-free / offline-deterministic. Composes the SEC contribution alongside a SECOND, neutral
 * stand-in framework (a generic placeholder — names NO other regulator) through the REAL kernel
 * applyFrameworks/floorGuard path, and asserts the UNION of their tightenings composes monotonically:
 * neither framework assumes exclusivity, and the result is at least as strict as either alone.
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE, compareRiskTier } from "@ever-zero/core/governance";
import { floorGuard } from "@ever-zero/kernel";
import type { FrameworkContribution } from "@ever-zero/kernel";

import { buildSecContribution, toFrameworkContribution } from "../src/index.js";

/** A neutral SECOND framework — a generic stand-in, names no regulator (it could be any 047 package). */
const otherFramework: FrameworkContribution = {
  name: "stand-in-framework",
  minTier: "standard",
  tighten: { killSwitchEnabled: true },
};

describe("@ever-zero/compliance-sec — one citizen of the registry (T008, CON-002)", () => {
  it("composes alongside a second stand-in framework — union of tightenings applies", () => {
    const sec = toFrameworkContribution(buildSecContribution());
    let posture = TIER_POSTURE.high; // active tier >= SEC minimum 'high'
    for (const fw of [sec, otherFramework]) {
      posture = floorGuard(posture, {
        ...(fw.minTier !== undefined ? { minTier: fw.minTier } : {}),
        ...(fw.tighten !== undefined ? { tighten: fw.tighten } : {}),
      });
    }
    // SEC raised audit/supervision; the other framework added the kill-switch — both survive (union).
    expect(posture.auditMandated).toBe(true);
    expect(posture.killSwitchEnabled).toBe(true);
    expect(compareRiskTier(posture.tier, "high")).toBeGreaterThanOrEqual(0);
  });

  it("order-independence: SEC-then-other and other-then-SEC reach the same composed posture", () => {
    const sec = toFrameworkContribution(buildSecContribution());
    const apply = (order: FrameworkContribution[]) => {
      let p = TIER_POSTURE.high;
      for (const fw of order) {
        p = floorGuard(p, {
          ...(fw.minTier !== undefined ? { minTier: fw.minTier } : {}),
          ...(fw.tighten !== undefined ? { tighten: fw.tighten } : {}),
        });
      }
      return p;
    };
    expect(apply([sec, otherFramework])).toEqual(apply([otherFramework, sec]));
  });

  it("the SEC contribution names no other regulator (its token is exactly 'sec')", () => {
    expect(buildSecContribution().framework).toBe("sec");
  });
});
