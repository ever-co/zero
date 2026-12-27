/**
 * @ever-zero/compliance-sec — T036 (integration): Rule 17a-4 audit profile end-to-end.
 *
 * Creds-free / offline-deterministic. At the audit-mandated tier the SEC minimum guarantees, every
 * engine `GovernanceEvent` is recordable in 17a-4 form through the configured conforming sink; a
 * non-conforming / absent sink fails closed (FR-005/FR-006; NFR-002). The 039 engine boots with the SEC
 * contribution; the package-internal 17a-4 conformance check guards the sink. No edit to the engine.
 */

import { describe, expect, it } from "vitest";

import { resolveGovernance, Selection } from "@ever-zero/kernel";
import type { GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import {
  buildSecContribution,
  toFrameworkContribution,
  contributeSec,
  inMemorySec17a4Sink,
  defaultSec17a4Profile,
  recordableUnder17a4,
  assert17a4Conformance,
} from "../../src/index.js";

import { TIER_POSTURE } from "@ever-zero/core/governance";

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

describe("@ever-zero/compliance-sec — Rule 17a-4 end-to-end (T036, FR-005/FR-006)", () => {
  it("at the audit-mandated SEC tier, the engine boots with a conforming sink", async () => {
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: inMemorySec17a4Sink(),
      frameworks: [toFrameworkContribution(buildSecContribution())],
    });
    expect(resolution.posture.auditMandated).toBe(true);
  });

  it("every GovernanceEvent is recordable in 17a-4 form through the conforming sink (append-only)", async () => {
    const sink = inMemorySec17a4Sink();
    const profile = defaultSec17a4Profile();
    expect(await recordableUnder17a4(sampleEvent, sink, profile)).toBe(true);
    expect(await recordableUnder17a4({ ...sampleEvent, reason: "deny-rule" }, sink, profile)).toBe(true);
    expect(sink.records()).toHaveLength(2);
    expect(sink.records()[0]?.reason).toBe("allow-rule"); // write-once: first record intact
  });

  it("a non-conforming / absent sink fails closed when the posture mandates audit (FR-006)", async () => {
    const profile = defaultSec17a4Profile();
    expect(() => assert17a4Conformance(undefined, profile)).toThrow(/17a-4|fail closed/i);
    // The contributeSec wrapper fails closed at boot on a non-conforming sink at an audit-mandated tier.
    const base = { resolve: () => TIER_POSTURE.high };
    const wrapped = contributeSec(base);
    await expect(wrapped.resolve("high", { auditSink: undefined })).rejects.toThrow(/17a-4|sink/i);
  });
});
