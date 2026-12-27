/**
 * T008 — the monotonicity invariant (039-risk-tiers; Acceptance #8, FR-009).
 * @ever-zero/core · packages/core/src/governance/__tests__/monotonicity.test.ts
 *
 * Asserts that the fixed mapping is MONOTONIC across EVERY axis under `low < standard < high <
 * critical`: a higher tier is never laxer on gate disposition, audit, tool scope, kill-switch, OR
 * the permission-mode default. `assertTierMonotone(TIER_POSTURE)` must hold; a hand-mutated table
 * where a higher tier loosens any axis (incl. the permission-mode default) MUST throw. Creds-free.
 */

import { describe, it, expect } from "vitest";
import {
  RISK_TIER_ORDER,
  TIER_POSTURE,
  assertTierMonotone,
  assertGovernanceFloorInvariant,
  PERMISSION_MODE_STRICTNESS_ORDER,
} from "../index.js";
import type { GovernancePosture, RiskTier, PermissionModeDefault } from "../index.js";

describe("T008 · the tier → posture mapping is monotonic across every axis (FR-009)", () => {
  it("assertTierMonotone(TIER_POSTURE) holds for the shipped table", () => {
    expect(() => assertTierMonotone(TIER_POSTURE)).not.toThrow();
  });

  it("the exportable 017 eval-harness regression gate also passes on the shipped table (T054)", () => {
    // `assertGovernanceFloorInvariant` is the framework-agnostic entry feature 017 runs as a
    // regression gate (monotonicity + the absolute floor + self-improvement invariance) WITHOUT
    // coupling the runtime engine to the eval gate.
    expect(() => assertGovernanceFloorInvariant(TIER_POSTURE)).not.toThrow();
  });

  it("for each adjacent pair the higher tier is at-least-as-strict on disposition/audit/scope/kill", () => {
    const dispOrder = ["allow-by-default", "ask", "deny-by-default"] as const;
    for (let i = 1; i < RISK_TIER_ORDER.length; i++) {
      const lower = TIER_POSTURE[RISK_TIER_ORDER[i - 1]!];
      const higher = TIER_POSTURE[RISK_TIER_ORDER[i]!];
      expect(dispOrder.indexOf(higher.gateDisposition)).toBeGreaterThanOrEqual(
        dispOrder.indexOf(lower.gateDisposition),
      );
      expect(Number(higher.auditMandated)).toBeGreaterThanOrEqual(Number(lower.auditMandated));
      expect(Number(higher.toolScopeEnforced)).toBeGreaterThanOrEqual(
        Number(lower.toolScopeEnforced),
      );
      expect(Number(higher.killSwitchEnabled)).toBeGreaterThanOrEqual(
        Number(lower.killSwitchEnabled),
      );
    }
  });

  it("the permission-mode default is also at-least-as-strict as the tier rises (the EXTENDED axis)", () => {
    const order = PERMISSION_MODE_STRICTNESS_ORDER;
    for (let i = 1; i < RISK_TIER_ORDER.length; i++) {
      const lower = TIER_POSTURE[RISK_TIER_ORDER[i - 1]!];
      const higher = TIER_POSTURE[RISK_TIER_ORDER[i]!];
      expect(order.indexOf(higher.permissionModeDefault)).toBeGreaterThanOrEqual(
        order.indexOf(lower.permissionModeDefault),
      );
    }
  });

  it("PERMISSION_MODE_STRICTNESS_ORDER ranks looser→stricter (bypass laxest, read-only/plan strictest)", () => {
    const order = PERMISSION_MODE_STRICTNESS_ORDER;
    expect(order.indexOf("bypass")).toBeLessThan(order.indexOf("accept-edits"));
    expect(order.indexOf("accept-edits")).toBeLessThan(order.indexOf("prompt"));
    expect(order.indexOf("prompt")).toBeLessThan(order.indexOf("read-only"));
  });

  it("a hand-mutated laxer-higher table FAILS the assert (disposition axis)", () => {
    const broken: Record<RiskTier, GovernancePosture> = {
      ...structuredCloneTable(),
      critical: { ...TIER_POSTURE.critical, gateDisposition: "allow-by-default" },
    };
    expect(() => assertTierMonotone(broken)).toThrow();
  });

  it("a hand-mutated laxer-higher table FAILS the assert (permission-mode axis)", () => {
    const broken: Record<RiskTier, GovernancePosture> = {
      ...structuredCloneTable(),
      // critical loosens its mode below high's 'prompt' → 'bypass' (laxer) ⇒ must throw.
      critical: { ...TIER_POSTURE.critical, permissionModeDefault: "bypass" as PermissionModeDefault },
    };
    expect(() => assertTierMonotone(broken)).toThrow();
  });

  it("a hand-mutated laxer-higher table FAILS the assert (audit axis)", () => {
    // critical loosens audit BELOW high (high audits, critical does not) ⇒ a real loosening ⇒ throw.
    const broken: Record<RiskTier, GovernancePosture> = {
      ...structuredCloneTable(),
      critical: { ...TIER_POSTURE.critical, auditMandated: false },
    };
    expect(() => assertTierMonotone(broken)).toThrow();
  });
});

/** A shallow per-tier copy of the shipped table so a test can mutate one tier safely. */
function structuredCloneTable(): Record<RiskTier, GovernancePosture> {
  return {
    low: { ...TIER_POSTURE.low },
    standard: { ...TIER_POSTURE.standard },
    high: { ...TIER_POSTURE.high },
    critical: { ...TIER_POSTURE.critical },
  };
}
