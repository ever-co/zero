/**
 * @ever-zero/compliance-sec — T010: all three SEC families register as floor-guard-visible tightenings.
 *
 * Creds-free / offline-deterministic. Drives the REAL kernel resolveGovernance handshake (FR-018) with
 * the SEC contribution adapted onto the kernel's existing FrameworkContribution placeholder — proving
 * the registration path WITHOUT editing the kernel. Supervision (min tier), Recordkeeping (audit
 * mandated), and Disclosures (the requirement set provenance) all surface as tightenings; selecting the
 * framework below the SEC minimum is a configuration error.
 */

import { describe, expect, it } from "vitest";

import { resolveGovernance, Selection } from "@ever-zero/kernel";
import type { AuditSink, GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import { buildSecContribution, toFrameworkContribution } from "../src/index.js";

function recordingSink(): AuditSink {
  const events: GovernanceEvent[] = [];
  return { write: async (e: GovernanceEvent) => void events.push(e) };
}

function selectionFor(risk_tier: RiskTier): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

describe("@ever-zero/compliance-sec — the three families register behind the 039 seam (T010)", () => {
  it("the SEC contribution applies cleanly when the active tier MEETS the SEC minimum (high)", async () => {
    const fw = toFrameworkContribution(buildSecContribution());
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
      frameworks: [fw],
    });
    // Supervision + Recordkeeping surface as posture tightenings via the real engine.
    expect(resolution.posture.auditMandated).toBe(true); // Recordkeeping rides the audit-mandated tier
    expect(resolution.posture.toolScopeEnforced).toBe(true); // supervised posture
  });

  it("selecting the SEC framework BELOW its minimum tier is a config error (FR-018 handshake)", async () => {
    const fw = toFrameworkContribution(buildSecContribution());
    await expect(
      resolveGovernance({
        selection: selectionFor("standard"),
        frameworks: [fw],
      }),
    ).rejects.toThrow(/compliance-sec|tier/i);
  });

  it("Disclosures provenance travels with the SEC contribution (Reg BI + Reg S-P)", () => {
    const c = buildSecContribution();
    expect(c.disclosures.length).toBeGreaterThan(0);
    for (const d of c.disclosures) expect(["reg-bi", "reg-s-p"]).toContain(d.rule);
    expect(c.rules).toContain("rule-17a-4");
  });
});
