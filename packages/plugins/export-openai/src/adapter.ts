/**
 * @ever-zero/export-openai — assemble the ExportAdapter (a 037 MaterializationTarget).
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
import { openaiFidelity } from "./fidelity.js";
import { declareOpenaiManifest } from "./manifest.js";
import { openaiValidate } from "./validator.js";

/** The static spec sheet 0 adapters / 0 export --explain reads (honest, repo-independent). */
export const openaiInfo: ExportAdapterInfo = {
  target: "openai",
  label: "OpenAI Agents SDK",
  shape: "code",
  emits: ["framework-prompt", "agent-entry", "tool-module"],
  fidelity: openaiFidelity,
  deterministicOffline: false,
};

/** The OpenAI Agents SDK export adapter — a 037 MaterializationTarget with the export additions. */
export const openaiAdapter: ExportAdapter = createBaseAdapter({
  id: "openai",
  info: openaiInfo,
  declareManifest: declareOpenaiManifest,
  // `openaiValidate` is the TYPED-PENDING L2 validator placeholder (currently `undefined` until the
  // export-side L2 validator lands), so the spread always takes the `: {}` arm; the truthy
  // `{ validate }` arm is reachable only once a real validator is wired — additive, kept by design.
  /* v8 ignore next */
  ...(openaiValidate ? { validate: openaiValidate } : {}),
});


/* ─────────────── observability (T037, FR-009/FR-011/FR-012) */

/**
 * A NAMED `{ name, emit }` reporter (the `ObservabilityPoint` shape) forwarding export events to a
 * downstream sink, CONTAINED (a throwing sink never propagates — an observability side effect is
 * never a gate, FR-011). The host wires the real downstream sink; the plugin contributes this.
 */
export function openaiObserve(
  sink: (event: Event) => void,
): { readonly name: string; readonly emit: (event: Event) => void } {
  return exportReporter("@ever-zero/export-openai", sink);
}

/**
 * Emit the per-export + per-element + fidelity-summary observability for this target's HONEST declared
 * fidelity (no run needed — the static grade). ABSENT-SAFE and contained (FR-011).
 */
export function reportOpenaiFidelity(observe: ExportObserver | undefined): void {
  emitExportObservability(
    observe,
    buildFidelityReport({
      target: openaiInfo.target,
      label: openaiInfo.label,
      fidelity: openaiInfo.fidelity,
      artifacts: [],
    }),
  );
}
