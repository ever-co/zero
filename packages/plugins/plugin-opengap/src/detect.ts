/**
 * @ever-zero/plugin-opengap — the OpenGap detection signal (FR-001, FR-002, FR-003; NFR-007).
 *
 * The detection policy: an OpenGap repo is signalled by a present `agent.yaml` AND a present
 * `SOUL.md` (read-only access probes; node:path for all path logic). A lone `agent.yaml` (or lone
 * `SOUL.md`) => `isOpenGap:false`, reported as an honest "incomplete OpenGap repo" in the
 * RecognitionReport (NOT a hard error, NOT half-recognition). Recognition is read-only — it NEVER
 * moves/renames/rewrites a file (LOAD-BEARING INVARIANT). Deterministic for a given tree.
 *
 * Observability (T042, NFR-007): {@link openGapDetectionEvent} packages a {@link DetectionSignal} as a
 * typed telemetry `Event` the host EMITS on the EXISTING `ObservabilityPoint` sink (the plugin mints
 * NO new token/point; CON-001), so an operator can answer "did Ever Zero recognize my OpenGap repo?". Pure
 * builder — deterministic, no I/O.
 *
 * TODO([NEEDS CLARIFICATION] T007/T050 — Partial detection signal). Whether a lone `SOUL.md` (or
 * lone `agent.yaml`) should be reported as a distinct "incomplete" sub-state vs a plain non-OpenGap
 * repo, a hard validation error, or a logged partial-recognition that still contributes the manifest.
 * Default today: both return `isOpenGap:false` with `incomplete:true` (honest, not an error).
 * → spec.md "Clarifications" (item 1); plan.md "Complexity & Risks". ROUTED TO GOVERNANCE.
 *
 * TODO([NEEDS CLARIFICATION] T050 — Supported standard version(s) + forward/back-compat). Which
 * standard version(s) v1 targets, and how a repo declaring a newer `spec_version` is handled
 * (recognized-with-honest-gaps vs. reported-unsupported); the standard's spec and paper diverge and
 * some fields are forward-looking ("announce later as the standard evolves"; FR-013). The
 * fingerprint here is version-agnostic today (presence of the pair). The version policy is also a
 * decision site in `agent-yaml.ts` (where `spec_version`/`version` are read).
 * → spec.md "Clarifications" (item: Supported standard version(s)); plan.md "Complexity & Risks"
 *   (spec↔paper divergence). ROUTED TO GOVERNANCE.
 */

import type { Event } from "@ever-zero/plugin";

import { isFile, under } from "./fs.js";

/** The standard's required fingerprint files (canonical casing; matched case-sensitively). */
export const FINGERPRINT_FILES: readonly ["agent.yaml", "SOUL.md"] = ["agent.yaml", "SOUL.md"];

/** A richer detection result: the fingerprint outcome + an honest "incomplete" flag. */
export interface DetectionSignal {
  readonly isOpenGap: boolean;
  /** A lone signal (one of the pair present, the other absent) — incomplete, not an error. */
  readonly incomplete: boolean;
  readonly hasManifest: boolean;
  readonly hasSoul: boolean;
}

/** The full read-only detection probe (the honest report basis). Deterministic; no writes. */
export async function detectOpenGap(root: string): Promise<DetectionSignal> {
  const hasManifest = await isFile(under(root, "agent.yaml"));
  const hasSoul = await isFile(under(root, "SOUL.md"));
  const isOpenGap = hasManifest && hasSoul;
  const incomplete = !isOpenGap && (hasManifest || hasSoul);
  return { isOpenGap, incomplete, hasManifest, hasSoul };
}

/** The fingerprint check (`agent.yaml` AND `SOUL.md`). Read-only; deterministic. */
export async function isOpenGapRepo(root: string): Promise<boolean> {
  return (await detectOpenGap(root)).isOpenGap;
}

/** The stable telemetry event name carrying the detection signal (attribution; NFR-007). */
export const OPENGAP_DETECTION_EVENT = "opengap:detection";

/** A detection telemetry event: the read-only fingerprint outcome, packaged for the `observe` phase. */
export interface OpenGapDetectionEvent extends Event {
  readonly name: typeof OPENGAP_DETECTION_EVENT;
  /** The honest detection signal (recognized / incomplete / which fingerprint files were present). */
  readonly signal: DetectionSignal;
}

/**
 * Build the detection telemetry event from a {@link DetectionSignal} (T042, NFR-007). Pure +
 * deterministic — the SAME signal always yields the SAME event. The host emits it on the EXISTING
 * `ObservabilityPoint` sink so an operator can see whether Ever Zero recognized the OpenGap repo (and
 * whether it was an honest "incomplete" lone-signal repo). No I/O.
 */
export function openGapDetectionEvent(signal: DetectionSignal): OpenGapDetectionEvent {
  return { name: OPENGAP_DETECTION_EVENT, signal };
}
