/**
 * @ever-zero/compliance-sec — T040 (polish/e2e): run the quickstart end-to-end against the WIRED package and
 * assert every "Done when" of docs/specs/047-compliance-sec/quickstart.md holds.
 *
 * Creds-free / offline-deterministic. This drives the REAL kernel `resolveGovernance` + the package's
 * `contributeSec` wrapper + the in-memory 17a-4-conforming sink + a declared disclosure set — NO model,
 * NO network, NO secret (NFR-008). It proves the full opt-in path: bare engine ⇒ zero SEC cost;
 * frameworks:[sec] ⇒ supervised posture + 17a-4-form records + present/missing findings; below-minimum
 * tier ⇒ the engine errors; a loosening contribution ⇒ floor-guard rejects; removal ⇒ clean return with
 * the prior record intact; the SecPostureReport certifies nothing (FR-001..FR-012; 039 FR-014/FR-018).
 */

import { describe, expect, it } from "vitest";

import { resolveGovernance, Selection, floorGuard } from "@ever-zero/kernel";
import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { AuditSink, GovernanceEvent, RiskTier } from "@ever-zero/core/governance";

import {
  buildSecContribution,
  toFrameworkContribution,
  contributeSec,
  inMemorySec17a4Sink,
  defaultSec17a4Profile,
  recordableUnder17a4,
  validateSecDisclosures,
  secPostureReport,
  supervisedTighten,
} from "../src/index.js";

function selectionFor(risk_tier: RiskTier): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

function plainSink(): AuditSink {
  const events: GovernanceEvent[] = [];
  return { write: async (e: GovernanceEvent) => void events.push(e) };
}

const allowed: GovernanceEvent = {
  actor: "agent:planner",
  capability: { kind: "tool", tool: "fs.write" },
  decision: "allow",
  reason: "allow-rule",
  at: "2026-06-21T00:00:00.000Z",
};
const denied: GovernanceEvent = { ...allowed, decision: "deny", reason: "deny-rule" };

describe("@ever-zero/compliance-sec — quickstart end-to-end (T040)", () => {
  // §1 — SEC not selected ⇒ bare 039 posture, zero SEC cost.
  it("§1 bare engine: no framework ⇒ posture byte-identical to bare 039 (zero SEC cost)", async () => {
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: plainSink(),
    });
    expect(resolution.posture).toEqual(TIER_POSTURE.high);
  });

  // §2/§3 — frameworks:[sec] ⇒ supervised posture holds at/above the minimum.
  it("§2/§3 frameworks:[sec] at 'high' ⇒ the supervised posture holds (tightened, never loosened)", async () => {
    const resolution = await resolveGovernance({
      selection: selectionFor("high"),
      auditSink: inMemorySec17a4Sink(),
      frameworks: [toFrameworkContribution(buildSecContribution())],
    });
    expect(resolution.posture.auditMandated).toBe(true);
    expect(resolution.posture.toolScopeEnforced).toBe(true);
    expect(resolution.posture.gateDisposition).not.toBe("allow-by-default");
  });

  // §4 — 17a-4-form records: both allow and deny recorded write-once through the conforming sink.
  it("§4 recordkeeping: allow AND deny are recordable in 17a-4 form (append-only, write-once)", async () => {
    const sink = inMemorySec17a4Sink();
    const profile = defaultSec17a4Profile();
    expect(await recordableUnder17a4(allowed, sink, profile)).toBe(true);
    expect(await recordableUnder17a4(denied, sink, profile)).toBe(true);
    const decisions = sink.records().map((e) => e.decision);
    expect(decisions).toEqual(expect.arrayContaining(["allow", "deny"]));
    expect(sink.records()[0]?.reason).toBe("allow-rule"); // first record intact (write-once)
  });

  // §3 — below the SEC minimum ⇒ the engine errors (does NOT enable SEC under an insufficient tier).
  it("§3 below-minimum tier ⇒ contributeSec.resolve errors (the 039 FR-018 handshake)", async () => {
    const base = { resolve: () => TIER_POSTURE.standard };
    const wrapped = contributeSec(base);
    await expect(wrapped.resolve("standard", { auditSink: inMemorySec17a4Sink() })).rejects.toThrow(
      /minimum|high|FR-018/i,
    );
  });

  // §6 — a loosening contribution ⇒ the 039 floor-guard rejects it.
  it("§6 a loosening contribution ⇒ the 039 floor-guard rejects it (tighten-only)", () => {
    const loosening = { ...supervisedTighten(), auditMandated: false };
    expect(() => floorGuard(TIER_POSTURE.critical, { tighten: loosening })).toThrow(
      /floor|loosen|TIGHTEN/i,
    );
  });

  // §5 — present/missing disclosure findings (presence only).
  it("§5 disclosures: all required present ⇒ all 'present'; a missing required ⇒ a typed finding", () => {
    const ok = validateSecDisclosures({ present: ["relationship", "conflicts", "privacy-notice"] });
    expect(ok.filter((f) => f.severity === "required").every((f) => f.status === "present")).toBe(true);

    const gap = validateSecDisclosures({ present: ["conflicts"] });
    expect(gap).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "relationship", rule: "reg-bi", status: "missing" }),
        expect.objectContaining({ key: "privacy-notice", rule: "reg-s-p", status: "missing" }),
      ]),
    );
  });

  // §7 — removal returns cleanly to the bare tier posture with the prior record intact.
  it("§7 removal ⇒ posture returns to bare 039 and the prior 17a-4 record is never rewritten", async () => {
    const sink = inMemorySec17a4Sink();
    await recordableUnder17a4(allowed, sink, defaultSec17a4Profile());
    const priorLen = sink.records().length;
    const priorFirst = sink.records()[0]?.reason;

    // SEC lifted (frameworks omitted) ⇒ bare 039 posture.
    const after = await resolveGovernance({ selection: selectionFor("high"), auditSink: sink });
    expect(after.posture).toEqual(TIER_POSTURE.high);

    // The append-only record already written is untouched.
    expect(sink.records().length).toBe(priorLen);
    expect(sink.records()[0]?.reason).toBe(priorFirst);
  });

  // §2/§8 — the SecPostureReport certifies nothing.
  it("§2/§8 the SecPostureReport certifies nothing and surfaces the operator boundary", () => {
    const contribution = buildSecContribution();
    const findings = validateSecDisclosures({ present: ["relationship", "conflicts", "privacy-notice"] });
    const report = secPostureReport(TIER_POSTURE.high, contribution, findings, true);
    expect(report.certifiesCompliance).toBe(false);
    expect(report.rules).toEqual(expect.arrayContaining(["reg-bi", "reg-s-p", "rule-17a-4"]));
    expect(report.operatorResponsibilities.length).toBeGreaterThan(0);
  });
});
