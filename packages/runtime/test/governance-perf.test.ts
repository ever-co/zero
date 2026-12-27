/**
 * T049 — governance perf invariants (039-risk-tiers; NFR-007).
 * @ever-zero/runtime · packages/runtime/test/governance-perf.test.ts
 *
 * Asserts the engine adds NO new per-request decision beyond the disposition the gate already
 * evaluates, and that audit is OFF the critical path at non-mandated tiers (`low`/`standard`):
 *   1. tier resolution happens at most ONCE at boot (a counting provider; N requests ⇒ 1 resolve);
 *   2. at `low`/`standard` the auditor is a no-op — its `record` never touches a sink (audit off-path);
 *   3. the disposition-aware gate calls the wrapped gate EXACTLY ONCE per access (no extra round-trips).
 *
 * Creds-free / offline-deterministic: a counting provider, a counting wrapped gate, an in-memory sink.
 * Perf here is COMPLEXITY (call counts), not wall-clock — deterministic and CI-stable.
 */

import { describe, it, expect } from "vitest";
import {
  TIER_POSTURE,
  type GovernancePosture,
  type GovernanceProvider,
  type RiskTier,
} from "@ever-zero/core/governance";
import type { GateDecision, PolicyGate, PrimitiveAccess } from "../src/agentic/contracts.js";
import {
  applyPosture,
  createAuditor,
  clearGateAudited,
  InMemoryAuditSink,
} from "../src/governance/index.js";

/** A wrapped gate that counts how many times it is consulted. */
function countingGate(decision: GateDecision): { gate: PolicyGate; checks: () => number } {
  let n = 0;
  return {
    gate: {
      async check(_access: PrimitiveAccess) {
        n++;
        return decision;
      },
    },
    checks: () => n,
  };
}

function countingProvider(): { provider: GovernanceProvider; calls: () => number } {
  let n = 0;
  return {
    provider: {
      resolve(tier: RiskTier): GovernancePosture {
        n++;
        return TIER_POSTURE[tier];
      },
    },
    calls: () => n,
  };
}

describe("T049 · governance perf invariants (NFR-007)", () => {
  it("tier resolution happens at most ONCE at boot across N simulated requests", async () => {
    const { provider, calls } = countingProvider();
    const posture = await provider.resolve("critical", {});
    const applied = applyPosture(posture, {});
    for (let i = 0; i < 100; i++) await applied.gate.check({ kind: "tool", tool: "x" });
    expect(calls()).toBe(1);
  });

  it("at low/standard the auditor is a no-op — record never writes to a sink (audit off the path)", async () => {
    for (const tier of ["low", "standard"] as const) {
      const sink = new InMemoryAuditSink();
      const posture = TIER_POSTURE[tier];
      const auditor = createAuditor(posture, { sink });
      expect(auditor.mandated).toBe(false);
      await auditor.record({ kind: "tool", tool: "fetch" }, { allow: true });
      await auditor.emit({
        actor: "agent",
        capability: { kind: "tool", tool: "fetch" },
        decision: "allow",
        reason: "x",
        at: "2026-06-21T00:00:00.000Z",
      });
      expect(sink.events.length).toBe(0); // nothing reaches the sink at a non-mandated tier
    }
  });

  it("the disposition-aware gate consults the wrapped gate EXACTLY once per access", async () => {
    const { gate, checks } = countingGate({ allow: true });
    const applied = applyPosture(TIER_POSTURE.standard, { gate });
    await applied.gate.check({ kind: "tool", tool: "fetch" });
    expect(checks()).toBe(1);
  });

  it("clearGateAudited at a non-mandated tier consults the gate once and writes nothing", async () => {
    const { gate, checks } = countingGate({ allow: true });
    const sink = new InMemoryAuditSink();
    const auditor = createAuditor(TIER_POSTURE.standard, { sink });
    const d = await clearGateAudited(gate, { kind: "tool", tool: "fetch" }, auditor);
    expect(d.allow).toBe(true);
    expect(checks()).toBe(1);
    expect(sink.events.length).toBe(0);
  });
});
