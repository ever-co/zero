/**
 * 037 materialization seam — the public barrel for `@ever-zero/core/src/materialize/*`.
 * @ever-zero/core · packages/core/src/materialize/index.ts
 *
 * Role: re-export the vendor-free SHAPES of the keystone generation/materialization seam so
 * `@ever-zero/core`'s root index, the @ever-zero/plugin token, the @ever-zero/runtime engine, the @ever-zero/kernel
 * selection, and the apps/cli `0 why` verb all reference ONE contract. Vendored from
 * `docs/specs/037-generation-layer/contracts/generation-layer.ts` over the REAL core primitives
 * (`Untrusted`, `AgentProvider`/`GenOpts`, `StandardSchema`).
 *
 * FR/CON: FR-001 (the one native seam), FR-002/FR-004/FR-022 (manifest / Untrusted output /
 *   provenance). Interface-only — NO guest-runtime / model SDK / vendor (CON-001, NFR-007).
 */

// --- provider + target seam (provider.ts) ------------------------------------
export type {
  MaterializationProvider,
  MaterializationTarget,
  ResolvedTool,
  MaterializeGenOpts,
  GenerateTypedTool,
} from "./provider.js";
export { isMaterializationProvider } from "./provider.js";

// --- artifact + fact shapes (artifact.ts) ------------------------------------
export type {
  TargetRef,
  GeneratorHint,
  ArtifactKind,
  FactSource,
  FactRef,
  ArtifactDescriptor,
  ArtifactManifest,
  ResolvedLayoutView,
  TargetContext,
  FactEntry,
  FactBundle,
  MaterializedArtifact,
  BuiltArtifact,
} from "./artifact.js";
export { factBundleKey, isArtifactDescriptor } from "./artifact.js";

// --- cache key + gather + config shapes (manifest.ts) ------------------------
export type {
  MaterializeKey,
  ComputeDataVersion,
  ValidationReport,
  MaterializeEvalConfig,
  MaterializeConfig,
  RuntimeCodegenConfig,
  GenerationEverConfig,
} from "./manifest.js";
export { MissingFactError } from "./manifest.js";

// --- eval-gate verdict shapes (eval-gate.ts) ---------------------------------
export type {
  EvalPass,
  EvalReject,
  EvalVerdict,
  EvalOpts,
  EvalGate,
  EvalLayer,
} from "./eval-gate.js";
export { isEvalPass, isEvalReject } from "./eval-gate.js";

// --- provenance audit record (provenance.ts) ---------------------------------
export type {
  Provenance,
  ValidatorResult,
  FidelityMap,
} from "./provenance.js";
export { isProvenance } from "./provenance.js";
