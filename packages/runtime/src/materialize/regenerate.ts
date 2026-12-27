/**
 * 037 materialize engine — the per-artifact regenerate loop on a dataVersion drift (T035).
 * @ever-zero/runtime · packages/runtime/src/materialize/regenerate.ts
 *
 * Role: the render invalidation loop applied to SOURCE artifacts. {@link regenerateArtifact} computes
 * the artifact's current per-artifact `dataVersion` from the gathered facts, probes the cache at
 * `(target, dataVersion, seed, artifactPath)`, and:
 *   - on a HIT, short-circuits — the artifact is served from cache, NO generate, NO model call (the
 *     unaffected artifacts in a build stay hot);
 *   - on a MISS (a fact edit moved this artifact's `dataVersion`), re-runs generate + the eval gate for
 *     THAT ONE artifact, caches the gated result, and (optionally) commits it.
 *
 * Per-artifact locality (FR-015): editing one fact moves only the artifacts it feeds; every other
 * artifact's `dataVersion` is unchanged → still a hit. This is the same cache/promotion loop the render
 * path uses, not a new subsystem (FR-021). The actual generate+gate is delegated to the driver's
 * single-artifact step (passed in as `materializeOne`) so the loop is identical to the first build.
 *
 * Reuses the `@ever-zero/core` seam + the sibling cache/strategy/gather modules; NO vendor (CON-001). The
 * policy-gate clearing happens inside `materializeOne` (the driver's step); this module only handles the
 * cache-first short-circuit + the cache put. Makes T019 green.
 */

import {
  brandUntrusted,
  unwrap,
  type AgentProvider,
  type ArtifactDescriptor,
  type FactBundle,
  type MaterializedArtifact,
} from "@ever-zero/core";
import { dataVersionFor } from "./gather.js";
import { decideStrategy } from "./strategy.js";
import { generateDeterministic } from "./generate-deterministic.js";
import { copySkill } from "./copy-skill.js";
import {
  probeMaterializeCache,
  putMaterializeCache,
  type MaterializeCachePort,
} from "./cache.js";
import {
  runEvalGate,
  materializeArtifactGated,
  type LayerCheck,
} from "./eval-gate.js";
import type { MaterializeRuntimeValidator } from "./runtime-validator.js";

/** The deps the per-artifact regenerate consumes — the generate + gate seams + the strictness knobs. */
export interface RegenerateDeps {
  readonly target: string;
  readonly seed: number;
  readonly agent: AgentProvider;
  readonly requireGolden: boolean;
  readonly maxRetries: number;
  readonly strictness: "baseline" | "raised";
  readonly typecheck: LayerCheck;
  readonly runtimeValidator: MaterializeRuntimeValidator;
  readonly golden?: LayerCheck;
  /** Clears the `Untrusted` brand of a gated candidate (the policy gate). Returns the Trusted artifact. */
  readonly clearBrand?: (artifact: MaterializedArtifact) => Promise<MaterializedArtifact>;
  readonly commit: boolean;
  readonly log: (message: string) => void;
}

/** The outcome of a regenerate — whether the artifact was regenerated (miss) or served from cache (hit). */
export interface RegenerateResult {
  readonly regenerated: boolean;
  readonly artifact: MaterializedArtifact;
}

/** Produce ONE gated artifact (the same step as a first build) for a copy/deterministic/ai strategy. */
async function materializeOne(
  descriptor: ArtifactDescriptor,
  facts: FactBundle,
  dataVersion: string,
  deps: RegenerateDeps,
): Promise<MaterializedArtifact> {
  const strategy = decideStrategy(descriptor, facts);

  if (strategy === "copy") {
    const art = await copySkill(descriptor, facts, { target: deps.target, seed: deps.seed });
    const verdict = await runEvalGate(brandUntrusted([art]), descriptor, gateDeps(deps));
    if (!verdict.ok) throw new Error(`materialize: copy artifact "${descriptor.path}" failed the eval gate at ${verdict.layer}: ${verdict.diagnostics}`);
    const gated = withVerdict(art, verdict.provenance.validators);
    return clear(gated, deps);
  }

  if (strategy === "deterministic") {
    const art = await generateDeterministic(descriptor, facts, { target: deps.target, seed: deps.seed, agent: deps.agent });
    const verdict = await runEvalGate(brandUntrusted([art]), descriptor, gateDeps(deps));
    if (!verdict.ok) throw new Error(`materialize: deterministic artifact "${descriptor.path}" failed the eval gate at ${verdict.layer}: ${verdict.diagnostics}`);
    const gated = withVerdict(art, verdict.provenance.validators);
    return clear(gated, deps);
  }

  // ai — the bounded recovery (retry → skeleton → hard error), then clear the brand.
  const gatedUntrusted = await materializeArtifactGated(descriptor, {
    target: deps.target,
    seed: deps.seed,
    dataVersion,
    facts,
    requireGolden: deps.requireGolden,
    maxRetries: deps.maxRetries,
    strictness: deps.strictness,
    agent: deps.agent,
    typecheck: deps.typecheck,
    runtimeValidator: deps.runtimeValidator,
    ...(deps.golden ? { golden: deps.golden } : {}),
    log: deps.log,
  });
  return clear(unwrap(gatedUntrusted), deps);
}

function gateDeps(deps: RegenerateDeps) {
  return {
    target: deps.target,
    requireGolden: deps.requireGolden,
    maxRetries: deps.maxRetries,
    strictness: deps.strictness,
    typecheck: deps.typecheck,
    runtimeValidator: deps.runtimeValidator,
    ...(deps.golden ? { golden: deps.golden } : {}),
  };
}

function withVerdict(artifact: MaterializedArtifact, validators: MaterializedArtifact["provenance"]["validators"]): MaterializedArtifact {
  return { ...artifact, provenance: { ...artifact.provenance, validators } };
}

/** Clear the brand via the policy gate (when wired); else stamp Trusted (the driver always wires it). */
async function clear(artifact: MaterializedArtifact, deps: RegenerateDeps): Promise<MaterializedArtifact> {
  if (deps.clearBrand) return deps.clearBrand(artifact);
  return { ...artifact, provenance: { ...artifact.provenance, status: "Trusted" } };
}

/**
 * Regenerate ONE artifact surgically. Computes its current `dataVersion`, probes the cache; on a HIT
 * returns the cached gated artifact (`regenerated: false`, no generate/model-call); on a MISS
 * re-generates + re-gates + caches it (`regenerated: true`). Per-artifact: an unaffected artifact's
 * `dataVersion` is unchanged → it stays a hit (FR-015/FR-021).
 */
export async function regenerateArtifact(
  descriptor: ArtifactDescriptor,
  facts: FactBundle,
  cache: MaterializeCachePort,
  deps: RegenerateDeps,
): Promise<RegenerateResult> {
  const dataVersion = dataVersionFor(descriptor, facts);
  const key = { target: deps.target, dataVersion, seed: deps.seed, artifactPath: descriptor.path };

  const hit = await probeMaterializeCache(cache, key);
  if (hit !== undefined) {
    deps.log(`materialize: "${descriptor.path}" cache HIT (${deps.target}, dataVersion ${dataVersion}, seed ${deps.seed}) — served from cache`);
    return { regenerated: false, artifact: hit };
  }

  deps.log(`materialize: "${descriptor.path}" cache MISS (dataVersion ${dataVersion} moved) → regenerate`);
  const artifact = await materializeOne(descriptor, facts, dataVersion, deps);
  await putMaterializeCache(cache, key, artifact);
  return { regenerated: true, artifact };
}
