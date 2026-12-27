/**
 * @ever-zero/plugin-opengap — the honest support record + its observability sink (FR-009, FR-013).
 *
 * A static, reviewable record of WHAT the plugin recognizes vs. reports `partial` vs. treats as
 * `unsupported` — the source of truth the RecognitionReport and a plugin status verb read. The plugin
 * never fakes a capability; every honored/partial/unsupported item is declared here, never invented at
 * runtime. The record is made OBSERVABLE on the EXISTING `ObservabilityPoint` (no new token/point is
 * minted; CON-001): `openGapRecognitionEvent()` packages the record as a telemetry `Event`, and
 * `observabilitySink()` is the named `ObservabilityContribution` the plugin's `register(reg)` adds so
 * the host can EMIT it (fire-and-forget; the `observe` phase is parallel).
 */

import type { Event, ObservabilityContribution } from "@ever-zero/plugin";

import type { PartialItem } from "./contract.js";

/** The honest support record shape (honored / partial / unsupported). */
export interface SupportRecord {
  readonly honored: readonly string[];
  readonly partial: readonly PartialItem[];
  readonly unsupported: readonly string[];
}

/** Concepts/fields out of scope today (reported, never recognized as an Ever Zero concept). */
export const UNSUPPORTED_SUBJECTS: readonly string[] = ["channels", "schedules"];

/** Hook events with no native Ever Zero equivalent today (reported `partial`, never dropped). */
export const PARTIAL_HOOK_EVENTS: readonly string[] = ["agent_spawn"];

/**
 * The honest, STATIC support record — the single source of truth the RecognitionReport + a plugin
 * status verb read. The plugin never fakes a capability: every honored item is one it actually
 * recognizes; every `partial` carries a reason + remedy; every `unsupported` subject is reported, not
 * silently dropped. SEC is the only honored built-in compliance framework.
 *
 * TODO([NEEDS CLARIFICATION] T018/T050 — `agent.yaml` field support matrix). The exhaustive
 * field-by-field matrix — which `agent.yaml` fields map to an Ever Zero concept, which are honored-but-
 * advisory, and which are reported not-yet-supported — must be enumerated against the standard's
 * published `agent.yaml` schema (FR-004, FR-013). The static record below is the honest v1 baseline;
 * it never fakes a capability, but the per-field disposition table is not yet exhaustive.
 * → spec.md "Clarifications" (item: `agent.yaml` field support matrix); plan.md "Complexity & Risks".
 *   ROUTED TO GOVERNANCE.
 */
export function supportRecord(): SupportRecord {
  return {
    honored: [
      "instructions",
      "skills",
      "memory",
      "knowledge",
      "tools",
      "agents",
      "hooks",
      "workflows",
      "compliance:risk_tier",
      "compliance:framework:sec",
    ],
    partial: [
      {
        subject: "hooks:agent_spawn",
        reason: "no native Ever Zero hook event for agent_spawn yet",
        remedy: "track against the native hook-bus roadmap",
      },
      {
        subject: "compliance:framework:finra",
        reason: "framework not a built-in (SEC only)",
        remedy: "add as a 047 framework package",
      },
      {
        subject: "agent.yaml:extends",
        reason: "cross-repo extends/dependencies composition not yet supported",
        remedy: "vendor the upstream agent into the repo, or track the composition roadmap",
      },
    ],
    unsupported: [...UNSUPPORTED_SUBJECTS],
  };
}

/** The observability sink name the plugin contributes to `ObservabilityPoint` (stable attribution). */
export const OPENGAP_OBSERVABILITY_SINK = "@ever-zero/plugin-opengap";

/** The stable telemetry event name carrying the honest recognition support record. */
export const OPENGAP_RECOGNITION_EVENT = "opengap:recognition";

/** A recognition telemetry event: the honest support record, packaged for the `observe` phase. */
export interface OpenGapRecognitionEvent extends Event {
  readonly name: typeof OPENGAP_RECOGNITION_EVENT;
  /** The honest support record (honored / partial / unsupported) — never faked, never silently dropped. */
  readonly support: SupportRecord;
}

/**
 * Build the recognition telemetry event from the honest support record. Pure + deterministic — the
 * SAME record always yields the SAME event. The host emits this on the `observe` phase so consumers
 * can see exactly what was honored vs. reported `partial` vs. `unsupported` (FR-013).
 */
export function openGapRecognitionEvent(): OpenGapRecognitionEvent {
  return { name: OPENGAP_RECOGNITION_EVENT, support: supportRecord() };
}

/**
 * The named `ObservabilityContribution` the plugin's `register(reg)` adds to the EXISTING
 * `ObservabilityPoint` (NO new token/point minted; CON-001). `emit` is a fire-and-forget side effect:
 * the `observe` phase is parallel, so it returns `void` and never throws (a faulty sink must never
 * break recognition). The default sink is a no-op so the plugin adds no I/O of its own; the host wires
 * a real exporter. Authored against the same record `supportRecord()` exposes — honest, never faked.
 */
export function observabilitySink(): ObservabilityContribution {
  return {
    name: OPENGAP_OBSERVABILITY_SINK,
    emit: (_event: Event): void => {
      // Fire-and-forget, no-op default: the plugin contributes the honest event but performs no I/O
      // itself (least-privilege; needs.network: []). A host exporter consumes the event downstream.
    },
  };
}
