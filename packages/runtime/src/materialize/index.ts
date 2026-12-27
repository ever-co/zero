/**
 * 037 materialize engine — the @ever-zero/runtime subsystem barrel (GENERATE half).
 * @ever-zero/runtime · packages/runtime/src/materialize/index.ts
 *
 * Role: re-export the GENERATE-half engine surface EngineB composes into the top-level driver — the
 * gather step (per-artifact facts + the per-artifact `dataVersion` content hash), the strategy
 * decision (copy/deterministic/ai), the three generators (deterministic templating with NO model
 * call, AI generation via the consumed AgentProvider, byte-for-byte skill copy), and the provenance
 * builder. The DRIVE half (driver / eval-gate / runtime-validator / cache / materialize-write /
 * regenerate / the recording `provenance.ts` + `assertInvariants`) is EngineB's and is added here
 * additively as those modules land.
 *
 * Mirrors the `packages/runtime/src/demand/index.ts` subsystem-barrel pattern. Imports ONLY the
 * `@ever-zero/core` seam — NO vendor (CON-001, NFR-007).
 */

// --- step 2 GATHER + the per-artifact dataVersion content hash (gather.ts) -----------------------
export {
  gatherFacts,
  dataVersionFor,
  normalizeFactBytes,
  hashBytes,
  makeFactEntry,
  DEFAULT_MATERIALIZE_DATA_VERSION_LENGTH,
} from "./gather.js";
export type { GatherDeps, GatheredFacts, RawFact } from "./gather.js";

// --- step 3a STRATEGY — the per-artifact mode decision (strategy.ts) ------------------------------
export { decideStrategy } from "./strategy.js";

// --- step 3 GENERATE — the three branches of one engine ------------------------------------------
export { generateDeterministic } from "./generate-deterministic.js";
export type { DeterministicOpts } from "./generate-deterministic.js";
export { generateAi } from "./generate-ai.js";
export type { AiOpts } from "./generate-ai.js";
export { copySkill } from "./copy-skill.js";
export type { CopySkillOpts } from "./copy-skill.js";

// --- the per-artifact Provenance builder used by the generators (make-provenance.ts) --------------
export { buildProvenance } from "./make-provenance.js";
export type { BuildProvenanceArgs } from "./make-provenance.js";

// --- step 4 L2 RUNTIME-VALIDATOR adapter (runtime-validator.ts) -----------------------------------
export { adaptRuntimeValidator } from "./runtime-validator.js";
export type {
  MaterializeRuntimeValidator,
  RuntimeValidateResult,
  RuntimeValidatorSurface,
} from "./runtime-validator.js";

// --- step 4 the layered EVAL GATE + the never-silently-materialize orchestration (eval-gate.ts) ---
export { runEvalGate, materializeArtifactGated, NoViableArtifactError } from "./eval-gate.js";
export type {
  RunEvalGateDeps,
  EvalVerdictResult,
  EvalPassResult,
  EvalRejectResult,
  LayerCheck,
  LayerCheckResult,
  MaterializeArtifactGatedDeps,
} from "./eval-gate.js";

// --- step 5 the per-artifact CACHE — key + probe + put (cache.ts) ---------------------------------
export {
  materializeCacheKey,
  canonicalizeMaterializeKey,
  probeMaterializeCache,
  putMaterializeCache,
} from "./cache.js";
export type { MaterializeCachePort, MaterializeCacheEntry } from "./cache.js";

// --- step 6 the WRITE/COMMIT leg — gitignored build cache vs marked committed artifact (materialize-write.ts) ---
export {
  writeMaterialized,
  buildCachePathFor,
  gitattributesEntry,
  markedArtifactBytes,
  isGeneratedArtifact,
  WriteUnderEverError,
  OverwriteUserFileError,
  DEFAULT_MATERIALIZE_OUTPUT_DIR,
  GENERATED_BANNER,
} from "./materialize-write.js";
export type { WriteMaterializedOptions, WriteMaterializedResult, EmitFn } from "./materialize-write.js";

// --- step 6 PROVENANCE recording + the dev/test INVARIANT guards (provenance.ts) ------------------
export {
  recordProvenance,
  stateJsonEntry,
  assertInvariants,
  InvariantViolation,
  MATERIALIZE_STATE_KEY,
} from "./provenance.js";
export type {
  RecordProvenanceOptions,
  ProvenanceSidecar,
  AssertInvariantsOptions,
} from "./provenance.js";

// --- the per-artifact REGENERATE loop on a dataVersion drift (regenerate.ts) ----------------------
export { regenerateArtifact } from "./regenerate.js";
export type { RegenerateDeps, RegenerateResult } from "./regenerate.js";

// --- the ever.yml materialize:/runtime: config parser/validator (materialize-config.ts) -----------
export { parseMaterializeConfig, isMaterializeConfigOk } from "./materialize-config.js";
export type { MaterializeConfigResult, MaterializeConfigOk, MaterializeConfigError } from "./materialize-config.js";

// --- the per-step + per-retry observability seam (observe.ts; T040) -------------------------------
export { makeEmit, emitStep } from "./observe.js";
export type { MaterializeObserver } from "./observe.js";

// --- the TOP-LEVEL DRIVER — the six-step pipeline, cache-first (driver.ts) ------------------------
export { materialize, isNativeSelection, isValidManifest } from "./driver.js";
export type {
  MaterializeOptions,
  MaterializeDeps,
  MaterializePolicyGate,
  MaterializePolicyDecision,
} from "./driver.js";
