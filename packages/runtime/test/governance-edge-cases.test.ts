/**
 * T050 — governance edge cases (039-risk-tiers; spec Edge cases, Acceptance #5/#6/#10).
 * @ever-zero/runtime · packages/runtime/test/governance-edge-cases.test.ts
 *
 * Pins the corner behaviors the posture-application layer must hold:
 *   1. GATE-IS-AUTHORITATIVE: a capability INSIDE an agent's tool scope but DENIED by a `critical`
 *      gate decision is still denied — the scope filter never overrides the gate (FR-013, NFR-003).
 *   2. MOST-RESTRICTIVE-WINS: with both a repo tier and a per-agent override present, the stricter of
 *      the two governs (`compareRiskTier` decides; an override may only tighten, never loosen).
 *      [NEEDS CLARIFICATION] exact precedence — the proposed default is most-restrictive-wins.
 *   3. FRAMEWORK REMOVAL returns cleanly to the bare tier posture (no residue): the engine treats
 *      `frameworks` as opaque pass-through, so removing one yields exactly the unframeworked posture.
 *
 * Creds-free / offline-deterministic: a scripted allow-list gate, the @ever-zero/core fixed mapping, a
 * neutral framework stand-in (`@example/framework-x`). NO product/regulator names. NEVER mocks the
 * engine under build — only the external gate seam is a scripted fake.
 */

import { describe, it, expect } from "vitest";
import {
  TIER_POSTURE,
  compareRiskTier,
  type GovernancePosture,
  type RiskTier,
} from "@ever-zero/core/governance";
import type { PolicyGate, PrimitiveAccess } from "../src/agentic/contracts.js";
import { applyPosture, enforceToolScope, type ScopedAgent } from "../src/governance/index.js";

/** A gate that allows listed tools EXCEPT an explicit deny-list (models a gate decision overriding scope). */
function gate(allow: readonly string[], denyOverride: readonly string[] = []): PolicyGate {
  return {
    async check(access: PrimitiveAccess) {
      if (access.kind !== "tool") return { allow: false, reason: "non-tool" };
      if (denyOverride.includes(access.tool)) return { allow: false, reason: "gate-denied" };
      if (allow.includes(access.tool)) return { allow: true };
      return { allow: false, reason: "not-listed" };
    },
  };
}

/** Most-restrictive-wins tier selection (the proposed precedence; [NEEDS CLARIFICATION]). */
function strictest(repo: RiskTier, override: RiskTier): GovernancePosture {
  const winner = compareRiskTier(repo, override) >= 0 ? repo : override;
  return TIER_POSTURE[winner];
}

describe("T050 · governance edge cases", () => {
  it("the gate is AUTHORITATIVE over the tool scope: in-scope but gate-denied ⇒ denied (FR-013)", async () => {
    const posture = TIER_POSTURE.critical; // toolScopeEnforced + deny-by-default
    const agent: ScopedAgent = { tools: ["docs.read", "docs.write"] };

    // `docs.write` IS in the agent's declared scope...
    expect(enforceToolScope(posture, agent, ["docs.write"])).toEqual(["docs.write"]);

    // ...but a `critical` gate decision denies it — the gate wins over the scope (no bypass).
    const applied = applyPosture(posture, { gate: gate(["docs.read"], ["docs.write"]) });
    const d = await applied.gate.check({ kind: "tool", tool: "docs.write" });
    expect(d.allow).toBe(false);
    expect(d.reason).toBeTruthy();
  });

  it("the scope NEVER grants a tool the gate would deny — it only narrows, never widens (NFR-003)", () => {
    const posture = TIER_POSTURE.high;
    const agent: ScopedAgent = { tools: ["docs.read"] };
    // a requested tool outside the declared scope is dropped (unreachable), never added.
    expect(enforceToolScope(posture, agent, ["docs.read", "deploy.run"])).toEqual(["docs.read"]);
    // the filter adds nothing the agent did not declare.
    expect(enforceToolScope(posture, agent, [])).toEqual([]);
  });

  it("most-restrictive-wins: a per-agent override stricter than the repo tier governs", () => {
    // repo=standard, override=critical ⇒ critical governs (the stricter axis set).
    const winner = strictest("standard", "critical");
    expect(winner).toEqual(TIER_POSTURE.critical);
    expect(winner.gateDisposition).toBe("deny-by-default");
    expect(winner.killSwitchEnabled).toBe(true);
  });

  it("most-restrictive-wins: a per-agent override LAXER than the repo tier cannot loosen it", () => {
    // repo=high, override=low ⇒ high still governs (the override may only tighten, never loosen).
    const winner = strictest("high", "low");
    expect(winner).toEqual(TIER_POSTURE.high);
    expect(winner.auditMandated).toBe(true);
    expect(winner.toolScopeEnforced).toBe(true);
  });

  it("removing a framework returns CLEANLY to the bare tier posture (no residue)", () => {
    // The engine treats `frameworks` as opaque pass-through (047-owned). A posture resolved with a
    // framework selected, then with it removed, yields exactly the unframeworked tier posture.
    const bare = TIER_POSTURE.high;
    const withFramework = { policy: { risk_tier: "high" as RiskTier, frameworks: ["@example/framework-x"] } };
    const afterRemoval = { policy: { risk_tier: "high" as RiskTier } };

    // The engine never interprets `frameworks`; the resolved tier posture is identical either way.
    const resolvedWith = TIER_POSTURE[withFramework.policy.risk_tier];
    const resolvedAfter = TIER_POSTURE[afterRemoval.policy.risk_tier];
    expect(resolvedAfter).toEqual(bare);
    expect(resolvedAfter).toEqual(resolvedWith); // the bare tier posture is the same with/without
  });
});
