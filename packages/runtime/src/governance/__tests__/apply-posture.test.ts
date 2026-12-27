/**
 * T013 (039-risk-tiers) — disposition-selection over the EXISTING gate (Acceptance #2/#3/#6,
 * FR-005/006/013, NFR-001/002). `applyPosture` SELECTS the EXISTING runtime gate's disposition over
 * `clearGate` (it never forks `gate.ts`): `allow-by-default` clears an unlisted access, `ask` defers
 * to the wrapped gate, `deny-by-default` denies an unlisted access — and a deny DEGRADES (a denied
 * decision, never a throw). There is no posture that removes the gate's existence (the absolute
 * floor, NFR-001).
 *
 * TDD: written to FAIL before `apply-posture.ts` exists.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { PolicyGate, PrimitiveAccess } from "../../agentic/contracts.js";
import { applyPosture } from "../apply-posture.js";

const ACCESS: PrimitiveAccess = { kind: "tool", tool: "fetch" };

/** A gate that only allows a single explicitly-listed tool — every other access is denied. */
function allowListGate(allowed: readonly string[]): PolicyGate {
  return {
    async check(access: PrimitiveAccess) {
      if (access.kind === "tool" && allowed.includes(access.tool)) return { allow: true };
      return { allow: false, reason: "not-listed" };
    },
  };
}

/** A misbehaving gate whose `check` THROWS — `clearGate` reports it as a `gate-error:` denial. */
function throwingGate(): PolicyGate {
  return {
    async check(): Promise<never> {
      throw new Error("policy backend exploded");
    },
  };
}

describe("applyPosture — disposition selection over the existing gate", () => {
  it("low ⇒ allow-by-default: an unlisted access clears even with no inner allow rule", async () => {
    const applied = applyPosture(TIER_POSTURE.low, { gate: allowListGate([]) });
    const decision = await applied.gate.check(ACCESS);
    expect(decision.allow).toBe(true);
  });

  it("standard ⇒ ask: the wrapped gate decides (a listed access clears, an unlisted denies)", async () => {
    const applied = applyPosture(TIER_POSTURE.standard, { gate: allowListGate(["fetch"]) });
    expect((await applied.gate.check(ACCESS)).allow).toBe(true);
    expect((await applied.gate.check({ kind: "tool", tool: "rm" })).allow).toBe(false);
  });

  it("critical ⇒ deny-by-default: an unlisted access is DENIED and DEGRADES, never throws", async () => {
    const applied = applyPosture(TIER_POSTURE.critical, { gate: allowListGate(["fetch"]) });
    const decision = await applied.gate.check({ kind: "tool", tool: "rm" });
    expect(decision.allow).toBe(false);
    expect(decision.reason).toBeTruthy();
  });

  it("deny-by-default still honors an explicit allow rule from the wrapped gate", async () => {
    const applied = applyPosture(TIER_POSTURE.critical, { gate: allowListGate(["fetch"]) });
    expect((await applied.gate.check(ACCESS)).allow).toBe(true);
  });

  it("surfaces the permission-mode default + scope/audit flags from the posture", () => {
    const applied = applyPosture(TIER_POSTURE.high, { gate: allowListGate([]) });
    expect(applied.permissionModeDefault).toBe(TIER_POSTURE.high.permissionModeDefault);
    expect(applied.toolScopeEnforced).toBe(true);
    expect(applied.auditMandated).toBe(true);
  });

  it("never yields an absent gate — even low produces a real gate (absolute floor, NFR-001)", () => {
    const applied = applyPosture(TIER_POSTURE.low, { gate: undefined });
    expect(applied.gate).toBeDefined();
    expect(typeof applied.gate.check).toBe("function");
  });

  // A THROWING wrapped gate is reported by `clearGate` as a `gate-error:` denial. That denial is
  // AUTHORITATIVE under EVERY disposition (fail-closed, NFR-002) — crucially `allow-by-default` (low)
  // must NOT mask a throwing gate as an allow. Without the gate-error short-circuit, the throw would
  // fall through the switch and `allow-by-default` would coerce it to `{allow:true}` — a silent gate
  // failure becoming an accidental allow, the exact regression this asserts against.
  it("allow-by-default (low) keeps a THROWING gate a DENY — never masks a gate-error as an allow", async () => {
    const applied = applyPosture(TIER_POSTURE.low, { gate: throwingGate() });
    expect(applied.gateDisposition).toBe("allow-by-default");
    const decision = await applied.gate.check(ACCESS);
    expect(decision.allow).toBe(false);
    expect(decision.reason).toMatch(/^gate-error/);
  });

  it("ask (standard) keeps a THROWING gate a DENY with its gate-error reason intact (fail-closed)", async () => {
    const applied = applyPosture(TIER_POSTURE.standard, { gate: throwingGate() });
    const decision = await applied.gate.check(ACCESS);
    expect(decision.allow).toBe(false);
    expect(decision.reason).toMatch(/^gate-error/);
  });

  it("deny-by-default (critical) keeps a THROWING gate a DENY (fail-closed, NFR-002)", async () => {
    const applied = applyPosture(TIER_POSTURE.critical, { gate: throwingGate() });
    const decision = await applied.gate.check(ACCESS);
    expect(decision.allow).toBe(false);
    expect(decision.reason).toMatch(/^gate-error/);
  });
});
