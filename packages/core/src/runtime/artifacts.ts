/**
 * Materialization hand-off types + the pure `runtimeArtifactStatus` helper (035).
 * @ever-zero/core · packages/core/src/runtime/artifacts.ts
 *
 * Role: a code-shaped runtime declares the artifacts it needs; this feature defines ONLY the
 *   hand-off shape + a typed status. The seam HANDS OFF production to the materialization layer
 *   (`MaterializationProviderRef`, sibling feature) — it never generates code here. Generated
 *   artifacts are BUILD artifacts, never facts (P1).
 *
 * FR/CON: FR-008 / CON-002 (declare-only hand-off; no generation), Constitution P1 (facts, never
 *   code — when materialization is off the seam reports `pending`, it MUST NOT fabricate artifacts
 *   or require code in the data repo).
 */

import type { RuntimeProvider } from "./runtime-provider.js";

/** Opaque reference to the target a code-shaped runtime materializes for. */
export type ArtifactTarget = { readonly name: string };

export interface RequiredArtifact {
  /** Where the runtime expects it, e.g. a generated typed tool module. */
  readonly path: string;
  readonly kind: "agent" | "tool" | "channel" | "export";
}

/**
 * A code-shaped runtime's declaration of the artifacts it needs. This feature defines ONLY the
 * hand-off shape; the materialization layer consumes it to produce/eval-gate/cache. Generated
 * artifacts are BUILD artifacts, never facts (P1, FR-008, CON-002).
 */
export interface RequiredArtifactsManifest {
  readonly target: ArtifactTarget;
  readonly artifacts: readonly RequiredArtifact[];
}

/**
 * The typed status the seam reports when asked about a code-shaped runtime's artifacts. When the
 * materialization layer is not enabled, the seam reports `pending` (which artifacts, which target)
 * — it MUST NOT fabricate artifacts or require code in the data repo (FR-008, edge case).
 */
export type RuntimeArtifactStatus =
  | { readonly state: "satisfied" }
  | {
      readonly state: "pending";
      readonly target: ArtifactTarget;
      readonly missing: readonly string[];
    }
  | { readonly state: "not-applicable" }; // a facts-shaped runtime needs no code

/**
 * Pure, creds-free helper that reports a runtime's materialization status WITHOUT generating
 * anything (FR-008/CON-002, P1):
 *   - a runtime with NO `requiredArtifacts` is facts-shaped → `not-applicable`;
 *   - a code-shaped runtime with materialization DISABLED → `pending` (the manifest's target +
 *     the missing artifact paths) — never fabricated, never forcing code into the data repo;
 *   - a code-shaped runtime with materialization ENABLED → `satisfied` (the hand-off cleared; the
 *     materialization layer owns the actual produce/eval-gate/cache).
 *
 * Deterministic: identical input ⇒ identical output. The seam decides only the typed status; it
 * does not produce, read, or require any artifact.
 *
 * @param runtime               the runtime to inspect (may or may not be code-shaped).
 * @param target                the target the artifacts would be produced for.
 * @param materializationEnabled whether the materialization layer is enabled (default `false`).
 */
export function runtimeArtifactStatus(
  runtime: Pick<RuntimeProvider, "requiredArtifacts">,
  target: ArtifactTarget,
  materializationEnabled = false,
): RuntimeArtifactStatus {
  // Facts-shaped runtime: no code is authored, so no artifacts apply (P1).
  if (typeof runtime.requiredArtifacts !== "function") {
    return { state: "not-applicable" };
  }

  const manifest = runtime.requiredArtifacts(target);

  // With materialization enabled the hand-off is cleared — the sibling layer owns production.
  if (materializationEnabled) {
    return { state: "satisfied" };
  }

  // Materialization off: report the gap as typed pending. NEVER fabricate artifacts (P1).
  return {
    state: "pending",
    target: manifest.target,
    missing: manifest.artifacts.map((a) => a.path),
  };
}
