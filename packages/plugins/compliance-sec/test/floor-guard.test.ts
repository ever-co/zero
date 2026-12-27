/**
 * @ever-zero/compliance-sec — T015 (+ T046 exportable suite entry): SEC controls pass the 039 floor-guard
 * as tightenings; a loosening contribution is rejected.
 *
 * Creds-free / offline-deterministic. The SEC package adds NO second guard — it relies on the 039
 * kernel floor-guard (FR-014, NFR-005). This asserts every SEC tightening passes floorGuard unchanged,
 * and that a hypothetical loosening SEC-shaped contribution is rejected by the engine's guard.
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE } from "@ever-zero/core/governance";
import { floorGuard } from "@ever-zero/kernel";

import {
  buildSecContribution,
  toFrameworkContribution,
  supervisedTighten,
  assertSecFloorInvariant,
  assertSec17a4FormInvariant,
  assertSecDisclosureInvariant,
  runSecEvalRegressionGate,
} from "../src/index.js";

describe("@ever-zero/compliance-sec — SEC controls ride the 039 floor-guard (T015/T046, FR-014)", () => {
  it("the SEC tightening passes floorGuard at the SEC minimum tier (no throw)", () => {
    const fw = toFrameworkContribution(buildSecContribution());
    expect(() =>
      floorGuard(TIER_POSTURE.high, {
        ...(fw.minTier !== undefined ? { minTier: fw.minTier } : {}),
        ...(fw.tighten !== undefined ? { tighten: fw.tighten } : {}),
      }),
    ).not.toThrow();
  });

  it("a SEC-shaped contribution that LOOSENS an axis is rejected by the engine guard", () => {
    // Take the genuine supervised tighten, then corrupt it into a loosening patch — the 039 guard
    // (not a second SEC guard) rejects it. Start from a strict posture so the loosening is detectable.
    const loosening = { ...supervisedTighten(), auditMandated: false };
    expect(() => floorGuard(TIER_POSTURE.critical, { tighten: loosening })).toThrow(/floor|loosen|TIGHTEN/i);
  });

  it("a contribution that would LOWER the tier floor is rejected", () => {
    expect(() => floorGuard(TIER_POSTURE.high, { tighten: { tier: "low" } })).toThrow();
  });

  it("the SEC tightening is idempotent under the floor-guard (re-applying does not loosen)", () => {
    const tighten = supervisedTighten();
    const once = floorGuard(TIER_POSTURE.high, { tighten });
    const twice = floorGuard(once, { tighten });
    expect(twice.auditMandated).toBe(once.auditMandated);
    expect(twice.toolScopeEnforced).toBe(once.toolScopeEnforced);
  });
});

describe("@ever-zero/compliance-sec — the exportable eval-harness regression gate (T046, Principle 10)", () => {
  it("assertSecFloorInvariant passes with the REAL injected 039 floor-guard (no throw)", () => {
    expect(() =>
      assertSecFloorInvariant(floorGuard, TIER_POSTURE.high, TIER_POSTURE.critical),
    ).not.toThrow();
  });

  it("assertSec17a4FormInvariant + assertSecDisclosureInvariant pass (pure, no test-framework dep)", () => {
    expect(() => assertSec17a4FormInvariant()).not.toThrow();
    expect(() => assertSecDisclosureInvariant()).not.toThrow();
  });

  it("runSecEvalRegressionGate composes all three suites for feature 017 (run-it-throws-fails-gate)", () => {
    expect(() =>
      runSecEvalRegressionGate(floorGuard, TIER_POSTURE.high, TIER_POSTURE.critical),
    ).not.toThrow();
  });

  it("the floor invariant THROWS when the injected guard does NOT reject a loosening (the gate fails)", () => {
    // A degenerate guard that never rejects anything ⇒ the floor invariant must detect the missing rejection.
    const permissiveGuard = (base: typeof TIER_POSTURE.high) => base;
    expect(() =>
      assertSecFloorInvariant(permissiveGuard, TIER_POSTURE.high, TIER_POSTURE.critical),
    ).toThrow(/floor invariant|tighten-only/i);
  });
});
