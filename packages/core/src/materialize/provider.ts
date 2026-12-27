/**
 * 037 materialization seam — the `MaterializationProvider` + `MaterializationTarget` contracts.
 * @ever-zero/core · packages/core/src/materialize/provider.ts
 *
 * Role: the KEYSTONE native seam. `MaterializationProvider` is the engine behind
 * `MaterializationProviderRef` (minted in @ever-zero/plugin): step 1 `requiredArtifacts` (the selected
 * target's manifest), step 3 `materialize` (the deterministic/AI/copy split — output BORN
 * `Untrusted`), step 5 `cacheKey` (the hot path never regenerates). `MaterializationTarget` is what
 * a guest/export plugin registers: step 1 `declareManifest` (PURE over `TargetContext`) + the
 * step-4 `validate?` hook (invokes the runtime's OWN validator via its public surface — never
 * reimplemented). Vendored from `docs/specs/037-generation-layer/contracts/generation-layer.ts`
 * over the REAL core primitives (`Untrusted`, `AgentProvider`/`GenOpts`, `StandardSchema`).
 *
 * FR/CON: FR-001 (the ONE native seam), FR-002 (the target declares WHAT it needs), FR-004 (output
 *   born `Untrusted`), FR-007/FR-008 (the det/AI/copy split is one engine's mode selection — the
 *   AI path is the SAME `AgentProvider.generate` the runtime uses, NOT a second codegen engine),
 *   FR-026 (export targets emit only deterministic/copy). Interface-only — imports ONLY real
 *   @ever-zero/core seam types; NO guest-runtime / model SDK / vendor (CON-001, NFR-007).
 */

import type { Untrusted } from "../untrusted.js";
import type { AgentProvider, GenOpts } from "../agent/agent-provider.js";
import type { StandardSchema } from "../schema/standard-schema.js";
import type {
  ArtifactManifest,
  BuiltArtifact,
  FactBundle,
  MaterializedArtifact,
  TargetContext,
  TargetRef,
} from "./artifact.js";
import type { MaterializeKey, ValidationReport } from "./manifest.js";

// ---------------------------------------------------------------------------
// The provider — steps 1 (manifest), 3 (generate), 5 (cacheKey). Output born Untrusted.
// ---------------------------------------------------------------------------

export interface MaterializationProvider {
  /** STEP 1 — the selected target's required-artifacts manifest (delegates to the target). */
  requiredArtifacts(target: TargetRef, ctx: TargetContext): ArtifactManifest;
  /**
   * STEP 3 — produce the artifacts. Deterministic templating where a 1:1 map exists, constrained
   * AI generation (the SAME `AgentProvider` web-render engine) where not, `copy` for skills. Output
   * is BORN `Untrusted` and stays so until the policy gate clears it (FR-004; Principle 6).
   */
  materialize(
    facts: FactBundle,
    target: TargetRef,
  ): Promise<Untrusted<MaterializedArtifact[]>>;
  /** STEP 5 — the cache key; reuses `CacheProviderRef`; the hot path never regenerates. */
  cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey;
}

/** A registered target — step 1 (PURE) + the step-4 L2 validator hook. */
export interface MaterializationTarget {
  readonly id: TargetRef;
  /** STEP 1 — PURE over `TargetContext`: reads presence/shape, NEVER fact bytes. */
  declareManifest(ctx: TargetContext): ArtifactManifest;
  /**
   * STEP 4 (L2) — invoke the runtime's OWN validator via its public surface; NEVER reimplement a
   * runtime validity rule (Principle 8 / data-model I8). A target with no validator is still valid.
   */
  validate?(
    built: readonly BuiltArtifact[],
    ctx: TargetContext,
  ): Promise<ValidationReport>;
}

// ---------------------------------------------------------------------------
// The AI path — the SAME seam that renders the web (no second codegen engine). (FR-007)
// ---------------------------------------------------------------------------

/** A resolved tool fact (declarative YAML spec OR a `0`-chat-learned record) + its schemas. */
export interface ResolvedTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: StandardSchema<unknown>;
  readonly outputSchema: StandardSchema<unknown>;
  readonly relevantFacts: readonly string[]; // grounded, never invented (Principle 5)
  readonly tsModuleSchema: StandardSchema<unknown>; // the typed-TS Output schema
}

/**
 * The `GenOpts` the AI path binds: `seed` is REQUIRED (reproducible + cacheable, Principle 3) and
 * `providerOptions` carries the code-shaped `target` + the typed `outputSchema` so the SAME
 * `AgentProvider.generate` the runtime calls on a cache-miss render constrains to the runtime's
 * typed shape. Reuse, NOT a second model-calling subsystem (FR-007).
 */
export interface MaterializeGenOpts extends GenOpts {
  readonly seed: number; // required on the AI path
  readonly providerOptions: {
    readonly target: string; // constrain to the runtime's typed shape
    readonly outputSchema: StandardSchema<unknown>;
  };
}

/** The AI-path codegen signature: a tool spec → an `Untrusted` `Output` whose plan is a typed module. */
export type GenerateTypedTool = (
  agent: AgentProvider,
  spec: ResolvedTool,
  seed: number,
) => ReturnType<AgentProvider["generate"]>;

/**
 * Structural guard that a value is a plausible {@link MaterializationProvider} (carries the three
 * load-bearing members). Lets the kernel/conformance suite assert "this is the materialization
 * engine" at the resolve site without importing any vendor.
 */
export function isMaterializationProvider(
  value: unknown,
): value is MaterializationProvider {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Partial<MaterializationProvider>;
  return (
    typeof p.requiredArtifacts === "function" &&
    typeof p.materialize === "function" &&
    typeof p.cacheKey === "function"
  );
}
