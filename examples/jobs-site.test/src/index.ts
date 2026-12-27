/**
 * @ever-zero/example-jobs-site — public surface of the jobs-site acceptance harness.
 *
 * The harness composes the existing features (importer §24.3, runtime §24.5, prebake §8.1,
 * self-improvement §14) through injectable seams and pins the one net-new behavior: the §13.1
 * folder-role inference flip (documents-with-inferable-schema → routed collection). The example data
 * repo itself (../jobs-site/) is code-free (FR-020).
 */

export { runExample } from "./run-example.js";
export type { Site, GetResult, GetOptions } from "./run-example.js";

export { jobsInferencePolicy, INFERABLE_FLOOR } from "./inference.js";
export {
  gateByConfidence,
  assembleExtractedRecord,
  dispositionFor,
  resolveIdCollisions,
  sourceStem,
  projectForRender,
  slugFromTitle,
  DEFAULT_CONFIDENCE_POLICY,
  type RenderProjection,
} from "./extract-record.js";

export { createImporterFake, type Importer } from "./seams/importer.js";
export {
  deterministicExtractor,
  createLlmExtractor,
  type Extractor,
  type ExtractionResult,
} from "./seams/extractor.js";
export { createRuntimeFake, type RuntimeSeam } from "./seams/runtime.js";
export { createPrebakeFake, type PrebakeSeam } from "./seams/prebake.js";
export {
  createSelfImprovementFake,
  type SelfImprovementSeam,
  type SelfImprovementResult,
} from "./seams/self-improvement.js";

export type * from "./contracts.js";
