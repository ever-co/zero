/**
 * T017 (039-risk-tiers) — mandated-audit fail-closed (Acceptance #9, NFR-002). A `high`/`critical`
 * tier with NO audit sink fails closed (the auditor refuses to construct — a configuration error,
 * never a silent no-op), and an audit-write FAILURE on a mandated tier surfaces as a governance
 * failure, never a silent drop. At `low`/`standard` a missing sink is fine (audit not mandated).
 *
 * TDD: written to FAIL before `audit.ts` exists.
 */

import { describe, it, expect } from "vitest";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { AuditSink } from "@ever-zero/core/governance";
import type { PrimitiveAccess } from "../../agentic/contracts.js";
import { createAuditor, MandatedAuditError } from "../audit.js";

const TOOL: PrimitiveAccess = { kind: "tool", tool: "fetch" };

const throwingSink: AuditSink = {
  async write(): Promise<never> {
    throw new Error("sink-down");
  },
};

describe("audit — mandated fail-closed", () => {
  it("high with NO sink ⇒ refuses (MandatedAuditError), never a silent no-op", () => {
    expect(() => createAuditor(TIER_POSTURE.high, { now: () => "t" })).toThrow(MandatedAuditError);
  });

  it("critical with NO sink ⇒ refuses", () => {
    expect(() => createAuditor(TIER_POSTURE.critical, { now: () => "t" })).toThrow(MandatedAuditError);
  });

  it("low/standard with NO sink ⇒ fine (audit not mandated), record is a no-op", async () => {
    for (const tier of ["low", "standard"] as const) {
      const auditor = createAuditor(TIER_POSTURE[tier], { now: () => "t" });
      await expect(auditor.record(TOOL, { allow: true })).resolves.toBeUndefined();
    }
  });

  it("high with a sink that throws on write ⇒ the failure PROPAGATES (never silently dropped)", async () => {
    const auditor = createAuditor(TIER_POSTURE.high, { sink: throwingSink, now: () => "t" });
    await expect(auditor.record(TOOL, { allow: true })).rejects.toThrow();
  });
});
