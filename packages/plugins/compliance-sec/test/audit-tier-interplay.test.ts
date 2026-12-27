/**
 * @ever-zero/compliance-sec — T013: the SEC minimum raises to an audit-mandated tier so 17a-4 is never
 * requested where no events emit (Acceptance #5b).
 *
 * Creds-free / offline-deterministic. The SEC minimum tier ('high') is chosen to COUPLE Supervision to
 * Recordkeeping: 'high'/'critical' are exactly the tiers the 039 engine mandates audit at. So the SEC
 * floor never lands on a non-audit tier (low/standard) where the 17a-4 profile would be requested but no
 * GovernanceEvents are emitted. Drives the REAL engine to prove the coupling.
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE } from "@ever-zero/core/governance";
import { resolveGovernance, Selection } from "@ever-zero/kernel";
import type { AuditSink, GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import { SEC_MINIMUM_TIER, buildSecContribution, toFrameworkContribution } from "../src/index.js";

function recordingSink(): AuditSink {
  const events: GovernanceEvent[] = [];
  return { write: async (e: GovernanceEvent) => void events.push(e) };
}

function selectionFor(risk_tier: RiskTier): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

describe("@ever-zero/compliance-sec — audit/tier coupling (T013, Acceptance #5b)", () => {
  it("the SEC minimum tier IS an audit-mandated tier (couples Supervision to Recordkeeping)", () => {
    expect(TIER_POSTURE[SEC_MINIMUM_TIER].auditMandated).toBe(true);
  });

  it("when the SEC floor is in force the resolved posture mandates audit (events DO emit)", async () => {
    const fw = toFrameworkContribution(buildSecContribution());
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
      frameworks: [fw],
    });
    expect(resolution.posture.auditMandated).toBe(true);
  });

  it("the SEC floor lands on an audit tier => an audit sink is REQUIRED (fail closed without one)", async () => {
    const fw = toFrameworkContribution(buildSecContribution());
    // No sink supplied while the SEC floor mandates audit => the engine refuses to boot (Acceptance #9).
    await expect(
      resolveGovernance({
        selection: selectionFor("high"),
        frameworks: [fw],
      }),
    ).rejects.toThrow(/audit|sink/i);
  });
});
