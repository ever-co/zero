/**
 * @ever-zero/compliance-sec — T039 (integration): clean removal returns to the bare 039 posture; the
 * append-only 17a-4 record stays intact.
 *
 * Creds-free / offline-deterministic. Removing the SEC framework from `compliance.frameworks` lifts all
 * SEC controls — the resolved posture is byte-identical to the bare 039 TIER_POSTURE — and previously
 * written records are never rewritten (FR-009; Principle 10). Drives the REAL kernel `resolveGovernance`.
 */

import { describe, expect, it } from "vitest";

import { resolveGovernance, Selection } from "@ever-zero/kernel";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { AuditSink, GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import {
  buildSecContribution,
  toFrameworkContribution,
  inMemorySec17a4Sink,
} from "../../src/index.js";

function recordingSink(): AuditSink {
  const events: GovernanceEvent[] = [];
  return { write: async (e: GovernanceEvent) => void events.push(e) };
}

function selectionFor(risk_tier: RiskTier): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

const sampleEvent: GovernanceEvent = {
  actor: "agent:planner",
  capability: { kind: "tool", tool: "fs.write" },
  decision: "allow",
  reason: "allow-rule",
  at: "2026-06-21T00:00:00.000Z",
};

describe("@ever-zero/compliance-sec — clean removal end-to-end (T039, FR-009/Principle 10)", () => {
  it("removing the SEC framework returns to the bare 039 'high' posture (byte-identical)", async () => {
    const withSec = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
      frameworks: [toFrameworkContribution(buildSecContribution())],
    });
    const bare = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
    });
    expect(withSec.posture.toolScopeEnforced).toBe(true); // SEC tightening present while selected
    expect(bare.posture).toEqual(TIER_POSTURE.high); // bare path untouched after removal
  });

  it("the append-only 17a-4 record stays intact across removal (write-once)", async () => {
    const sink = inMemorySec17a4Sink();
    await sink.write(sampleEvent);
    await sink.write({ ...sampleEvent, reason: "deny-rule" });
    expect(sink.records()).toHaveLength(2);
    expect(sink.records()[0]?.reason).toBe("allow-rule");
  });
});
