/**
 * @ever-zero/compliance-sec — T035 (integration): Reg BI supervision end-to-end through the 039 min-tier
 * handshake.
 *
 * Creds-free / offline-deterministic. The SEC supervisory minimum (`high`) raises the floor through the
 * real engine handshake: below it the engine errors (FR-018), at/above it the supervised posture holds
 * and the SEC control can only TIGHTEN (FR-004; 039 FR-014). Drives the REAL kernel `resolveGovernance`.
 */

import { describe, expect, it } from "vitest";

import { resolveGovernance, Selection } from "@ever-zero/kernel";
import { compareRiskTier } from "@ever-zero/core/governance";
import type { AuditSink, GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import { buildSecContribution, toFrameworkContribution, SEC_MINIMUM_TIER } from "../../src/index.js";

function recordingSink(): AuditSink {
  const events: GovernanceEvent[] = [];
  return { write: async (e: GovernanceEvent) => void events.push(e) };
}

function selectionFor(risk_tier: RiskTier): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

describe("@ever-zero/compliance-sec — Reg BI supervision end-to-end (T035, FR-004/FR-018)", () => {
  it("BELOW the SEC minimum tier is a configuration error (handshake refuses)", async () => {
    const fw = toFrameworkContribution(buildSecContribution());
    await expect(
      resolveGovernance({ selection: selectionFor("standard"), frameworks: [fw] }),
    ).rejects.toThrow(/tier|compliance-sec/i);
  });

  it("AT the SEC minimum tier the supervised posture holds (tool-scope + audit)", async () => {
    const fw = toFrameworkContribution(buildSecContribution());
    const resolution = await resolveGovernance({
      selection: selectionFor(SEC_MINIMUM_TIER),
      auditSink: recordingSink(),
      frameworks: [fw],
    });
    expect(resolution.posture.toolScopeEnforced).toBe(true);
    expect(resolution.posture.auditMandated).toBe(true);
    expect(compareRiskTier(resolution.posture.tier, SEC_MINIMUM_TIER)).toBeGreaterThanOrEqual(0);
  });

  it("ABOVE the SEC minimum tier the supervised posture still holds (tighten-only never loosens)", async () => {
    const fw = toFrameworkContribution(buildSecContribution());
    const resolution = await resolveGovernance({
      selection: selectionFor("critical"),
      auditSink: recordingSink(),
      frameworks: [fw],
    });
    expect(resolution.posture.toolScopeEnforced).toBe(true);
    expect(resolution.posture.auditMandated).toBe(true);
    expect(resolution.posture.tier).toBe("critical");
  });
});
