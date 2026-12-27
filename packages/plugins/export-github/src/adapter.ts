/**
 * @ever-zero/export-github — assemble the ExportAdapter (a 037 MaterializationTarget).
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
import { githubFidelity } from "./fidelity.js";
import { declareGithubManifest } from "./manifest.js";
import { githubValidate } from "./validator.js";

/** The static spec sheet 0 adapters / 0 export --explain reads (honest, repo-independent). */
export const githubInfo: ExportAdapterInfo = {
  target: "github",
  label: "GitHub Models",
  shape: "prose",
  emits: ["framework-prompt", "instructions"],
  fidelity: githubFidelity,
  deterministicOffline: true,
};

/** The GitHub Models export adapter — a 037 MaterializationTarget with the export additions. */
export const githubAdapter: ExportAdapter = createBaseAdapter({
  id: "github",
  info: githubInfo,
  declareManifest: declareGithubManifest,
  // `githubValidate` is the TYPED-PENDING L2 validator placeholder (`undefined` until the export-side
  // L2 validator lands), so the spread always takes the `: {}` arm; the truthy `{ validate }` arm is
  // reachable only once a real validator is wired — additive, kept by design.
  /* v8 ignore next */
  ...(githubValidate ? { validate: githubValidate } : {}),
});


/* ─────────────── observability (T037, FR-009/FR-011/FR-012) */

/**
 * A NAMED `{ name, emit }` reporter (the `ObservabilityPoint` shape) forwarding export events to a
 * downstream sink, CONTAINED (a throwing sink never propagates — an observability side effect is
 * never a gate, FR-011). The host wires the real downstream sink; the plugin contributes this.
 */
export function githubObserve(
  sink: (event: Event) => void,
): { readonly name: string; readonly emit: (event: Event) => void } {
  return exportReporter("@ever-zero/export-github", sink);
}

/**
 * Emit the per-export + per-element + fidelity-summary observability for this target's HONEST declared
 * fidelity (no run needed — the static grade). ABSENT-SAFE and contained (FR-011).
 */
export function reportGithubFidelity(observe: ExportObserver | undefined): void {
  emitExportObservability(
    observe,
    buildFidelityReport({
      target: githubInfo.target,
      label: githubInfo.label,
      fidelity: githubInfo.fidelity,
      artifacts: [],
    }),
  );
}
