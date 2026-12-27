/**
 * @ever-zero/compliance-sec — T034 (integration): boot the 039 engine with the SEC contribution adapted onto
 * the kernel's existing framework placeholder and assert it registers at the governance-resolve step and
 * passes the kernel floor-guard as tightenings.
 *
 * Creds-free / offline-deterministic. This exercises the REAL kernel `resolveGovernance` registration
 * path (the engine + kernel wiring is 039's; this only proves the SEC contribution registers) WITHOUT
 * editing the engine. The contribution rides the existing `{ name, minTier?, tighten? }` placeholder via
 * `toFrameworkContribution`; the floor-guard folds the tightening (FR-001/FR-008; 039 FR-014).
 */

import { describe, expect, it } from "vitest";

import { resolveGovernance, Selection } from "@ever-zero/kernel";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { AuditSink, GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import { buildSecContribution, toFrameworkContribution } from "../../src/index.js";

function recordingSink(): AuditSink {
  const events: GovernanceEvent[] = [];
  return { write: async (e: GovernanceEvent) => void events.push(e) };
}

function selectionFor(risk_tier: RiskTier): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

describe("@ever-zero/compliance-sec — registration at the 039 governance-resolve step (T034)", () => {
  it("the SEC contribution registers and tightens through the real engine at 'high'", async () => {
    const fw = toFrameworkContribution(buildSecContribution());
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
      frameworks: [fw],
    });
    // The tightenings survive the kernel floor-guard.
    expect(resolution.posture.auditMandated).toBe(true);
    expect(resolution.posture.toolScopeEnforced).toBe(true);
    // The engine still owns the source attribution (always-on default provider).
    expect(resolution.source).toBe("native");
  });

  it("the adapted contribution exposes ONLY the generic kernel shape (no SEC vocabulary crosses the seam)", () => {
    const fw = toFrameworkContribution(buildSecContribution());
    expect(fw.name).toBe("@ever-zero/compliance-sec");
    expect(fw.minTier).toBe("high");
    expect(Object.keys(fw).sort()).toEqual(["minTier", "name", "tighten"]);
    // No SEC rule data leaks onto the adapter.
    expect(fw).not.toHaveProperty("rules");
    expect(fw).not.toHaveProperty("disclosures");
  });

  it("without the SEC framework the resolved posture is byte-identical to bare 039 (opt-in preserved)", async () => {
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
    });
    expect(resolution.posture).toEqual(TIER_POSTURE.high);
  });
});
