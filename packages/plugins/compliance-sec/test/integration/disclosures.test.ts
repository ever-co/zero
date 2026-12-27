/**
 * @ever-zero/compliance-sec — T037 (integration): disclosure validation end-to-end through trace.ts.
 *
 * Creds-free / offline-deterministic. At boot the SEC framework validates the declared disclosure set
 * and surfaces present/missing findings through `trace.ts` onto the host observability sink; a missing
 * required disclosure is reported, never assumed complete (FR-007; Acceptance #8). The 039 engine boots
 * with the SEC contribution to produce the posture the report describes. No edit to the engine.
 */

import { describe, expect, it } from "vitest";

import { resolveGovernance, Selection } from "@ever-zero/kernel";
import type { RiskTier } from "@ever-zero/core/governance";

import {
  buildSecContribution,
  toFrameworkContribution,
  validateSecDisclosures,
  inMemorySec17a4Sink,
} from "../../src/index.js";
import { secPostureReport } from "../../src/report.js";
import { traceSecPosture, type SecTraceEvent, type SecTraceSink } from "../../src/trace.js";

function selectionFor(risk_tier: RiskTier): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

function collectingSink(): { sink: SecTraceSink; events: SecTraceEvent[] } {
  const events: SecTraceEvent[] = [];
  return { sink: { name: "test-obs", emit: (e) => void events.push(e) }, events };
}

describe("@ever-zero/compliance-sec — disclosure validation end-to-end (T037, FR-007)", () => {
  it("a complete disclosure declaration surfaces all-present findings on the observability sink", async () => {
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: inMemorySec17a4Sink(),
      frameworks: [toFrameworkContribution(buildSecContribution())],
    });
    const findings = validateSecDisclosures({
      present: ["relationship", "conflicts", "privacy-notice", "safeguards"],
    });
    const report = secPostureReport(resolution.posture, buildSecContribution(), findings, true);
    const { sink, events } = collectingSink();
    traceSecPosture(report, sink);
    const missing = events.filter((e) => e.kind === "disclosure" && e.status === "missing");
    expect(missing).toHaveLength(0);
  });

  it("a missing required disclosure is reported, never assumed complete (Acceptance #8)", async () => {
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: inMemorySec17a4Sink(),
      frameworks: [toFrameworkContribution(buildSecContribution())],
    });
    const findings = validateSecDisclosures({ present: ["relationship"] });
    const report = secPostureReport(resolution.posture, buildSecContribution(), findings, true);
    const { sink, events } = collectingSink();
    traceSecPosture(report, sink);
    const missing = events.filter((e) => e.kind === "disclosure" && e.status === "missing");
    expect(missing.length).toBeGreaterThan(0);
    // The posture event never certifies completeness.
    expect(events.find((e) => e.kind === "posture")?.certifiesCompliance).toBe(false);
  });
});
