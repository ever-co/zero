/**
 * T014 (039-risk-tiers) — fail-closed (NFR-002). A wrapped gate that THROWS is treated as DENY under
 * EVERY disposition (reusing the existing `clearGate` fail-closed contract): a misbehaving policy must
 * never become an accidental allow, and a `deny-by-default` posture never degrades into an allow.
 *
 * TDD: written to FAIL before `apply-posture.ts` exists.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { PolicyGate, PrimitiveAccess } from "../../agentic/contracts.js";
import { applyPosture } from "../apply-posture.js";

const ACCESS: PrimitiveAccess = { kind: "tool", tool: "fetch" };

const throwingGate: PolicyGate = {
  async check(): Promise<never> {
    throw new Error("boom");
  },
};

describe("applyPosture — fail-closed under every disposition", () => {
  for (const tier of ["low", "standard", "high", "critical"] as const) {
    it(`${tier}: a throwing gate is treated as DENY, never an allow`, async () => {
      const applied = applyPosture(TIER_POSTURE[tier], { gate: throwingGate });
      const decision = await applied.gate.check(ACCESS);
      expect(decision.allow).toBe(false);
      expect(decision.reason).toContain("gate-error");
    });
  }

  it("allow-by-default does NOT mask a throwing inner gate as an allow", async () => {
    const applied = applyPosture(TIER_POSTURE.low, { gate: throwingGate });
    expect((await applied.gate.check(ACCESS)).allow).toBe(false);
  });
});
