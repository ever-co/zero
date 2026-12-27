/**
 * @ever-zero/plugin-opengap — the DETERMINISTIC MaterializationProviderRef target (FR-007, FR-011, P6).
 *
 * Registered via `provides:[{ref:MaterializationProviderRef, impl}]`
 * using the REAL @ever-zero/core token. `requiredArtifacts(target,ctx)` is derived from the recognized
 * facts; `materialize(facts,target)` produces a 1:1 declarative->artifact map (tools/<n>.yaml ->
 * tool-module; SKILL.md -> skill-copy) returning `brandUntrusted(...)` (no model call, byte-identical
 * for the same facts). It RELIES on the consumed 037 engine for eval-gate + policy-gate + cache (no
 * exemption). On the native path the engine is NEVER entered and NO artifact is produced.
 */

import { brandUntrusted } from "@ever-zero/core";
import type { Event } from "@ever-zero/plugin";
import type {
  ArtifactDescriptor,
  ArtifactManifest,
  FactBundle,
  MaterializationProvider,
  MaterializeKey,
  MaterializedArtifact,
  Provenance,
  TargetContext,
  TargetRef,
  Untrusted,
} from "@ever-zero/core";

/** The deterministic generator id stamped into provenance (a template id, never a model ref). */
const GENERATOR = "opengap:deterministic-tool-module@1";

/** A fixed, deterministic timestamp so the artifact is byte-stable for identical facts (P3). */
const FIXED_TIMESTAMP = "1970-01-01T00:00:00.000Z";

/**
 * Render a tool-module artifact body 1:1 from a tool fact's bytes. Pure + deterministic: the SAME
 * facts always produce the SAME bytes (no model call). The body is a typed module shell that wraps
 * the recognized declarative YAML — the 1:1 declarative->artifact map.
 */
function renderToolModule(key: string, factBytes: Uint8Array): Uint8Array {
  const yaml = new TextDecoder().decode(factBytes);
  const name = key.split("/").pop() ?? key;
  const body =
    `// GENERATED — deterministic 1:1 from the recognized OpenGap tool fact \`${key}\`.\n` +
    `// Born Untrusted: NOT runnable/cacheable/committable until the policy gate clears it.\n` +
    `export const toolSpecYaml = ${JSON.stringify(yaml)};\n` +
    `export const toolName = ${JSON.stringify(name)};\n`;
  return new TextEncoder().encode(body);
}

/** Build a deterministic provenance record (path `det`; status `Untrusted` — gate clears it later). */
function detProvenance(target: TargetRef, artifactPath: string, factKey: string): Provenance {
  return {
    target,
    artifact: artifactPath,
    dataVersion: "",
    seed: 0,
    path: "det", // deterministic templating — NEVER `ai`
    generator: GENERATOR,
    sourceFacts: [factKey],
    validators: [],
    status: "Untrusted", // BORN Untrusted; only the policy gate flips this to Trusted
    timestamp: FIXED_TIMESTAMP,
  };
}

/**
 * The DETERMINISTIC materialization target the plugin `provides` against the REAL
 * `MaterializationProviderRef`. It produces a guest's required artifacts by a 1:1 deterministic map
 * (`tools/<n>.yaml` -> `tool-module`) with NO model call, BYTE-IDENTICAL for the same facts, and born
 * `Untrusted`. It RELIES on the consumed 037 engine for the eval-gate + policy gate + cache (no
 * "trusted because deterministic" exemption). On the NATIVE path the host selects no guest and never
 * calls this target — the engine is never entered and NO artifact is produced (FR-014).
 *
 * Skills use the `copy` strategy (handled by the skills recognizer with ArtifactKind `skill-copy`);
 * this target NEVER upgrades a `copy` to `ai` (artifact.ts hard rule) and emits NO `ai` generator
 * hint.
 */
export function deterministicTarget(): MaterializationProvider {
  return {
    requiredArtifacts(target: TargetRef, _ctx: TargetContext): ArtifactManifest {
      // One tool-module per recognized tool fact; a HINT of `deterministic` (never `ai`).
      const descriptor: ArtifactDescriptor = {
        path: "tools/index.ts",
        kind: "tool-module",
        generatorHint: "deterministic",
        required: false,
        sourceFacts: [{ source: "tool", key: "tools" }],
      };
      return { target, artifacts: [descriptor] };
    },

    async materialize(
      facts: FactBundle,
      target: TargetRef,
    ): Promise<Untrusted<MaterializedArtifact[]>> {
      const out: MaterializedArtifact[] = [];
      // Deterministic order: sort fact keys so the output is stable across runs.
      for (const key of [...facts.entries.keys()].sort()) {
        const entry = facts.entries.get(key)!;
        const toolKey = entry.ref.key; // e.g. "tools/fetch"
        const artifactPath = `${toolKey}.ts`;
        out.push({
          path: artifactPath,
          bytes: renderToolModule(toolKey, entry.bytes),
          provenance: detProvenance(target, artifactPath, key),
        });
      }
      // Born Untrusted — cleared only by the policy gate (P6; no exemption).
      return brandUntrusted(out);
    },

    cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey {
      return { target, dataVersion, seed, artifactPath: `${target}:${dataVersion}:${seed}` };
    },
  };
}

/** The stable telemetry event name carrying the materialization outcome (attribution; NFR-007). */
export const OPENGAP_MATERIALIZATION_EVENT = "opengap:materialization";

/** The materialization outcome an operator wants to see: which guest target + how many artifacts. */
export interface MaterializationOutcome {
  /** The guest target name materialized for; `"native"` when no guest runtime was selected. */
  readonly target: string;
  /** Artifacts produced by the deterministic target — ZERO on the native path (FR-014). */
  readonly artifactCount: number;
}

/** A materialization telemetry event: the deterministic-target outcome, for the `observe` phase. */
export interface OpenGapMaterializationEvent extends Event {
  readonly name: typeof OPENGAP_MATERIALIZATION_EVENT;
  readonly target: string;
  readonly artifactCount: number;
}

/**
 * Build the materialization telemetry event from a {@link MaterializationOutcome} (T042, NFR-007).
 * Pure + deterministic — the SAME outcome always yields the SAME event. The host emits it on the
 * EXISTING `ObservabilityPoint` sink so an operator can see which conventions were materialized for
 * an opted-in guest, or that the NATIVE path produced ZERO artifacts (the engine was never entered,
 * FR-014). No I/O; no model call.
 */
export function openGapMaterializationEvent(outcome: MaterializationOutcome): OpenGapMaterializationEvent {
  return {
    name: OPENGAP_MATERIALIZATION_EVENT,
    target: outcome.target,
    artifactCount: outcome.artifactCount,
  };
}
