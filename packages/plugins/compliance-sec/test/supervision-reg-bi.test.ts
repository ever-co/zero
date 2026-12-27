/**
 * @ever-zero/compliance-sec — T023: the Reg BI supervision CONTROL named module (FR-004).
 *
 * Creds-free / offline-deterministic. The named family module `src/supervision/reg-bi.ts` is the
 * canonical Reg BI supervision control (the file tasks.md T023 fixes by path). It states the
 * supervisory minimum tier + the supervised-posture tightening EXPLICITLY — the supervised permission
 * mode default is confirm-each-action-or-stricter (>= "prompt") and the gate disposition is >= "ask" —
 * and it can only RAISE an axis (never set any axis laxer than the floor). Asserts the named exports
 * and the raise-only contract.
 */

import { describe, expect, it } from "vitest";

import {
  PERMISSION_MODE_STRICTNESS_ORDER,
  GATE_DISPOSITIONS,
  TIER_POSTURE,
  compareRiskTier,
} from "@ever-zero/core/governance";
import type { RiskTier } from "@ever-zero/core/governance";

import {
  REG_BI_MINIMUM_TIER,
  regBiSupervisedTighten,
  raiseToSecMinimum,
} from "../src/supervision/reg-bi.js";

/** Index of a permission mode in the looser→stricter order (higher = stricter). */
function modeRank(mode: string): number {
  return PERMISSION_MODE_STRICTNESS_ORDER.indexOf(mode as never);
}
/** Index of a gate disposition in the looser→stricter order (higher = stricter). */
function dispRank(disp: string): number {
  return GATE_DISPOSITIONS.indexOf(disp as never);
}

describe("@ever-zero/compliance-sec — Reg BI supervision control (T023, FR-004)", () => {
  it("declares the supervisory minimum tier (proposed 'high')", () => {
    expect(REG_BI_MINIMUM_TIER).toBe("high");
  });

  it("the supervised tightening defaults the permission mode to confirm-each-action-or-stricter", () => {
    const patch = regBiSupervisedTighten();
    expect(patch.permissionModeDefault).toBeDefined();
    // >= "prompt": confirm each consequential action (or plan / read-only — stricter).
    expect(modeRank(patch.permissionModeDefault!)).toBeGreaterThanOrEqual(modeRank("prompt"));
  });

  it("the supervised tightening sets the gate disposition to >= 'ask' (consequential access confirmed)", () => {
    const patch = regBiSupervisedTighten();
    expect(patch.gateDisposition).toBeDefined();
    expect(dispRank(patch.gateDisposition!)).toBeGreaterThanOrEqual(dispRank("ask"));
  });

  it("the supervised tightening mandates audit + tool-scope (the supervised posture)", () => {
    const patch = regBiSupervisedTighten();
    expect(patch.auditMandated).toBe(true);
    expect(patch.toolScopeEnforced).toBe(true);
  });

  it("contains NO loosening axis: every axis it sets is at least as strict as the high tier posture", () => {
    const patch = regBiSupervisedTighten();
    const high = TIER_POSTURE.high;
    if (patch.gateDisposition !== undefined) {
      expect(dispRank(patch.gateDisposition)).toBeGreaterThanOrEqual(dispRank(high.gateDisposition));
    }
    if (patch.permissionModeDefault !== undefined) {
      expect(modeRank(patch.permissionModeDefault)).toBeGreaterThanOrEqual(
        modeRank(high.permissionModeDefault),
      );
    }
    // Never declares a boolean axis as `false` (a tightening never disables a control).
    expect(patch.auditMandated).not.toBe(false);
    expect(patch.toolScopeEnforced).not.toBe(false);
  });

  it("returns a fresh patch each call (no shared mutable state)", () => {
    expect(regBiSupervisedTighten()).not.toBe(regBiSupervisedTighten());
    expect(regBiSupervisedTighten()).toEqual(regBiSupervisedTighten());
  });

  it("raiseToSecMinimum raises a sub-floor tier UP to the SEC minimum, never lowers", () => {
    expect(raiseToSecMinimum("low")).toBe("high");
    expect(raiseToSecMinimum("standard")).toBe("high");
    // At/above the floor: unchanged (raise-only — never lowers a stricter tier).
    expect(raiseToSecMinimum("high")).toBe("high");
    expect(raiseToSecMinimum("critical")).toBe("critical");
  });

  it("raiseToSecMinimum result is always >= the SEC minimum (the floor holds)", () => {
    const tiers: readonly RiskTier[] = ["low", "standard", "high", "critical"];
    for (const t of tiers) {
      expect(compareRiskTier(raiseToSecMinimum(t), REG_BI_MINIMUM_TIER)).toBeGreaterThanOrEqual(0);
    }
  });
});
