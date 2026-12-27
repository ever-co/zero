/**
 * T007 — the fixed tier → posture mapping (039-risk-tiers; Acceptance #2/#3, FR-005/006/007/008).
 * @ever-zero/core · packages/core/src/governance/__tests__/mapping.test.ts
 *
 * Asserts the EXACT posture each of the four tiers resolves to through the frozen `TIER_POSTURE`
 * table. The mapping is fixed and IO-free (the spec copy at
 * docs/specs/039-risk-tiers/contracts/risk-tier.ts is authoritative). Creds-free, deterministic.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE } from "../index.js";

describe("T007 · TIER_POSTURE maps each tier to its exact posture (FR-005/006/007/008)", () => {
  it("low ⇒ allow-by-default, no audit, no scope, no kill-switch", () => {
    expect(TIER_POSTURE.low).toEqual({
      tier: "low",
      permissionModeDefault: "accept-edits",
      gateDisposition: "allow-by-default",
      auditMandated: false,
      toolScopeEnforced: false,
      killSwitchEnabled: false,
    });
  });

  it("standard ⇒ ask, no audit, no scope, no kill-switch", () => {
    expect(TIER_POSTURE.standard).toEqual({
      tier: "standard",
      permissionModeDefault: "prompt",
      gateDisposition: "ask",
      auditMandated: false,
      toolScopeEnforced: false,
      killSwitchEnabled: false,
    });
  });

  it("high ⇒ ask + audit + tool-scope, no kill-switch", () => {
    expect(TIER_POSTURE.high).toEqual({
      tier: "high",
      permissionModeDefault: "prompt",
      gateDisposition: "ask",
      auditMandated: true,
      toolScopeEnforced: true,
      killSwitchEnabled: false,
    });
  });

  it("critical ⇒ deny-by-default + audit + tool-scope + kill-switch", () => {
    expect(TIER_POSTURE.critical).toEqual({
      tier: "critical",
      permissionModeDefault: "read-only",
      gateDisposition: "deny-by-default",
      auditMandated: true,
      toolScopeEnforced: true,
      killSwitchEnabled: true,
    });
  });

  it("the table is frozen (the mapping cannot be mutated in place — Principle 1)", () => {
    expect(Object.isFrozen(TIER_POSTURE)).toBe(true);
  });

  it("every posture's `tier` field matches its key (self-consistent)", () => {
    for (const key of ["low", "standard", "high", "critical"] as const) {
      expect(TIER_POSTURE[key].tier).toBe(key);
    }
  });
});
