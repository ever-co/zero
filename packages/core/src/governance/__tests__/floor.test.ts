/**
 * T011 — the absolute floor (039-risk-tiers; NFR-001, Acceptance edge; Constitution Principle 6).
 * @ever-zero/core · packages/core/src/governance/__tests__/floor.test.ts
 *
 * Asserts that NO tier — including `low` — yields a posture that disables the gate's existence or
 * makes it bypassable. The floor is enforced by CONSTRUCTION: `GateDisposition` has no "no-gate"
 * member, so no `GovernancePosture` value can represent "no gate". `low` only relaxes the gate's
 * DISPOSITION to allow-by-default; the gate still exists and still runs. Creds-free, deterministic.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE, RISK_TIER_ORDER, GATE_DISPOSITIONS } from "../index.js";

describe("T011 · the absolute floor — no tier disables the gate (NFR-001, Principle 6)", () => {
  it("every tier's gateDisposition is one of the three real dispositions (never absent / 'no-gate')", () => {
    const allowed = new Set<string>(GATE_DISPOSITIONS);
    expect(allowed.has("no-gate")).toBe(false);
    for (const tier of RISK_TIER_ORDER) {
      const posture = TIER_POSTURE[tier];
      expect(posture.gateDisposition).toBeDefined();
      expect(allowed.has(posture.gateDisposition)).toBe(true);
    }
  });

  it("GATE_DISPOSITIONS is exactly [allow-by-default, ask, deny-by-default] — the floor is unrepresentable", () => {
    expect([...GATE_DISPOSITIONS]).toEqual(["allow-by-default", "ask", "deny-by-default"]);
  });

  it("`low` RELAXES the disposition to allow-by-default but the gate still exists", () => {
    expect(TIER_POSTURE.low.gateDisposition).toBe("allow-by-default");
    // It is a real disposition the EXISTING gate runs in, not the absence of a gate.
    expect(GATE_DISPOSITIONS.includes(TIER_POSTURE.low.gateDisposition)).toBe(true);
  });

  it("no posture across the whole table is structurally a 'no gate' (every disposition is a real member)", () => {
    for (const tier of RISK_TIER_ORDER) {
      expect(GATE_DISPOSITIONS.includes(TIER_POSTURE[tier].gateDisposition)).toBe(true);
    }
  });
});
