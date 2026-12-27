/**
 * T006 — type-level conformance for the vendored governance seam (039-risk-tiers; native, generic
 * phrasing — no product/regulator names). The spec copy at
 * docs/specs/039-risk-tiers/contracts/risk-tier.ts is authoritative.
 * @ever-zero/core · packages/core/src/governance/__tests__/risk-tier.contract.test-d.ts
 *
 * Asserts the VENDORED authoritative type names compile + carry their load-bearing invariants:
 *   - `RiskTier` is the TOTAL `"low"|"standard"|"high"|"critical"` union;
 *   - `GovernancePosture` is total (every axis present);
 *   - `GateDisposition` has NO "no-gate" member (the absolute floor is unrepresentable, NFR-001);
 *   - `GovernanceProvider.resolve` returns a `GovernancePosture` (sync or async);
 *   - `GovernedCapability` adds a `kill-switch` kind and drops the skill `level` (distinct from the
 *     027 runtime `PrimitiveAccess`).
 * `// @ts-expect-error` negatives are the compile-time proof the closed unions reject bad values.
 *
 * Pure / IO-free: types only (Constitution Principle 8). This file also carries runtime `expect`s so
 * vitest can execute it as a spec (FR-019, FR-001/009/016).
 */

import { describe, it, expect } from "vitest";
import {
  RISK_TIER_ORDER,
  DEFAULT_RISK_TIER,
  isRiskTier,
  compareRiskTier,
} from "../index.js";
import type {
  RiskTier,
  GateDisposition,
  PermissionModeDefault,
  GovernancePosture,
  GovernanceProvider,
  GovernanceContext,
  GovernedCapability,
  GovernanceEvent,
  AuditSink,
} from "../index.js";

describe("T006 · vendored governance contract types compile + carry their invariants", () => {
  it("RiskTier is the total ordered four-member union", () => {
    const all: RiskTier[] = ["low", "standard", "high", "critical"];
    expect(all).toEqual([...RISK_TIER_ORDER]);
    expect(DEFAULT_RISK_TIER).toBe("standard");
  });

  it("GateDisposition is the closed 3-member union (allow-by-default | ask | deny-by-default)", () => {
    const dispositions: GateDisposition[] = ["allow-by-default", "ask", "deny-by-default"];
    expect(dispositions.length).toBe(3);
  });

  it("PermissionModeDefault is the five-mode union owned by 006", () => {
    const modes: PermissionModeDefault[] = [
      "plan",
      "read-only",
      "accept-edits",
      "prompt",
      "bypass",
    ];
    expect(modes.length).toBe(5);
  });

  it("GovernancePosture is total — every axis is present", () => {
    const posture: GovernancePosture = {
      tier: "standard",
      permissionModeDefault: "prompt",
      gateDisposition: "ask",
      auditMandated: false,
      toolScopeEnforced: false,
      killSwitchEnabled: false,
    };
    expect(posture.tier).toBe("standard");
    expect(posture.gateDisposition).toBe("ask");
  });

  it("GovernanceProvider.resolve returns a GovernancePosture (sync or async)", async () => {
    const ctx: GovernanceContext = {};
    const provider: GovernanceProvider = {
      resolve(tier: RiskTier, _ctx: GovernanceContext): GovernancePosture {
        return {
          tier,
          permissionModeDefault: "prompt",
          gateDisposition: "ask",
          auditMandated: false,
          toolScopeEnforced: false,
          killSwitchEnabled: false,
        };
      },
    };
    const posture = await provider.resolve("high", ctx);
    expect(posture.tier).toBe("high");
  });

  it("GovernedCapability adds a kill-switch kind and drops the skill `level`", () => {
    const tool: GovernedCapability = { kind: "tool", tool: "fetch" };
    const skill: GovernedCapability = { kind: "skill", skill: "summarize" };
    const memory: GovernedCapability = { kind: "memory", op: "write", path: "notes.md" };
    const kill: GovernedCapability = { kind: "kill-switch", action: "engage" };
    expect(tool.kind).toBe("tool");
    expect(skill.kind).toBe("skill");
    expect(memory.kind).toBe("memory");
    expect(kill.kind).toBe("kill-switch");
  });

  it("GovernanceEvent + AuditSink type-check (the append-only audit record + its sink)", () => {
    const event: GovernanceEvent = {
      actor: "agent-1",
      capability: { kind: "tool", tool: "fetch" },
      decision: "allow",
      reason: "allow-rule matched",
      at: "2026-01-01T00:00:00.000Z",
    };
    const sink: AuditSink = {
      async write(_e: GovernanceEvent): Promise<void> {
        /* no-op scripted fake */
      },
    };
    expect(event.decision).toBe("allow");
    expect(typeof sink.write).toBe("function");
  });

  it("isRiskTier + compareRiskTier narrow + order correctly", () => {
    expect(isRiskTier("critical")).toBe(true);
    expect(isRiskTier("nope")).toBe(false);
    expect(compareRiskTier("low", "critical")).toBeLessThan(0);
    expect(compareRiskTier("critical", "low")).toBeGreaterThan(0);
    expect(compareRiskTier("standard", "standard")).toBe(0);
  });
});

describe("T006 · negative type fixtures (@ts-expect-error) — the unions are load-bearing", () => {
  it("GateDisposition has NO 'no-gate' member (the absolute floor is unrepresentable)", () => {
    // @ts-expect-error 'no-gate' is deliberately absent — no posture can disable the gate (NFR-001).
    const bad: GateDisposition = "no-gate";
    expect(bad).toBeDefined();
  });

  it("RiskTier is closed (no arbitrary strings)", () => {
    // @ts-expect-error 'extreme' is not one of the four tiers.
    const bad: RiskTier = "extreme";
    expect(bad).toBeDefined();
  });

  it("a GovernedCapability of kind 'skill' must NOT carry a `level` (distinct from PrimitiveAccess)", () => {
    // @ts-expect-error governed skill capability drops the 027 disclosure `level` field.
    const bad: GovernedCapability = { kind: "skill", skill: "x", level: 3 };
    expect(bad).toBeDefined();
  });
});
