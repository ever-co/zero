/**
 * T016 (039-risk-tiers) — governance-event audit at high/critical (Acceptance #4, FR-010, NFR-007).
 * At `high`/`critical`, every gate decision (allow AND deny), tool call, skill-script execution, and
 * memory write emits an attributable `GovernanceEvent` `{ actor, capability, decision, reason, at }`
 * through the `AuditSink`. At `low`/`standard` NO event is emitted (audit off the path, NFR-007).
 *
 * Drives an in-memory scripted fake `AuditSink` (creds-free). Maps the runtime `PrimitiveAccess` ⇒
 * the contract `GovernedCapability` (drops skill `level`, adds kill-switch events).
 *
 * TDD: written to FAIL before `audit.ts` exists.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { AuditSink, GovernanceEvent } from "@ever-zero/core/governance";
import type { GateDecision, PrimitiveAccess } from "../../agentic/contracts.js";
import { createAuditor, primitiveToCapability } from "../audit.js";

function memorySink(): AuditSink & { events: GovernanceEvent[] } {
  const events: GovernanceEvent[] = [];
  return {
    events,
    async write(event) {
      events.push(event);
    },
  };
}

const fixedClock = () => "2026-06-21T00:00:00.000Z";
const ALLOW: GateDecision = { allow: true };
const DENY: GateDecision = { allow: false, reason: "not-listed" };
const TOOL: PrimitiveAccess = { kind: "tool", tool: "fetch" };

describe("audit — governance events at high/critical only", () => {
  it("primitiveToCapability drops the skill `level` and keeps kind/identifier", () => {
    expect(primitiveToCapability({ kind: "skill", skill: "q", level: 3 })).toEqual({
      kind: "skill",
      skill: "q",
    });
    expect(primitiveToCapability(TOOL)).toEqual({ kind: "tool", tool: "fetch" });
  });

  it("high: emits an attributable GovernanceEvent on BOTH allow and deny", async () => {
    const sink = memorySink();
    const auditor = createAuditor(TIER_POSTURE.high, { sink, now: fixedClock, actor: "agent-1" });
    await auditor.record(TOOL, ALLOW);
    await auditor.record(TOOL, DENY);
    expect(sink.events).toHaveLength(2);
    const [a, d] = sink.events;
    expect(a).toEqual({
      actor: "agent-1",
      capability: { kind: "tool", tool: "fetch" },
      decision: "allow",
      reason: a!.reason,
      at: "2026-06-21T00:00:00.000Z",
    });
    expect(d!.decision).toBe("deny");
    expect(d!.reason).toContain("not-listed");
  });

  it("critical: also emits", async () => {
    const sink = memorySink();
    const auditor = createAuditor(TIER_POSTURE.critical, { sink, now: fixedClock });
    await auditor.record(TOOL, ALLOW);
    expect(sink.events).toHaveLength(1);
  });

  it("low/standard: NO event is emitted (audit off the path, NFR-007)", async () => {
    const sink = memorySink();
    for (const tier of ["low", "standard"] as const) {
      const auditor = createAuditor(TIER_POSTURE[tier], { sink, now: fixedClock });
      await auditor.record(TOOL, ALLOW);
      await auditor.record(TOOL, DENY);
    }
    expect(sink.events).toHaveLength(0);
  });
});
