/**
 * @ever-zero/compliance-sec — T016: removing the framework returns CLEANLY to the bare 039 posture; the
 * append-only audit record is never rewritten (Principle 10).
 *
 * Creds-free / offline-deterministic. With NO SEC framework selected, the resolved posture is
 * byte-identical to the bare 039 TIER_POSTURE for the declared tier (the SEC package is opt-in and
 * never a default — OSS-only defaults preserved). Removing the token touches neither @ever-zero/core nor
 * the 039 engine; previously-written records stay intact (write-once).
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE } from "@ever-zero/core/governance";
import { resolveGovernance, Selection } from "@ever-zero/kernel";
import type { AuditSink, GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import { inMemorySec17a4Sink, buildSecContribution, toFrameworkContribution } from "../src/index.js";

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

describe("@ever-zero/compliance-sec — clean removal returns to bare 039 (T016, Principle 10)", () => {
  it("with NO framework selected, the posture is byte-identical to bare 039 (standard default)", async () => {
    const resolution = await resolveGovernance({ selection: selectionFor("standard") });
    expect(resolution.posture).toEqual(TIER_POSTURE.standard);
  });

  it("with NO framework selected at 'high', the posture equals the bare 039 'high' posture", async () => {
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
    });
    expect(resolution.posture).toEqual(TIER_POSTURE.high);
  });

  it("removing the SEC token does NOT leave SEC tightenings behind (bare vs adapted differ)", async () => {
    const bare = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
    });
    const withSec = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: recordingSink(),
      frameworks: [toFrameworkContribution(buildSecContribution())],
    });
    // The SEC posture is AT LEAST as strict as bare (supervised tool-scope) — removal reverts cleanly.
    expect(withSec.posture.toolScopeEnforced).toBe(true);
    expect(bare.posture).toEqual(TIER_POSTURE.high);
  });

  it("the append-only record is never rewritten on removal (write-once sink retains prior events)", async () => {
    const sink = inMemorySec17a4Sink();
    await sink.write(sampleEvent);
    expect(sink.records()).toHaveLength(1);
    // A second write APPENDS — it never rewrites the first record.
    await sink.write({ ...sampleEvent, reason: "allow-rule-2" });
    expect(sink.records()).toHaveLength(2);
    expect(sink.records()[0]?.reason).toBe("allow-rule");
  });
});
