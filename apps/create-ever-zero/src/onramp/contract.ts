/**
 * create-ever-zero — the on-ramp contract surface (the typed shapes the three on-ramps exchange).
 *
 * DONE(M2): the shared CONTRACT now lives in `@ever-zero/core/onramp` (the plan's single source of
 * truth, D10) and this file is a thin re-export — the shapes are byte-identical, only their home
 * moved. Keeping this local module as a stable alias means every in-repo importer of
 * `./contract.js` (the engine modules + the tests) is unchanged, and `create-ever-zero`'s public surface
 * stays identical. The IO-bound on-ramp ENGINE (autodiscover/classify-dir/detect/scaffold, and the
 * `yaml`/`zod` ever.yml emitter) stays in this app because `@ever-zero/core` is IO-free by design
 * (data-model.md §1–§9, contract `onramp.contract.ts`).
 */

export type {
  DirectoryClassification,
  ContentSummary,
  FolderUse,
  InferredFrom,
  FrameworkId,
  FrameworkSignal,
  DetectionResult,
  SeedSource,
  ModelServing,
  ScaffoldOnboardingInputs,
  OnRampResult,
  DetectedAppChoice,
} from "@ever-zero/core/onramp";
export { ACCEPTED_CONFIG_NAMES, ROOT_CONFIG_NAME } from "@ever-zero/core/onramp";
