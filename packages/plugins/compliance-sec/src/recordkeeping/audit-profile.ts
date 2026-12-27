/**
 * @ever-zero/compliance-sec · recordkeeping/audit-profile.ts — Rule 17a-4 recordkeeping: the audit PROFILE
 * over the 039 AuditSink + the conformance handshake (047-compliance-sec; U2/T011/T012). FR-005 (the
 * 17a-4 profile), FR-006 / NFR-002 (a non-conforming/absent sink fails closed), NFR-006 (no SEC type
 * crosses the seam).
 *
 * Recordkeeping binds Rule 17a-4 (the Exchange Act WORM books-and-records rule) onto the native 039
 * engine as a PROFILE over the existing `GovernanceEvent` + swappable `AuditSink` — write-once /
 * tamper-evident / retention-tagged / reproducible. It ships NO new sink and NO new record type (a
 * profile, never a replacement — 039 FR-010/NFR-004). A sink that is absent, cannot guarantee any axis,
 * or whose retention window is shorter than the rule floor is NON-CONFORMING and FAILS CLOSED (the
 * package-internal guarantee layered on the engine, which only enforces the bare audit-sink-present
 * rule). The creds-free in-memory conforming sink lets every test run offline (NFR-008).
 *
 * SEC double-quote house style; pure except the in-memory sink's append (no network/secret/fs).
 *
 * [NEEDS CLARIFICATION] the concrete retention period(s) per record class — the proposed default floor
 * (encoded here) is 6 years (the commonly-cited Rule 17a-4 books-and-records floor). [NEEDS
 * CLARIFICATION] refuse-to-boot vs degrade — the proposed default is refuse-to-boot (sinkConformsTo17a4
 * reports the verdict; the framework wrapper throws on a non-conforming sink).
 */

import type { GovernanceEvent, AuditSink } from "@ever-zero/core/governance";

import type {
  RetentionDeclaration,
  Sec17a4AuditProfile,
  Sec17a4SinkCapabilities,
} from "../contract.js";

/** The proposed Rule 17a-4 retention floor, in years (the books-and-records floor). */
export const SEC_17A4_RETENTION_FLOOR_YEARS = 6;

/**
 * Build the default Rule 17a-4 audit profile (FR-005). All four axes are asserted by construction (the
 * profile IS the requirement). The retention defaults to the proposed floor; an operator MAY supply a
 * longer window (validated against the floor by {@link sinkConformsTo17a4}).
 */
export function defaultSec17a4Profile(
  retention: RetentionDeclaration = { years: SEC_17A4_RETENTION_FLOOR_YEARS },
): Sec17a4AuditProfile {
  return {
    writeOnce: true,
    tamperEvident: true,
    retentionTagged: true,
    reproducible: true,
    retention,
    rule: "rule-17a-4",
  };
}

/** The minimum window (years) a retention declaration guarantees across all its classes. */
function minRetentionYears(decl: RetentionDeclaration): number {
  if ("years" in decl) return decl.years;
  const windows = Object.values(decl.byRecordClass).map((c) => c.years);
  return windows.length === 0 ? 0 : Math.min(...windows);
}

/**
 * Check a sink's advertised capabilities against the 17a-4 profile (FR-006). Returns the conformance
 * verdict + the failing axes (for the honest report). It NEVER returns conforming for a sink missing
 * any axis or with a too-short retention (NFR-002) — an absent (undefined) sink is non-conforming on
 * every axis. A non-conforming or absent sink FAILS CLOSED at boot (the framework wrapper throws).
 */
export function sinkConformsTo17a4(
  caps: Sec17a4SinkCapabilities | undefined,
  profile: Sec17a4AuditProfile,
): { readonly conforms: boolean; readonly failing: readonly string[] } {
  const failing: string[] = [];
  if (caps === undefined) {
    return { conforms: false, failing: ["sink-absent"] };
  }
  if (!caps.writeOnce) failing.push("write-once");
  if (!caps.tamperEvident) failing.push("tamper-evident");
  if (!caps.reproducible) failing.push("reproducible");

  const requiredYears = minRetentionYears(profile.retention);
  const advertisedYears = minRetentionYears(caps.retentionWindow);
  if (advertisedYears < requiredYears) failing.push("retention-too-short");

  return { conforms: failing.length === 0, failing };
}

/**
 * Whether `event`, written through `sink`, is RECORDABLE under the 17a-4 profile (FR-005/FR-006). A
 * constraint over the EXISTING event (it does NOT mutate the event). On a conforming sink the event is
 * written (append-only) and reported recordable; a non-conforming sink (introspectable via the in-
 * memory fake) is a governance failure — the event is never silently dropped (inherits 039 NFR-002).
 */
export async function recordableUnder17a4(
  event: GovernanceEvent,
  sink: AuditSink,
  profile: Sec17a4AuditProfile,
): Promise<boolean> {
  // If the sink advertises 17a-4 capabilities, honor the conformance handshake first (fail closed).
  const advertised = (sink as Partial<Sec17a4Sink>).capabilities;
  if (typeof advertised === "function") {
    const verdict = sinkConformsTo17a4(advertised.call(sink), profile);
    if (!verdict.conforms) return false;
  }
  await sink.write(event);
  return true;
}

/**
 * VERIFY a candidate `AuditSink` against the 17a-4 profile (the apply/verify handshake; U4/T025; FR-006).
 * Reads the sink's ADVERTISED 17a-4 capabilities (a conforming sink advertises `capabilities()`); a sink
 * that advertises none is treated as non-conforming (undefined caps), and an ABSENT (undefined) sink is
 * non-conforming on every axis. It NEVER returns conforming for a sink missing any axis or with a too-
 * short retention (NFR-002). Pure (no IO) — it inspects, never writes.
 */
export function verify17a4Conformance(
  sink: AuditSink | undefined,
  profile: Sec17a4AuditProfile,
): { readonly conforms: boolean; readonly failing: readonly string[] } {
  if (sink === undefined) {
    return sinkConformsTo17a4(undefined, profile);
  }
  const advertised = (sink as Partial<Sec17a4Sink>).capabilities;
  const caps = typeof advertised === "function" ? advertised.call(sink) : undefined;
  return sinkConformsTo17a4(caps, profile);
}

/**
 * ASSERT 17a-4 conformance of a candidate `AuditSink` — FAIL CLOSED (U4/T025; FR-006/NFR-002). A no-op
 * on a conforming sink; THROWS on an absent / non-conforming / too-short-retention sink (the package-
 * internal guarantee layered on the engine, which only enforces the bare audit-sink-present rule). The
 * thrown error names the failing axes for the honest report. This is the refuse-to-boot proposal for the
 * [NEEDS CLARIFICATION] refuse-vs-degrade decision.
 */
export function assert17a4Conformance(
  sink: AuditSink | undefined,
  profile: Sec17a4AuditProfile,
): void {
  const verdict = verify17a4Conformance(sink, profile);
  if (!verdict.conforms) {
    throw new Error(
      `[compliance-sec] the configured AuditSink does not satisfy the Rule 17a-4 profile ` +
        `(failing: ${verdict.failing.join(", ")}) — fail closed (FR-006/NFR-002)`,
    );
  }
}

/**
 * The creds-free in-memory 17a-4-CONFORMING AuditSink — a scripted seam fake for offline tests
 * (NFR-008). It advertises all four 17a-4 axes + the profile's retention floor, retains events
 * write-once (append-only; a written record is never rewritten), and exposes them for assertions. It
 * is NOT a production transport (the real WORM/archive transport is a swappable plugin, out of scope).
 */
export interface Sec17a4Sink extends AuditSink {
  /** The 17a-4 capabilities this sink advertises (the conformance handshake reads these). */
  capabilities(): Sec17a4SinkCapabilities;
  /** A read-only view of the append-only retained records (write-once — never rewritten). */
  records(): readonly GovernanceEvent[];
}

/** Construct the in-memory 17a-4-conforming sink (a fresh, isolated store per call). */
export function inMemorySec17a4Sink(
  retentionWindow: RetentionDeclaration = { years: SEC_17A4_RETENTION_FLOOR_YEARS },
): Sec17a4Sink {
  const store: GovernanceEvent[] = [];
  return {
    async write(event: GovernanceEvent): Promise<void> {
      // Append-only: a written record is never updated in place (write-once, WORM).
      store.push(Object.freeze({ ...event }));
    },
    capabilities(): Sec17a4SinkCapabilities {
      return {
        writeOnce: true,
        tamperEvident: true,
        retentionWindow,
        reproducible: true,
      };
    },
    records(): readonly GovernanceEvent[] {
      return [...store];
    },
  };
}
