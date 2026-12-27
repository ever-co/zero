/**
 * @ever-zero/compliance-sec — T011: the Rule 17a-4 audit PROFILE (FR-005).
 *
 * Creds-free / offline-deterministic. The 17a-4 profile is a FORM over the engine's existing
 * GovernanceEvent + AuditSink — write-once / tamper-evident / retention-tagged / reproducible. Asserts
 * the profile asserts all four axes by construction, carries a retention declaration, and that a
 * GovernanceEvent written through a conforming in-memory sink satisfies the profile (recordableUnder17a4).
 */

import { describe, expect, it } from "vitest";

import type { GovernanceEvent } from "@ever-zero/core/governance";

import {
  defaultSec17a4Profile,
  recordableUnder17a4,
  inMemorySec17a4Sink,
} from "../src/index.js";

const sampleEvent: GovernanceEvent = {
  actor: "agent:planner",
  capability: { kind: "tool", tool: "fs.write" },
  decision: "allow",
  reason: "allow-rule: workspace-write",
  at: "2026-06-21T00:00:00.000Z",
};

describe("@ever-zero/compliance-sec — Rule 17a-4 audit profile (T011, FR-005)", () => {
  it("asserts all four 17a-4 axes by construction (WORM form)", () => {
    const p = defaultSec17a4Profile();
    expect(p.writeOnce).toBe(true);
    expect(p.tamperEvident).toBe(true);
    expect(p.retentionTagged).toBe(true);
    expect(p.reproducible).toBe(true);
    expect(p.rule).toBe("rule-17a-4");
  });

  it("carries a retention declaration (retention-tagged)", () => {
    const p = defaultSec17a4Profile();
    expect(p.retention).toBeDefined();
    if ("years" in p.retention) expect(p.retention.years).toBeGreaterThanOrEqual(1);
  });

  it("an event written through a conforming sink is recordable under the profile", async () => {
    const sink = inMemorySec17a4Sink();
    const ok = await recordableUnder17a4(sampleEvent, sink, defaultSec17a4Profile());
    expect(ok).toBe(true);
    // The conforming in-memory sink actually retained the event (write-once append).
    expect(sink.records()).toHaveLength(1);
    expect(sink.records()[0]?.actor).toBe("agent:planner");
  });
});
