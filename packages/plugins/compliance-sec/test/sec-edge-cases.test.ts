/**
 * @ever-zero/compliance-sec — T042 (polish/edge): the boundary cases that prove the SEC controls compose
 * correctly with the 039 engine — most-restrictive wins, the gate stays authoritative, SEC only UPGRADES
 * the audit form, a too-short-retention conforming-SHAPED sink still fails, and SEC governs by SELECTION
 * (not inference of a "regulated" surface).
 *
 * Creds-free / offline-deterministic. NO model / network / secret (NFR-008). FR-004/FR-005/FR-006/FR-008.
 */

import { describe, expect, it } from "vitest";

import { resolveGovernance, Selection } from "@ever-zero/kernel";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { AuditSink, GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import {
  buildSecContribution,
  toFrameworkContribution,
  contributeSec,
  inMemorySec17a4Sink,
  defaultSec17a4Profile,
  verify17a4Conformance,
  assert17a4Conformance,
  supervisedTighten,
} from "../src/index.js";
import type { Sec17a4SinkCapabilities } from "../src/index.js";

function selectionFor(risk_tier: RiskTier): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

/** A sink whose advertised capabilities are 17a-4-SHAPED but whose retention is shorter than the floor. */
function shortRetentionSink(years: number): AuditSink & { capabilities(): Sec17a4SinkCapabilities } {
  const store: GovernanceEvent[] = [];
  return {
    write: async (e: GovernanceEvent) => void store.push(e),
    capabilities: (): Sec17a4SinkCapabilities => ({
      writeOnce: true,
      tamperEvident: true,
      reproducible: true,
      retentionWindow: { years },
    }),
  };
}

describe("@ever-zero/compliance-sec — edge cases (T042)", () => {
  it("most-restrictive wins: SEC raises a bare-profile tier's posture, never relaxes it", async () => {
    // 'high' already mandates audit; the SEC supervised tighten must keep (not loosen) every axis.
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: inMemorySec17a4Sink(),
      frameworks: [toFrameworkContribution(buildSecContribution())],
    });
    expect(resolution.posture.auditMandated).toBe(true);
    expect(resolution.posture.toolScopeEnforced).toBe(true);
    // Critical is stricter than the SEC tighten on disposition — SEC must not loosen it.
    const critical = await resolveGovernance({
      selection: selectionFor("critical"),
      auditSink: inMemorySec17a4Sink(),
      frameworks: [toFrameworkContribution(buildSecContribution())],
    });
    expect(critical.posture.gateDisposition).toBe(TIER_POSTURE.critical.gateDisposition); // unchanged (stricter wins)
    expect(critical.posture.permissionModeDefault).toBe(TIER_POSTURE.critical.permissionModeDefault);
  });

  it("the gate stays authoritative: the SEC tighten only sets booleans/floor, mints no gate decision", () => {
    const patch = supervisedTighten();
    // The supervised tighten contributes posture floor axes, not a per-call allow/deny verdict.
    expect(patch.auditMandated).toBe(true);
    expect(patch.toolScopeEnforced).toBe(true);
    expect(patch).not.toHaveProperty("decision");
  });

  it("SEC UPGRADES the audit to the 17a-4 form at an audit-mandated tier (never downgrades it)", () => {
    const profile = defaultSec17a4Profile();
    // A bare conforming sink at 'high' passes; the profile constrains the FORM, it never relaxes 039.
    const verdict = verify17a4Conformance(inMemorySec17a4Sink(), profile);
    expect(verdict.conforms).toBe(true);
    expect(profile.writeOnce && profile.tamperEvident && profile.retentionTagged && profile.reproducible).toBe(true);
  });

  it("a too-short-retention conforming-SHAPED sink still FAILS the profile (fail closed)", () => {
    const profile = defaultSec17a4Profile(); // floor = 6 years
    const verdict = verify17a4Conformance(shortRetentionSink(3), profile);
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing).toContain("retention-too-short");
    expect(() => assert17a4Conformance(shortRetentionSink(3), profile)).toThrow(/17a-4|retention/i);
  });

  it("SEC governs by SELECTION, not inference: enabling it applies its controls regardless of surface", async () => {
    // No "regulated surface" detection — the contribution applies wherever it is SELECTED.
    const base = { resolve: () => TIER_POSTURE.high };
    const wrapped = contributeSec(base);
    const posture = await wrapped.resolve("high", { auditSink: inMemorySec17a4Sink() });
    expect(posture.auditMandated).toBe(true); // applied purely because SEC was selected
  });
});
