/**
 * 037 materialize engine — the top-level driver: the six-step pipeline, cache-first (T036).
 * @ever-zero/runtime · packages/runtime/src/materialize/driver.ts
 *
 * Role: {@link materialize}(target, layout, opts, deps) sequences the SIX steps over the selected
 * code-shaped target's manifest, mirroring the render hot path:
 *
 *   0. NATIVE-DEFAULT SHORT-CIRCUIT (FR-023) — when the selection is native (no `runtime:` key /
 *      `native`), the engine is NEVER entered: no gather, no generate, no cache, an empty result.
 *   1. MANIFEST — ask the TARGET's `declareManifest(ctx)` (dispatched to the registered impl).
 *   2. per artifact: GATHER the exact fact subset + compute the per-artifact `dataVersion`.
 *   3. CACHE-FIRST — probe `(target, dataVersion, seed, artifactPath)`; a HIT short-circuits BEFORE
 *      gather/generate/gate (mirrors `handle.ts` `if (!ctx.hit)`), the hot path never regenerates.
 *   4. BRING-YOUR-OWN-CODE — a user-authored slot (a file with no `@ever-generated` banner) is used
 *      as-is and SKIPPED (generation fills only gaps; the user file is never overwritten, FR-025).
 *   5. GENERATE → EVAL-GATE → POLICY-GATE — `decideStrategy` routes copy/deterministic/ai; each
 *      candidate is born `Untrusted`, cleared the IDENTICAL two gates (eval pass AND policy pass);
 *      the AI path runs the bounded recovery (retry → skeleton → hard error) so a failing artifact is
 *      NEVER materialized.
 *   6. CACHE + WRITE + PROVENANCE — put the gated bytes, write to the gitignored build cache (and, on
 *      `commit`, the marked artifact), record provenance to `.ever/state.json` + the cache sidecar.
 *
 * Then `assertInvariants` (dev/test) before returning `Untrusted<MaterializedArtifact[]>`. The driver
 * reaches every external capability through the resolved SEAMS only — the consumed AgentProvider,
 * GroundingProvider, the cache PORT, the scripted PolicyGate, the L2 RuntimeValidator, the emit seam —
 * NO model SDK, NO policy-gate impl, NO cache impl, NO guest-runtime (CON-001, NFR-007). Makes T007,
 * T024 green; the whole DRIVE surface is re-exported from `./index.js`.
 */

import {
  brandUntrusted,
  isArtifactDescriptor,
  unwrap,
  type AgentProvider,
  type ArtifactDescriptor,
  type ArtifactManifest,
  type BuiltArtifact,
  type Event,
  type FactBundle,
  type FactRef,
  type GroundingProvider,
  type MaterializationTarget,
  type MaterializedArtifact,
  type ResolvedLayoutView,
  type TargetContext,
  type TargetRef,
  type Untrusted,
} from "@ever-zero/core";
import { gatherFacts, dataVersionFor, type RawFact } from "./gather.js";
import { decideStrategy } from "./strategy.js";
import { generateDeterministic } from "./generate-deterministic.js";
import { copySkill } from "./copy-skill.js";
import {
  runEvalGate,
  materializeArtifactGated,
  type LayerCheck,
} from "./eval-gate.js";
import type { MaterializeRuntimeValidator } from "./runtime-validator.js";
import {
  probeMaterializeCache,
  putMaterializeCache,
  type MaterializeCachePort,
} from "./cache.js";
import {
  writeMaterialized,
  isGeneratedArtifact,
  type EmitFn,
} from "./materialize-write.js";
import { recordProvenance, assertInvariants } from "./provenance.js";
import { makeEmit, emitStep, type MaterializeObserver } from "./observe.js";

const decoder = new TextDecoder();

// ---------------------------------------------------------------------------
// Native-default short-circuit (FR-023) + the manifest structural check (T008).
// ---------------------------------------------------------------------------

/** True when an `ever.yml runtime:` selection is NATIVE (absent / "native") → the engine is dormant. */
export function isNativeSelection(runtime: TargetRef | undefined): boolean {
  return runtime === undefined || runtime === "native";
}

/** Structural validity of a required-artifacts manifest object (the seam asks the TARGET for it). */
export function isValidManifest(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Partial<ArtifactManifest>;
  if (typeof m.target !== "string") return false;
  if (!Array.isArray(m.artifacts)) return false;
  const HINTS = new Set(["deterministic", "ai", "copy"]);
  for (const d of m.artifacts) {
    if (!isArtifactDescriptor(d)) return false;
    if (!HINTS.has((d as ArtifactDescriptor).generatorHint)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// The scripted policy-gate seam the driver consults to clear the Untrusted brand.
// ---------------------------------------------------------------------------

/** The minimal policy-gate decision the driver consumes (the consumed gate clears the brand). */
export interface MaterializePolicyDecision {
  readonly allow: boolean;
  readonly reason?: string;
}

/** The minimal policy-gate seam — `gate(built) → {allow}`. Only a pass may clear the brand (FR-010). */
export interface MaterializePolicyGate {
  gate(artifact: BuiltArtifact): Promise<MaterializePolicyDecision>;
}

// ---------------------------------------------------------------------------
// The driver deps + options.
// ---------------------------------------------------------------------------

/** Options the materialize driver reads from the resolved `ever.yml materialize:`/`runtime:` block. */
export interface MaterializeOptions {
  readonly commit: boolean;
  readonly seed: number;
  /** The gitignored build-cache dir; default `.ever-build`. */
  readonly outDir?: string;
  /** The bounded AI-retry budget (FR-012). */
  readonly maxRetries?: number;
  /** Raise the eval-gate floor (e.g. golden always); never lowers L1/L2. */
  readonly strictness?: "baseline" | "raised";
}

/** Everything the driver consumes — all resolved/scripted seams, never a vendor (CON-001). */
export interface MaterializeDeps {
  /** The selected target (its `declareManifest` + the L2 `validate` public surface). */
  readonly target: MaterializationTarget;
  readonly agent: AgentProvider;
  readonly grounding?: GroundingProvider;
  readonly cache: MaterializeCachePort;
  readonly policyGate: MaterializePolicyGate;
  /** The L2 runtime-validator adapter (the target's OWN validator via its public surface). */
  readonly runtimeValidator: MaterializeRuntimeValidator;
  /** Read one resolved fact's raw text + origin from the layout (the host owns disk, Principle 1). */
  readonly readFact: (ref: FactRef, layout: ResolvedLayoutView) => RawFact | undefined;
  /** The byte-emission seam (the host writes to disk). */
  readonly emit: EmitFn;
  readonly log: (message: string) => void;
  /** Optional L1 typecheck seam (default: an offline always-ok check). */
  readonly typecheck?: LayerCheck;
  /** Optional L3 golden seam (default: an always-ok check). */
  readonly golden?: LayerCheck;
  /** The `.ever/state.json`-shaped object provenance is recorded into. */
  readonly state?: Record<string, unknown>;
  /** Existing files on disk keyed by the artifact path (bring-your-own-code: no-banner ⇒ skip). */
  readonly existingFiles?: Record<string, string>;
  /** Optional TargetContext override (defaults to a minimal one over the layout). */
  readonly context?: TargetContext;
  /** Secret VALUES the I7 guard checks are never inlined (the names are the by-name references). */
  readonly secretValues?: readonly string[];
  /**
   * Optional per-step + per-retry observability seam (T040, FR-011/FR-012). When wired, the driver
   * emits a structured `Event` at each pipeline step (manifest → gather → cache → generate → eval →
   * policy → write → provenance) and threads the SAME observer into the bounded AI recovery so each
   * attempt/fallback is observed. The `{ name, emit }` ObservabilityContribution shape (or a bare emit
   * closure). ABSENT-SAFE: omitted ⇒ no events fire and the pipeline runs unchanged (additive).
   */
  readonly observe?: MaterializeObserver;
}

/** The default L1 typecheck seam — an offline always-ok check (the host wires a real `tsc` later). */
const DEFAULT_TYPECHECK: LayerCheck = async () => ({ ok: true });

/** Build a minimal TargetContext over the layout when the host does not supply one. */
function contextFor(deps: MaterializeDeps, layout: ResolvedLayoutView): TargetContext {
  return (
    deps.context ?? {
      layout,
      config: {},
      capabilities: new Set<string>(),
    }
  );
}

/** Clear the `Untrusted` brand of a gated candidate via the policy gate; throw on a deny (FR-010). */
async function clearViaPolicy(
  artifact: MaterializedArtifact,
  descriptor: ArtifactDescriptor,
  deps: MaterializeDeps,
): Promise<MaterializedArtifact> {
  const decision = await deps.policyGate.gate({ descriptor, bytes: artifact.bytes });
  if (!decision.allow) {
    throw new Error(
      `materialize: policy gate DENIED "${descriptor.path}"${decision.reason ? ` (${decision.reason})` : ""} — the artifact is not cleared (FR-010); never materialized.`,
    );
  }
  // The conjunction (eval pass AND policy pass) clears the brand → Trusted.
  return { ...artifact, provenance: { ...artifact.provenance, status: "Trusted" } };
}

/** The eval-gate deps for a copy/deterministic candidate (the AI path uses the bounded recovery). */
function gateDeps(target: TargetRef, deps: MaterializeDeps, opts: MaterializeOptions) {
  return {
    target,
    requireGolden: opts.commit,
    maxRetries: opts.maxRetries ?? 2,
    strictness: opts.strictness ?? "baseline",
    typecheck: deps.typecheck ?? DEFAULT_TYPECHECK,
    runtimeValidator: deps.runtimeValidator,
    ...(deps.golden ? { golden: deps.golden } : {}),
  };
}

/** Merge the gate's per-layer validators into an artifact's generator-stamped provenance. */
function withVerdict(artifact: MaterializedArtifact, validators: MaterializedArtifact["provenance"]["validators"]): MaterializedArtifact {
  return { ...artifact, provenance: { ...artifact.provenance, validators } };
}

/** Produce ONE gated, brand-cleared (Trusted) artifact for a single descriptor (the per-artifact step). */
async function materializeArtifact(
  descriptor: ArtifactDescriptor,
  target: TargetRef,
  facts: FactBundle,
  dataVersion: string,
  deps: MaterializeDeps,
  opts: MaterializeOptions,
  emit: (event: Event) => void,
): Promise<MaterializedArtifact> {
  const strategy = decideStrategy(descriptor, facts);
  emitStep(emit, "generate", target, { artifact: descriptor.path, strategy });

  if (strategy === "copy") {
    const art = await copySkill(descriptor, facts, { target, seed: opts.seed });
    const verdict = await runEvalGate(brandUntrusted([art]), descriptor, gateDeps(target, deps, opts));
    if (!verdict.ok) {
      emitStep(emit, "eval-reject", target, { artifact: descriptor.path, strategy, layer: verdict.layer, diagnostics: verdict.diagnostics });
      throw new Error(`materialize: copy "${descriptor.path}" failed the eval gate at ${verdict.layer}: ${verdict.diagnostics}`);
    }
    emitStep(emit, "eval-pass", target, { artifact: descriptor.path, strategy, ran: verdict.ran });
    deps.log(`[gen] ${descriptor.path} -> copy (verbatim) status=eval-pass`);
    const cleared = await clearViaPolicy(withVerdict(art, verdict.provenance.validators), descriptor, deps);
    emitStep(emit, "policy-pass", target, { artifact: descriptor.path, strategy });
    return cleared;
  }

  if (strategy === "deterministic") {
    const art = await generateDeterministic(descriptor, facts, { target, seed: opts.seed, agent: deps.agent });
    const verdict = await runEvalGate(brandUntrusted([art]), descriptor, gateDeps(target, deps, opts));
    if (!verdict.ok) {
      emitStep(emit, "eval-reject", target, { artifact: descriptor.path, strategy, layer: verdict.layer, diagnostics: verdict.diagnostics });
      throw new Error(`materialize: deterministic "${descriptor.path}" failed the eval gate at ${verdict.layer}: ${verdict.diagnostics}`);
    }
    emitStep(emit, "eval-pass", target, { artifact: descriptor.path, strategy, ran: verdict.ran });
    deps.log(`[gen] ${descriptor.path} -> deterministic (template) status=eval-pass`);
    const cleared = await clearViaPolicy(withVerdict(art, verdict.provenance.validators), descriptor, deps);
    emitStep(emit, "policy-pass", target, { artifact: descriptor.path, strategy });
    return cleared;
  }

  // ai — the bounded recovery (retry → gated deterministic skeleton → hard error). Born Untrusted.
  // The SAME observer is threaded into the recovery so each attempt/fallback is observed (T040).
  const gatedUntrusted = await materializeArtifactGated(descriptor, {
    target,
    seed: opts.seed,
    dataVersion,
    facts,
    requireGolden: opts.commit,
    maxRetries: opts.maxRetries ?? 2,
    strictness: opts.strictness ?? "baseline",
    agent: deps.agent,
    typecheck: deps.typecheck ?? DEFAULT_TYPECHECK,
    runtimeValidator: deps.runtimeValidator,
    ...(deps.golden ? { golden: deps.golden } : {}),
    log: deps.log,
    ...(deps.observe !== undefined ? { observe: deps.observe } : {}),
  });
  emitStep(emit, "eval-pass", target, { artifact: descriptor.path, strategy: "ai" });
  deps.log(`[gen] ${descriptor.path} -> ai (AgentProvider.generate) seed=${opts.seed} status=eval-pass`);
  const cleared = await clearViaPolicy(unwrap(gatedUntrusted), descriptor, deps);
  emitStep(emit, "policy-pass", target, { artifact: descriptor.path, strategy: "ai" });
  return cleared;
}

/**
 * The materialize driver. Sequences the six steps over the selected target's manifest, cache-first,
 * NEVER materializing a failing artifact, and returns the Trusted set still typed `Untrusted<…>` (the
 * brand is a compile-time marker; each artifact's provenance is `Trusted` once both gates cleared it).
 * A NATIVE selection short-circuits ABOVE the engine — an empty result, no work done (FR-023).
 */
export async function materialize(
  runtime: TargetRef | undefined,
  layout: ResolvedLayoutView,
  opts: MaterializeOptions,
  deps: MaterializeDeps,
): Promise<Untrusted<MaterializedArtifact[]>> {
  // The contained per-step observability emit (absent-safe; T040, FR-011/FR-012).
  const emit = makeEmit(deps.observe);

  // Step 0 — NATIVE-DEFAULT SHORT-CIRCUIT (FR-023): the engine is never entered for a native selection.
  if (isNativeSelection(runtime)) {
    deps.log("[gen] native selection — generation layer dormant; no gather/generate/cache");
    emitStep(emit, "native-shortcircuit", runtime ?? "native", {});
    return brandUntrusted<MaterializedArtifact[]>([]);
  }
  const target = runtime as TargetRef;

  // Step 1 — MANIFEST: ask the TARGET (dispatched to the registered impl, not hard-coded in core).
  const ctx = contextFor(deps, layout);
  const manifest = deps.target.declareManifest(ctx);
  emitStep(emit, "manifest", target, { artifacts: manifest.artifacts.length });
  const outDir = opts.outDir ?? ".ever-build";

  const existing = deps.existingFiles ?? {};
  const userAuthoredPaths = new Set<string>();
  const out: MaterializedArtifact[] = [];

  // Step 2 — GATHER once for the whole manifest (per-artifact subsets + the AI-path grounding).
  const gathered = await gatherFacts(manifest.artifacts, layout, {
    readFact: deps.readFact,
    ...(deps.grounding ? { grounding: deps.grounding } : {}),
  });
  emitStep(emit, "gather", target, { facts: gathered.bundle.entries.size });

  for (const descriptor of manifest.artifacts) {
    // Step 4 — BRING-YOUR-OWN-CODE: a user-authored slot (no banner) is used as-is, skipped.
    const existingText = existing[descriptor.path];
    if (existingText !== undefined && !isGeneratedArtifact(existingText)) {
      userAuthoredPaths.add(descriptor.path);
      deps.log(`[gen] ${descriptor.path} -> user-authored (no banner) → used as-is, not generated`);
      emitStep(emit, "user-authored-skip", target, { artifact: descriptor.path });
      continue;
    }

    const dataVersion = dataVersionFor(descriptor, gathered.bundle);
    const key = { target, dataVersion, seed: opts.seed, artifactPath: descriptor.path };

    // Step 3 — CACHE-FIRST: a hit short-circuits before generate + eval-gate (FR-016).
    const hit = await probeMaterializeCache(deps.cache, key);
    if (hit !== undefined) {
      deps.log(`[gen] ${descriptor.path} -> cache HIT (${target}, dataVersion ${dataVersion}, seed ${opts.seed})`);
      emitStep(emit, "cache-hit", target, { artifact: descriptor.path, dataVersion, seed: opts.seed });
      out.push(hit);
      continue;
    }
    emitStep(emit, "cache-miss", target, { artifact: descriptor.path, dataVersion, seed: opts.seed });

    // Step 5 — GENERATE → EVAL-GATE → POLICY-GATE (the conjunction clears the brand).
    const gated = await materializeArtifact(descriptor, target, gathered.bundle, dataVersion, deps, opts, emit);

    // Step 6 — CACHE + WRITE + PROVENANCE.
    await putMaterializeCache(deps.cache, key, gated);
    await writeMaterialized(gated, {
      commit: opts.commit,
      outDir,
      ...(opts.commit ? { commitPath: descriptor.path, goldenOk: true, ...(existingText !== undefined ? { existingFileText: existingText } : {}) } : {}),
      emit: deps.emit,
    });
    emitStep(emit, "write", target, { artifact: descriptor.path, commit: opts.commit });
    await recordProvenance(gated.provenance, deps.state ? { state: deps.state } : {});
    emitStep(emit, "provenance", target, { artifact: descriptor.path, status: gated.provenance.status });
    out.push(gated);
  }

  // Dev/test invariants BEFORE returning the Untrusted<…> (I1/I2/I3/I6/I7 + export-no-ai).
  assertInvariants(out, {
    target,
    isNativeSelection: false,
    userAuthoredPaths,
    ...(deps.secretValues ? { secretValues: deps.secretValues } : {}),
  });

  return brandUntrusted(out);
}
