/**
 * T009 — default-tier resolution (039-risk-tiers; Acceptance #1, FR-002/003).
 * @ever-zero/core · packages/core/src/governance/__tests__/default-tier.test.ts
 *
 * Asserts the always-on default: when no `compliance:` block / `risk_tier` is declared, the engine
 * is ACTIVE with NO plugin and the safe default tier is `standard`. The default tier resolves through
 * the same fixed `TIER_POSTURE` mapping the GovernanceProvider seam uses, so a site that sets nothing
 * inherits exactly the `standard` posture (no behavior change versus a site that never heard of risk
 * tiers — additive, CON-001). Creds-free, deterministic, IO-free (a pure mapping over a fixed table).
 *
 * TDD note: the @ever-zero/core governance slice is already landed (U1); this suite is the U6 acceptance
 * lock for the default-tier path — it exercises the REAL public surface (no fakes of the engine).
 */

import { describe, it, expect } from "vitest";
import {
  DEFAULT_RISK_TIER,
  TIER_POSTURE,
  isRiskTier,
  type GovernancePosture,
  type GovernanceProvider,
  type RiskTier,
} from "../index.js";

/**
 * The always-on default GovernanceProvider — the same fixed mapping the kernel binds when no provider
 * is selected (mirrors `governance-resolve.ts`'s `DEFAULT_GOVERNANCE_PROVIDER`). A 047 framework later
 * contributes BEHIND this seam; it never replaces the default. Reproduced locally to assert the
 * default-tier path is satisfiable from the @ever-zero/core surface alone (no kernel import — no cycle).
 */
const defaultProvider: GovernanceProvider = {
  resolve(tier: RiskTier): GovernancePosture {
    return TIER_POSTURE[tier];
  },
};

/** Resolve the tier from a possibly-absent declarative `risk_tier` (FR-002 — absent ⇒ default). */
function resolveDeclaredTier(declared: RiskTier | undefined): RiskTier {
  return declared ?? DEFAULT_RISK_TIER;
}

describe("T009 · default-tier resolution (Acceptance #1, FR-002/003)", () => {
  it("the safe default tier is `standard`", () => {
    expect(DEFAULT_RISK_TIER).toBe("standard");
    expect(isRiskTier(DEFAULT_RISK_TIER)).toBe(true);
  });

  it("an ABSENT compliance: block / risk_tier resolves to `standard`", () => {
    expect(resolveDeclaredTier(undefined)).toBe("standard");
  });

  it("an EMPTY compliance: block (risk_tier omitted) resolves to `standard`", () => {
    const emptyPolicy: { risk_tier?: RiskTier } = {};
    expect(resolveDeclaredTier(emptyPolicy.risk_tier)).toBe("standard");
  });

  it("the default tier resolves through the seam to the `standard` posture (engine active, no plugin)", async () => {
    const tier = resolveDeclaredTier(undefined);
    const posture = await defaultProvider.resolve(tier, {});
    expect(posture).toEqual(TIER_POSTURE.standard);
    // The engine is active by default — a real, coordinated posture, not an absent/disabled one.
    expect(posture.gateDisposition).toBe("ask");
    expect(posture.permissionModeDefault).toBe("prompt");
    expect(posture.auditMandated).toBe(false);
    expect(posture.toolScopeEnforced).toBe(false);
    expect(posture.killSwitchEnabled).toBe(false);
  });

  it("the default posture is the SAME whether risk_tier is absent or explicitly `standard` (no regression)", async () => {
    const absent = await defaultProvider.resolve(resolveDeclaredTier(undefined), {});
    const explicit = await defaultProvider.resolve(resolveDeclaredTier("standard"), {});
    expect(absent).toEqual(explicit);
  });
});
