/**
 * 037 materialization seam — the cache key, gather errors, and the `ever.yml` config shapes.
 * @ever-zero/core · packages/core/src/materialize/manifest.ts
 *
 * Role: the vendor-free shapes around the manifest/cache boundary — `MaterializeKey` (the cache key
 * `(target, dataVersion, seed, artifactPath)`), `MissingFactError` (a manifest/gather mismatch),
 * the `computeDataVersion` SIGNATURE (the per-artifact content hash; the engine in @ever-zero/runtime
 * implements it), `ValidationReport` (the step-4 L2 hook result), and the `ever.yml`
 * `runtime:`/`materialize:` config block. Vendored from
 * `docs/specs/037-generation-layer/contracts/generation-layer.ts` (data-model §7/§8/§11).
 *
 * The 037 `ArtifactManifest` (richer, production) is DISTINCT from the 035
 * `RequiredArtifactsManifest` (the declare-only hand-off in `../runtime/artifacts.ts`) — both
 * coexist; a guest later bridges the two (additive — nothing removed).
 *
 * FR/CON: FR-013/FR-014 (cache key + per-artifact dataVersion), FR-027 (the declarative config
 *   block; all keys optional; secrets BY NAME — Principle 9). Interface-only — no vendor.
 */

import type { ArtifactDescriptor, FactBundle, TargetRef } from "./artifact.js";

// ---------------------------------------------------------------------------
// Cache key (step 5) — keyed PER artifact; reuses CacheProviderRef. (data-model §8)
// ---------------------------------------------------------------------------

export interface MaterializeKey {
  readonly target: TargetRef; // disambiguates same-facts -> different targets
  readonly dataVersion: string; // per-artifact content hash
  readonly seed: number; // generation seed (reproducibility + cache dim)
  readonly artifactPath: string; // one cache entry PER artifact
  readonly kitVersion?: string; // constrained-decoding kit version (AI path)
}

// ---------------------------------------------------------------------------
// Gather (step 2) — the per-artifact content hash + the mismatch error. (data-model §7)
// ---------------------------------------------------------------------------

/** Thrown when a `sourceFacts` ref has no `FactBundle` entry (manifest/gather mismatch). */
export class MissingFactError extends Error {
  readonly refKey: string;
  readonly artifactPath: string;
  constructor(refKey: string, artifactPath: string) {
    super(
      `materialize: artifact "${artifactPath}" depends on fact "${refKey}", which was not gathered ` +
        `(manifest/gather mismatch). The engine never generates from a hole.`,
    );
    this.name = "MissingFactError";
    this.refKey = refKey;
    this.artifactPath = artifactPath;
  }
}

/**
 * The per-artifact content hash: sha256 over `kind` + `generatorHint` + ONLY this artifact's
 * `sourceFacts` (sorted, order-independent). NOT a whole-repo hash, NOT a git SHA. This is what
 * gives the cache its locality — edit one fact → regenerate one artifact (data-model §7).
 *
 * SIGNATURE only — the @ever-zero/runtime engine implements it over the canonicalize+sha256 utilities
 * (the engine, not core, owns the hashing impl; CON-001). Throws {@link MissingFactError} when a
 * `sourceFacts` ref has no matching `FactBundle` entry.
 */
export type ComputeDataVersion = (
  d: ArtifactDescriptor,
  bundle: FactBundle,
) => string;

// ---------------------------------------------------------------------------
// The step-4 L2 validator hook result. (the runtime's OWN validator, public surface)
// ---------------------------------------------------------------------------

/** The result of a target's own validator (step 4, L2). `diagnostics` is verbatim retry grounding. */
export interface ValidationReport {
  readonly ok: boolean;
  readonly diagnostics: string; // verbatim validator output (retry grounding)
}

// ---------------------------------------------------------------------------
// The ever.yml config block (data-model §11) — declarative, all optional, secrets by name.
// Validated by generation-layer.schema.json. Omit `runtime` -> native -> no codegen.
// ---------------------------------------------------------------------------

export interface MaterializeEvalConfig {
  readonly typecheck?: "always"; // L1 — cannot be disabled
  readonly runtimeValidate?: "always"; // L2 — cannot be disabled
  readonly golden?: "off" | "on-commit" | "always"; // L3 — default on-commit
}

export interface MaterializeConfig {
  readonly commit?: boolean; // default false (cache-only)
  readonly seed?: number; // part of the cache key
  readonly eval?: MaterializeEvalConfig;
  readonly regenerate?: "on-fact-change" | "manual"; // default on-fact-change
  readonly maxRetries?: number; // bounded AI retry budget
}

export interface RuntimeCodegenConfig {
  readonly outDir?: string; // C8 — configurable output folder; default a gitignored dir
}

export interface GenerationEverConfig {
  /** Selects a code-shaped guest target by NAME; omit for native (no codegen). */
  readonly runtime?: TargetRef;
  readonly codegen?: RuntimeCodegenConfig; // nested under `runtime:` in ever.yml
  readonly materialize?: MaterializeConfig;
  /** Secrets referenced BY NAME only (Principle 9) — e.g. { model: "MODEL_API_KEY" }. */
  readonly secrets?: Readonly<Record<string, string>>;
}
