/**
 * @ever-zero/compliance-sec — T031: trace.ts surfaces the SecPostureReport + disclosure findings against the
 * host ObservabilityPoint (structural {name, emit} sink) with NO hard OTel dependency.
 *
 * Creds-free / offline-deterministic. The trace module emits a typed, reviewable boot-time event per the
 * posture report + one event per disclosure finding onto a structural observability sink it is given —
 * it never reaches for a global, never depends on OTel, and is a no-op when no sink is supplied (FR-007,
 * NFR-004). A missing required disclosure is surfaced as an event, never assumed complete (Acceptance #8).
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE } from "@ever-zero/core/governance";

import { traceSecPosture, type SecTraceSink, type SecTraceEvent } from "../src/trace.js";
import { secPostureReport } from "../src/report.js";
import { buildSecContribution } from "../src/framework.js";
import { validateDisclosures } from "../src/disclosures/validate.js";

function collectingSink(): { sink: SecTraceSink; events: SecTraceEvent[] } {
  const events: SecTraceEvent[] = [];
  return { sink: { name: "test-obs", emit: (e) => void events.push(e) }, events };
}

describe("@ever-zero/compliance-sec — trace.ts (T031, FR-007/NFR-004)", () => {
  it("emits a posture-report event + one event per disclosure finding", () => {
    const { sink, events } = collectingSink();
    const findings = validateDisclosures({ present: ["relationship"] });
    const report = secPostureReport(TIER_POSTURE.high, buildSecContribution(), findings, true);
    traceSecPosture(report, sink);
    const reportEvents = events.filter((e) => e.kind === "posture");
    const disclosureEvents = events.filter((e) => e.kind === "disclosure");
    expect(reportEvents.length).toBe(1);
    expect(disclosureEvents.length).toBe(findings.length);
  });

  it("surfaces a MISSING required disclosure as an event (never assumed complete)", () => {
    const { sink, events } = collectingSink();
    const report = secPostureReport(
      TIER_POSTURE.high,
      buildSecContribution(),
      validateDisclosures({ present: [] }),
      true,
    );
    traceSecPosture(report, sink);
    const missing = events.filter((e) => e.kind === "disclosure" && e.status === "missing");
    expect(missing.length).toBeGreaterThan(0);
  });

  it("never certifies compliance: the posture event carries certifiesCompliance:false", () => {
    const { sink, events } = collectingSink();
    const report = secPostureReport(
      TIER_POSTURE.high,
      buildSecContribution(),
      validateDisclosures({ present: [] }),
      true,
    );
    traceSecPosture(report, sink);
    const postureEvent = events.find((e) => e.kind === "posture");
    expect(postureEvent?.certifiesCompliance).toBe(false);
  });

  it("is a no-op (does not throw) when no sink is supplied", () => {
    const report = secPostureReport(
      TIER_POSTURE.high,
      buildSecContribution(),
      validateDisclosures({ present: [] }),
      true,
    );
    expect(() => traceSecPosture(report, undefined)).not.toThrow();
  });
});
