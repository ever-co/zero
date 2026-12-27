/**
 * @ever-zero/export-core — the required-artifacts manifest + `ArtifactDescriptor` builders.
 *
 * Role: the thin, shared builders every `@ever-zero/export-*` adapter uses to DECLARE its required
 * artifacts (037's step-1 `ArtifactManifest`). Each builder sets the right `generatorHint` so 037's
 * `decideStrategy` routes it: a `framework-prompt`/`instructions` (1:1 deterministic) → `'deterministic'`,
 * a `skill-copy` (verbatim Agent-Skills) → `'copy'` (037's `copySkill`, NEVER AI-touched), a code
 * `tool-module`/`agent-entry` (non-1:1, genuine code body) → `'ai'` (037's `AgentProvider` path). The
 * adapter sets a-priori STRATEGY here and DELEGATES the actual generation/cache/gate to 037 (it owns
 * no engine). `assertExportDescriptor` enforces the export purity rule (output OUTSIDE the data repo;
 * `sourceFacts` reference FACTS only, never code/`.ever/`).
 *
 * FR/CON: FR-002 (the target declares WHAT it needs), Principle 1 (output is a build artifact, never a
 *   fact — never written under `.ever/`), Principle 3 (deterministic where a 1:1 map exists).
 */

import type {
  ArtifactDescriptor,
  ArtifactKind,
  ArtifactManifest,
  FactRef,
  GeneratorHint,
  TargetRef,
} from "@ever-zero/core";

/** Options shared by the descriptor builders (required defaults to true; dataVersion stamped later). */
export interface DescriptorOptions {
  readonly required?: boolean;
}

/** The generic descriptor builder — the explicit (kind, hint) form the named builders specialize. */
export function artifactDescriptor(
  path: string,
  kind: ArtifactKind,
  generatorHint: GeneratorHint,
  sourceFacts: readonly FactRef[],
  opts: DescriptorOptions = {},
): ArtifactDescriptor {
  return {
    path,
    kind,
    generatorHint,
    required: opts.required ?? true,
    sourceFacts: Object.freeze([...sourceFacts]),
  };
}

/** A single framework-native prompt/config file (the dominant export artifact) — DETERMINISTIC (1:1). */
export function frameworkPrompt(
  path: string,
  sourceFacts: readonly FactRef[],
  opts: DescriptorOptions = {},
): ArtifactDescriptor {
  return artifactDescriptor(path, "framework-prompt", "deterministic", sourceFacts, opts);
}

/** The assembled identity/instructions artifact — DETERMINISTIC (1:1 from the instructions fact). */
export function instructionsArtifact(
  path: string,
  sourceFacts: readonly FactRef[],
  opts: DescriptorOptions = {},
): ArtifactDescriptor {
  return artifactDescriptor(path, "instructions", "deterministic", sourceFacts, opts);
}

/** A portable Agent-Skills SKILL.md copied VERBATIM — `copy` (037's copySkill; NEVER AI-touched). */
export function skillCopy(
  path: string,
  sourceFacts: readonly FactRef[],
  opts: DescriptorOptions = {},
): ArtifactDescriptor {
  return artifactDescriptor(path, "skill-copy", "copy", sourceFacts, opts);
}

/** A typed tool module with a genuine code body — AI path (037's AgentProvider.generate). */
export function toolModule(
  path: string,
  sourceFacts: readonly FactRef[],
  opts: DescriptorOptions = {},
): ArtifactDescriptor {
  return artifactDescriptor(path, "tool-module", "ai", sourceFacts, opts);
}

/** The runtime's agent entry module — AI path (a genuine code body). */
export function agentEntry(
  path: string,
  sourceFacts: readonly FactRef[],
  opts: DescriptorOptions = {},
): ArtifactDescriptor {
  return artifactDescriptor(path, "agent-entry", "ai", sourceFacts, opts);
}

/**
 * Assemble a target's required-artifacts manifest. Every descriptor is asserted export-pure
 * (output OUTSIDE the data repo; facts-only `sourceFacts`) BEFORE the manifest is returned.
 */
export function declareManifest(
  target: TargetRef,
  artifacts: readonly ArtifactDescriptor[],
  nested?: readonly ArtifactManifest[],
): ArtifactManifest {
  for (const d of artifacts) assertExportDescriptor(d);
  return {
    target,
    artifacts: Object.freeze([...artifacts]),
    ...(nested ? { nested: Object.freeze([...nested]) } : {}),
  };
}

/**
 * Enforce the export purity rule on a descriptor: its output path lands OUTSIDE the data repo (never
 * under `.ever/`) and its `sourceFacts` reference FACTS only — never a `.ts` and never a path under
 * `.ever/` (Principle 1). Throws on a violation (a bug, exactly as in 037).
 */
export function assertExportDescriptor(d: ArtifactDescriptor): void {
  const normalized = d.path.replace(/\\/g, "/");
  if (normalized.startsWith(".ever/") || normalized.includes("/.ever/") || normalized === ".ever") {
    throw new Error(
      `export manifest: artifact "${d.path}" is under .ever/ — a materialized export is a build artifact, never a fact (Principle 1).`,
    );
  }
  for (const ref of d.sourceFacts) {
    if (ref.key.replace(/\\/g, "/").includes(".ever/")) {
      throw new Error(
        `export manifest: artifact "${d.path}" sourceFact "${ref.source}:${ref.key}" points under .ever/ — facts only (Principle 1).`,
      );
    }
  }
}
