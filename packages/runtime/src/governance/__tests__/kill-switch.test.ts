/**
 * T018 (039-risk-tiers) — kill-switch engage (Acceptance #7, FR-012). Engaging the kill-switch flips
 * the ACTIVE gate to deny-everything for the env (the existing `denyAllGate` shape) so NO new access
 * clears, WITHOUT a code change/redeploy; the engagement emits a `GovernanceEvent`. `resume` restores
 * the tier's disposition. The active gate is read through a live accessor so the flip takes effect
 * with no redeploy.
 *
 * TDD: written to FAIL before `kill-switch.ts` exists.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { AuditSink, GovernanceEvent } from "@ever-zero/core/governance";
import type { PolicyGate, PrimitiveAccess } from "../../agentic/contracts.js";
import { applyPosture } from "../apply-posture.js";
import { createKillSwitch } from "../kill-switch.js";

const ACCESS: PrimitiveAccess = { kind: "tool", tool: "fetch" };

function memorySink(): AuditSink & { events: GovernanceEvent[] } {
  const events: GovernanceEvent[] = [];
  return { events, async write(e) { events.push(e); } };
}

const baseGate: PolicyGate = { async check() { return { allow: true }; } };

describe("kill-switch — engage flips the active gate to deny-everything", () => {
  it("starts disengaged; the active gate honors the tier disposition", async () => {
    const applied = applyPosture(TIER_POSTURE.critical, { gate: baseGate });
    const ks = createKillSwitch({ applied, sink: memorySink(), now: () => "t" });
    expect(ks.isEngaged()).toBe(false);
    expect((await ks.activeGate().check(ACCESS)).allow).toBe(true);
  });

  it("engage ⇒ the active gate denies EVERYTHING (no new access clears), audited", async () => {
    const sink = memorySink();
    const applied = applyPosture(TIER_POSTURE.critical, { gate: baseGate });
    const ks = createKillSwitch({ applied, sink, now: () => "t", actor: "op" });
    await ks.engage("incident-42");
    expect(ks.isEngaged()).toBe(true);
    const decision = await ks.activeGate().check(ACCESS);
    expect(decision.allow).toBe(false);
    // engagement is itself a GovernanceEvent.
    const engageEvent = sink.events.find((e) => e.capability.kind === "kill-switch");
    expect(engageEvent).toBeDefined();
    expect(engageEvent!.reason).toContain("incident-42");
  });

  it("resume ⇒ restores the tier disposition (the base gate again clears a listed access)", async () => {
    const applied = applyPosture(TIER_POSTURE.critical, { gate: baseGate });
    const ks = createKillSwitch({ applied, sink: memorySink(), now: () => "t" });
    await ks.engage("x");
    await ks.resume();
    expect(ks.isEngaged()).toBe(false);
    expect((await ks.activeGate().check(ACCESS)).allow).toBe(true);
  });
});
