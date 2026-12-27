/**
 * @ever-zero/compliance-sec — T025: apply/verify the 17a-4 profile against a candidate AuditSink (FR-006).
 *
 * Creds-free / offline-deterministic. T025 layers the apply/verify handshake over a candidate sink on
 * top of the U2 conformance verdict: `verify17a4Conformance(sink, profile)` reads the sink's advertised
 * capabilities (an absent sink => non-conforming on every axis), and `assert17a4Conformance(sink,
 * profile)` FAILS CLOSED — it throws on an absent / non-conforming / too-short-retention sink and is a
 * no-op on a conforming one (FR-006, NFR-002). Asserts both, including the absent-sink path.
 */

import { describe, expect, it } from "vitest";

import {
  defaultSec17a4Profile,
  inMemorySec17a4Sink,
} from "../src/recordkeeping/audit-profile.js";
import {
  verify17a4Conformance,
  assert17a4Conformance,
  recordableUnder17a4,
} from "../src/recordkeeping/audit-profile.js";
import type { AuditSink } from "@ever-zero/core/governance";

/** A bare AuditSink with NO 17a-4 capabilities advertised (non-conforming). */
const bareSink: AuditSink = { async write(): Promise<void> {} };

describe("@ever-zero/compliance-sec — 17a-4 apply/verify over a candidate sink (T025, FR-006)", () => {
  it("a conforming in-memory sink verifies as conforming", () => {
    const verdict = verify17a4Conformance(inMemorySec17a4Sink(), defaultSec17a4Profile());
    expect(verdict.conforms).toBe(true);
    expect(verdict.failing).toHaveLength(0);
  });

  it("a bare sink (no advertised 17a-4 capabilities) is non-conforming", () => {
    const verdict = verify17a4Conformance(bareSink, defaultSec17a4Profile());
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing.length).toBeGreaterThan(0);
  });

  it("an ABSENT sink (undefined) is non-conforming on every axis", () => {
    const verdict = verify17a4Conformance(undefined, defaultSec17a4Profile());
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing).toContain("sink-absent");
  });

  it("a too-short retention window is non-conforming (fails closed)", () => {
    const tooShort = inMemorySec17a4Sink({ years: 1 });
    const verdict = verify17a4Conformance(tooShort, defaultSec17a4Profile());
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing).toContain("retention-too-short");
  });

  it("assert17a4Conformance is a no-op on a conforming sink", () => {
    expect(() => assert17a4Conformance(inMemorySec17a4Sink(), defaultSec17a4Profile())).not.toThrow();
  });

  it("assert17a4Conformance THROWS (fails closed) on an absent sink", () => {
    expect(() => assert17a4Conformance(undefined, defaultSec17a4Profile())).toThrow(/17a-4/);
  });

  it("assert17a4Conformance THROWS (fails closed) on a non-conforming sink", () => {
    expect(() => assert17a4Conformance(bareSink, defaultSec17a4Profile())).toThrow(/17a-4/);
  });

  it("computes the per-record-class retention minimum (byRecordClass declaration)", () => {
    // A byRecordClass retention exercises minRetentionYears' second branch: the MIN window across all
    // classes must clear the profile floor. Here every class is >= 6y, so the sink conforms.
    const profile = defaultSec17a4Profile({ byRecordClass: { trades: { years: 7 }, comms: { years: 6 } } });
    const sink = inMemorySec17a4Sink({ byRecordClass: { trades: { years: 8 }, comms: { years: 6 } } });
    const verdict = verify17a4Conformance(sink, profile);
    expect(verdict.conforms).toBe(true);
  });

  it("a byRecordClass window with a too-short class fails the retention floor", () => {
    // The MIN across classes (2y) is below the 6y profile floor → retention-too-short (fails closed).
    const sink = inMemorySec17a4Sink({ byRecordClass: { trades: { years: 7 }, comms: { years: 2 } } });
    const verdict = verify17a4Conformance(sink, defaultSec17a4Profile());
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing).toContain("retention-too-short");
  });

  it("an EMPTY byRecordClass window yields a 0-year minimum (below the floor → too-short)", () => {
    // windows.length === 0 → minRetentionYears returns 0, which is below the 6y floor.
    const sink = inMemorySec17a4Sink({ byRecordClass: {} });
    const verdict = verify17a4Conformance(sink, defaultSec17a4Profile());
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing).toContain("retention-too-short");
  });
});

describe("@ever-zero/compliance-sec — recordableUnder17a4 honors the conformance handshake (FR-005/FR-006)", () => {
  const event = { kind: "policy.decision", tier: "high", at: "2026-01-01T00:00:00Z" } as never;

  it("writes the event + reports recordable on a CONFORMING 17a-4 sink", async () => {
    const sink = inMemorySec17a4Sink();
    const ok = await recordableUnder17a4(event, sink, defaultSec17a4Profile());
    expect(ok).toBe(true);
    expect(sink.records()).toHaveLength(1); // the event was actually written (append-only)
  });

  it("returns NOT recordable (never writes) on a NON-conforming 17a-4 sink (fail closed)", async () => {
    // A 17a-4 sink advertising a too-short retention is non-conforming → recordableUnder17a4 returns
    // false and the event is NOT written (the governance failure is never silently dropped).
    const sink = inMemorySec17a4Sink({ years: 1 });
    const ok = await recordableUnder17a4(event, sink, defaultSec17a4Profile());
    expect(ok).toBe(false);
    expect(sink.records()).toHaveLength(0);
  });

  it("writes through a PLAIN AuditSink that advertises no 17a-4 capabilities (handshake skipped)", async () => {
    // No `capabilities` function → the conformance handshake is skipped and the event is written.
    const written: unknown[] = [];
    const plain: AuditSink = { async write(e): Promise<void> { written.push(e); } };
    const ok = await recordableUnder17a4(event, plain, defaultSec17a4Profile());
    expect(ok).toBe(true);
    expect(written).toHaveLength(1);
  });
});
