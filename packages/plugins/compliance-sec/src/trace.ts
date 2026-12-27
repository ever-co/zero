/**
 * @ever-zero/compliance-sec · trace.ts — surface the SEC posture report + disclosure findings against the
 * host observability seam (047-compliance-sec; U5/T031). FR-007 (a missing disclosure is SURFACED, never
 * assumed complete), NFR-004 (a reviewable, attributable, bi-modal description — human + machine),
 * NFR-006 (no SEC type crosses the 039/core seam — the trace events stay package-typed).
 *
 * The trace emits a typed, reviewable boot-time event for the posture report PLUS one event per
 * disclosure finding onto a structural observability sink it is HANDED — the host's existing
 * `ObservabilityPoint` ({ name, emit }) shape. It has NO hard OpenTelemetry / @ever-zero/plugin runtime
 * dependency (the sink is a minimal structural interface), never reaches for a global, and is a NO-OP
 * when no sink is supplied. It certifies nothing: the posture event always carries
 * `certifiesCompliance: false` (FR-012). Runs ONCE at boot, never on the hot path (NFR-007).
 *
 * Named SEC rules: Regulation Best Interest (Reg BI), Regulation S-P (Reg S-P), Rule 17a-4. SEC
 * double-quote house style.
 */

import type { RiskTier } from "@ever-zero/core/governance";

import type { DisclosureFinding, SecPostureReport, SecRuleRef } from "./contract.js";

/** The kind discriminant on a SEC trace event (posture summary vs per-disclosure finding). */
export type SecTraceEventKind = "posture" | "disclosure";

/**
 * A typed SEC trace event surfaced on the host observability sink. The `posture` event summarizes the
 * regulatory posture in force (and ALWAYS carries `certifiesCompliance: false`, FR-012); a `disclosure`
 * event reports one required disclosure's present/missing status (FR-007). Bi-modal: the `name` reads for
 * humans, the structured fields for machines (NFR-004). No SEC TYPE from `@ever-zero/core` — package-local.
 */
export interface SecTraceEvent {
  /** Stable event name for the observability backend (bi-modal, NFR-004). */
  readonly name: string;
  readonly kind: SecTraceEventKind;
  /** The framework token (always "sec"). */
  readonly framework: "sec";
  /** posture: the supervisory floor in force (FR-004). */
  readonly minimumTier?: RiskTier;
  /** posture: the resolved active tier. */
  readonly effectiveTier?: RiskTier;
  /** posture: whether the configured sink satisfies the 17a-4 profile (FR-006). */
  readonly sinkConforms?: boolean;
  /** posture: ALWAYS false — the framework certifies nothing (FR-012). */
  readonly certifiesCompliance?: false;
  /** disclosure: which disclosure this finding concerns. */
  readonly disclosure?: string;
  /** disclosure: present | missing (a missing required one is surfaced, never assumed — FR-007). */
  readonly status?: DisclosureFinding["status"];
  /** disclosure: the rule that requires it (Reg BI / Reg S-P). */
  readonly rule?: SecRuleRef;
  /** disclosure: required | advisory. */
  readonly severity?: DisclosureFinding["severity"];
}

/**
 * The minimal structural observability sink the trace emits onto — mirrors the host
 * `ObservabilityPoint` contribution shape ({ name, emit }) WITHOUT a hard dependency on it (the host
 * passes whatever satisfies this surface). `emit` is fire-and-forget (the observe phase is parallel).
 */
export interface SecTraceSink {
  /** Sink name, for attribution/diagnostics. */
  readonly name?: string;
  /** Receives a SEC trace event; fire-and-forget side effect only. */
  emit(event: SecTraceEvent): void;
}

/**
 * Surface the SEC posture report + each disclosure finding onto the (optional) observability sink
 * (FR-007/NFR-004). Emits exactly one `posture` event and one `disclosure` event per finding. A NO-OP
 * when `sink` is undefined (the host may not wire observability). It certifies nothing — the posture
 * event always carries `certifiesCompliance: false` (FR-012). Runs once at boot (NFR-007).
 */
export function traceSecPosture(report: SecPostureReport, sink: SecTraceSink | undefined): void {
  if (sink === undefined) return;
  sink.emit({
    name: "compliance.sec.posture",
    kind: "posture",
    framework: report.framework,
    minimumTier: report.minimumTier,
    effectiveTier: report.effectiveTier,
    sinkConforms: report.sinkConforms,
    certifiesCompliance: false,
  });
  for (const finding of report.disclosures) {
    sink.emit({
      name: "compliance.sec.disclosure",
      kind: "disclosure",
      framework: report.framework,
      disclosure: finding.key,
      status: finding.status,
      rule: finding.rule,
      severity: finding.severity,
    });
  }
}
