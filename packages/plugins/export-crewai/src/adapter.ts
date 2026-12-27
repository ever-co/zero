/**
 * @ever-zero/export-crewai — assemble the ExportAdapter (a 037 MaterializationTarget).
 *
 * Role: wire the static info spec sheet + the manifest declarer + the (absent) L2 validator into a
 * base adapter via createBaseAdapter. The returned adapter DECLARES its manifest and reports its
 * honest fidelity, but OWNS NO engine member — generate/eval-gate/cache/commit/provenance are 037s,
 * reached only through the runtime materialize driver (NFR-004). Output is born Untrusted.
 *
 * FR/CON: FR-002 (declares its manifest), FR-009 (honest fidelity), NFR-004 (owns no engine).
 */

import type { Event } from "@ever-zero/core";
import {
  buildFidelityReport,
  createBaseAdapter,
  emitExportObservability,
  exportReporter,
  type ExportAdapter,
  type ExportAdapterInfo,
  type ExportObserver,
} from "@ever-zero/export-core";
import { crewaiFidelity } from "./fidelity.js";
import { declareCrewaiManifest } from "./manifest.js";
import { crewaiValidate } from "./validator.js";

/** The static spec sheet 0 adapters / 0 export --explain reads (honest, repo-independent). */
export const crewaiInfo: ExportAdapterInfo = {
  target: "crewai",
  label: "CrewAI",
  shape: "code",
  emits: ["framework-prompt", "agent-entry", "tool-module"],
  fidelity: crewaiFidelity,
  deterministicOffline: false,
};

/** The CrewAI export adapter — a 037 MaterializationTarget with the export additions. */
export const crewaiAdapter: ExportAdapter = createBaseAdapter({
  id: "crewai",
  info: crewaiInfo,
  declareManifest: declareCrewaiManifest,
  // `crewaiValidate` is the TYPED-PENDING L2 validator placeholder (`undefined` until the export-side
  // L2 validator lands), so the spread always takes the `: {}` arm; the truthy `{ validate }` arm is
  // reachable only once a real validator is wired — additive, kept by design.
  /* v8 ignore next */
  ...(crewaiValidate ? { validate: crewaiValidate } : {}),
});


/* ─────────────── observability (T037, FR-009/FR-011/FR-012) */

/**
 * A NAMED `{ name, emit }` reporter (the `ObservabilityPoint` shape) forwarding export events to a
 * downstream sink, CONTAINED (a throwing sink never propagates — an observability side effect is
 * never a gate, FR-011). The host wires the real downstream sink; the plugin contributes this.
 */
export function crewaiObserve(
  sink: (event: Event) => void,
): { readonly name: string; readonly emit: (event: Event) => void } {
  return exportReporter("@ever-zero/export-crewai", sink);
}

/**
 * Emit the per-export + per-element + fidelity-summary observability for this target's HONEST declared
 * fidelity (no run needed — the static grade). ABSENT-SAFE and contained (FR-011).
 */
export function reportCrewaiFidelity(observe: ExportObserver | undefined): void {
  emitExportObservability(
    observe,
    buildFidelityReport({
      target: crewaiInfo.target,
      label: crewaiInfo.label,
      fidelity: crewaiInfo.fidelity,
      artifacts: [],
    }),
  );
}
