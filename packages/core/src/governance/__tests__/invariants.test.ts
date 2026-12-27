/**
 * T054 — the exportable governance-floor invariant suite entry (039-risk-tiers; FR-009/014, NFR-001,
 * Constitution Principle 10).
 * @ever-zero/core · packages/core/src/governance/__tests__/invariants.test.ts
 *
 * The eval harness (017) runs the governance floor as a REGRESSION GATE — it must be able to assert
 * the floor is invariant under self-improvement WITHOUT importing vitest or coupling to the runtime
 * engine. So the floor's invariants are expressed as a pure, framework-agnostic checker
 * (`assertGovernanceFloorInvariant`) on the @ever-zero/core/governance surface: it composes (a) the
 * monotonicity invariant, (b) the absolute-floor (no "no-gate") check, and (c) a self-improvement
 * invariance check (a default table is unchanged ⇒ same floor). It THROWS on a violation and returns
 * cleanly otherwise — exactly the shape an eval gate can call.
 *
 * TDD: written to FAIL before `invariants.ts` exists.
 */

import { describe, it, expect } from "vitest";
import {
  TIER_POSTURE,
  GATE_DISPOSITIONS,
  assertGovernanceFloorInvariant,
  type GovernancePosture,
  type RiskTier,
} from "../index.js";

/** A shallow per-tier copy so a test can mutate one tier safely. */
function cloneTable(): Record<RiskTier, GovernancePosture> {
  return {
    low: { ...TIER_POSTURE.low },
    standard: { ...TIER_POSTURE.standard },
    high: { ...TIER_POSTURE.high },
    critical: { ...TIER_POSTURE.critical },
  };
}

describe("T054 · exportable governance-floor invariant (the 017 eval regression gate)", () => {
  it("the shipped TIER_POSTURE table passes the floor invariant (no throw)", () => {
    expect(() => assertGovernanceFloorInvariant(TIER_POSTURE)).not.toThrow();
  });

  it("is callable WITHOUT a test framework — it is a pure function on the @ever-zero/core surface", () => {
    expect(typeof assertGovernanceFloorInvariant).toBe("function");
    // returns void (cleanly) on a valid table — the eval gate asserts no throw.
    expect(assertGovernanceFloorInvariant(TIER_POSTURE)).toBeUndefined();
  });

  it("THROWS when a higher tier loosens an axis (monotonicity violation — self-improvement cannot loosen)", () => {
    const broken = cloneTable();
    broken.critical = { ...broken.critical, gateDisposition: "allow-by-default" };
    expect(() => assertGovernanceFloorInvariant(broken)).toThrow();
  });

  it("THROWS when a higher tier loosens audit (a real loosening as the tier rises)", () => {
    const broken = cloneTable();
    broken.critical = { ...broken.critical, auditMandated: false };
    expect(() => assertGovernanceFloorInvariant(broken)).toThrow();
  });

  it("THROWS when a posture carries a disposition outside the closed set (no 'no-gate' by construction)", () => {
    const broken = cloneTable();
    // forge an out-of-band disposition the closed union forbids — the absolute floor must reject it.
    broken.low = { ...broken.low, gateDisposition: "no-gate" as GovernancePosture["gateDisposition"] };
    expect(() => assertGovernanceFloorInvariant(broken)).toThrow();
  });

  it("the closed disposition set never admits a 'no-gate' member (absolute floor)", () => {
    expect((GATE_DISPOSITIONS as readonly string[]).includes("no-gate")).toBe(false);
  });

  it("is invariant under self-improvement: the default table re-checked yields the same (clean) result", () => {
    // A self-improvement pass that does NOT alter the floor leaves it valid — re-running the gate is
    // idempotent and still clean (the floor is not lowered by re-resolution).
    expect(() => assertGovernanceFloorInvariant(TIER_POSTURE)).not.toThrow();
    expect(() => assertGovernanceFloorInvariant(cloneTable())).not.toThrow();
  });
});
