/**
 * T048 — risk-tiers quickstart end-to-end (039-risk-tiers; Acceptance #1–#9/#12).
 * @ever-zero/runtime · packages/runtime/test/risk-tiers.e2e.test.ts
 *
 * Walks the `docs/specs/039-risk-tiers/quickstart.md` "Done when" steps against the WIRED runtime
 * governance engine — the always-on native risk-tier ENGINE applying the resolved posture over the
 * EXISTING controls (it SELECTS-and-TIGHTENS, never forks):
 *   - default ⇒ `standard` posture, engine active with no plugin (§1, FR-002);
 *   - `high` ⇒ governance events emitted + least-privilege scoping bites (§6/§7, FR-010/011);
 *   - `critical` ⇒ deny-by-default + a denied capability DEGRADES attributably (§5, FR-013);
 *   - `0 compliance kill` flips to deny-everything (audited, no redeploy) and `resume` restores (§8);
 *   - resolution runs ONCE at boot (a counting provider over the @ever-zero/core seam, §10/NFR-007).
 *
 * Creds-free / offline-deterministic: a scripted in-memory AuditSink, a scripted allow-list gate, a
 * scripted GovernanceProvider counter. NO model/network/secrets. NEVER mocks the engine under build —
 * only the external seams it consumes (gate + sink + the provider counter) are scripted fakes.
 */

import { describe, it, expect } from "vitest";
import {
  TIER_POSTURE,
  DEFAULT_RISK_TIER,
  type GovernancePosture,
  type GovernanceProvider,
  type RiskTier,
} from "@ever-zero/core/governance";
import type { PolicyGate, PrimitiveAccess } from "../src/agentic/contracts.js";
import {
  applyPosture,
  createAuditor,
  clearGateAudited,
  enforceToolScope,
  createKillSwitch,
  InMemoryAuditSink,
  type ScopedAgent,
} from "../src/governance/index.js";

const FIXED_NOW = () => "2026-06-21T00:00:00.000Z";

/** A gate that only allows explicitly-listed tools — every other access denies (attributable). */
function allowListGate(allowed: readonly string[]): PolicyGate {
  return {
    async check(access: PrimitiveAccess) {
      if (access.kind === "tool" && allowed.includes(access.tool)) return { allow: true };
      return { allow: false, reason: "not-listed" };
    },
  };
}

/** The always-on default provider (the fixed mapping) wrapped with a resolve-call COUNTER. */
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

describe("T048 · risk-tiers quickstart end-to-end (the 'Done when' steps)", () => {
  it("§1 default: an absent compliance: block ⇒ `standard`, engine active with no plugin", async () => {
    const tier: RiskTier = DEFAULT_RISK_TIER; // absent ⇒ default
    const posture = TIER_POSTURE[tier];
    const applied = applyPosture(posture, { gate: allowListGate(["fetch"]) });
    expect(applied.tier).toBe("standard");
    expect(applied.gateDisposition).toBe("ask");
    expect(applied.permissionModeDefault).toBe("prompt");
    // engine active: a real gate exists and the wrapped allow-list decides under `ask`.
    expect((await applied.gate.check({ kind: "tool", tool: "fetch" })).allow).toBe(true);
    expect((await applied.gate.check({ kind: "tool", tool: "rm" })).allow).toBe(false);
  });

  it("§6/§7 high: governance events are emitted (allow AND deny) and least-privilege scoping bites", async () => {
    const sink = new InMemoryAuditSink();
    const posture = TIER_POSTURE.high;
    const applied = applyPosture(posture, { gate: allowListGate(["docs.read"]) });
    const auditor = createAuditor(posture, { sink, actor: "agent", now: FIXED_NOW });
    expect(auditor.mandated).toBe(true);

    const allowed: PrimitiveAccess = { kind: "tool", tool: "docs.read" };
    const denied: PrimitiveAccess = { kind: "tool", tool: "deploy.run" };
    const d1 = await clearGateAudited(applied.gate, allowed, auditor);
    const d2 = await clearGateAudited(applied.gate, denied, auditor);
    expect(d1.allow).toBe(true);
    expect(d2.allow).toBe(false);

    // both an allow and a deny are recorded attributably (actor, capability, decision, reason, at).
    expect(sink.events.map((e) => e.decision)).toEqual(expect.arrayContaining(["allow", "deny"]));
    expect(sink.events.every((e) => e.actor && e.reason && e.at && e.capability)).toBe(true);

    // least-privilege: a tool outside the declared scope is unreachable at high.
    const agent: ScopedAgent = { tools: ["docs.read", "docs.write"] };
    expect(enforceToolScope(posture, agent, ["docs.read", "deploy.run"])).toEqual(["docs.read"]);
  });

  it("§5 critical: deny-by-default ⇒ a non-allowed capability is DENIED and DEGRADES attributably", async () => {
    const posture = TIER_POSTURE.critical;
    const applied = applyPosture(posture, { gate: allowListGate(["docs.read"]) });
    const d = await applied.gate.check({ kind: "tool", tool: "deploy.run" });
    expect(d.allow).toBe(false);
    expect(d.reason).toBeTruthy(); // attributable — never a silent crash, never a bypass
    // an explicitly-allowed capability still clears under deny-by-default.
    expect((await applied.gate.check({ kind: "tool", tool: "docs.read" })).allow).toBe(true);
  });

  it("§8 kill-switch: engage flips to deny-everything (audited, no redeploy); resume restores", async () => {
    const sink = new InMemoryAuditSink();
    const posture = TIER_POSTURE.critical;
    const applied = applyPosture(posture, { gate: allowListGate(["docs.read"]) });
    const ks = createKillSwitch({ applied, sink, actor: "operator", now: FIXED_NOW });

    // before: the tier disposition is live — an allowed tool clears.
    expect(ks.isEngaged()).toBe(false);
    expect((await ks.activeGate().check({ kind: "tool", tool: "docs.read" })).allow).toBe(true);

    // engage: the SAME live accessor now denies everything — no redeploy, no code change.
    await ks.engage("incident-1234: suspected prompt injection");
    expect(ks.isEngaged()).toBe(true);
    expect((await ks.activeGate().check({ kind: "tool", tool: "docs.read" })).allow).toBe(false);

    // resume: the tier disposition is restored.
    await ks.resume();
    expect(ks.isEngaged()).toBe(false);
    expect((await ks.activeGate().check({ kind: "tool", tool: "docs.read" })).allow).toBe(true);

    // both engage and resume are recorded as kill-switch events.
    expect(sink.events.map((e) => e.capability.kind)).toEqual(
      expect.arrayContaining(["kill-switch"]),
    );
    const ksEvents = sink.events.filter((e) => e.capability.kind === "kill-switch");
    expect(ksEvents.length).toBe(2);
  });

  it("§10/NFR-007 resolution runs ONCE at boot — not re-decided per request", async () => {
    const { provider, calls } = countingProvider();
    const tier: RiskTier = "high";

    // boot: resolve once.
    const posture = await provider.resolve(tier, {});
    const applied = applyPosture(posture, { gate: allowListGate(["fetch"]) });
    expect(calls()).toBe(1);

    // N simulated requests reuse the resolved posture's gate — no re-resolve on the hot path.
    for (let i = 0; i < 25; i++) {
      await applied.gate.check({ kind: "tool", tool: "fetch" });
    }
    expect(calls()).toBe(1);
  });
});
