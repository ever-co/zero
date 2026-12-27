/**
 * @ever-zero/export-core — the shared toolkit barrel for the `@ever-zero/export-*` family (046-export-adapters).
 *
 * Role: the public surface every concrete `@ever-zero/export-<target>` adapter imports — the vendored
 * contract types, the honest fidelity grade + reporter, the required-artifacts manifest/artifact
 * builders, the secrets-by-name embed guard, the base `MaterializationProvider`-skeleton adapter
 * factory (delegates the engine to 037), and the export-target identifier + the accumulating
 * `ever.export` ref. It is OPT-IN, one-way, never a default, and adds NO vendor edge across
 * @ever-zero/core (NFR-005). This package modifies neither @ever-zero/core/@ever-zero/kernel/@ever-zero/runtime nor
 * apps/cli — it consumes the 037 seam (already landed) and a local 042 placeholder (additive-later).
 *
 * FR/CON: FR-002, FR-009, FR-012, NFR-002, NFR-004, NFR-005.
 */

// ── Vendored contract (the authoritative spec copy lives in docs/specs; both move together) ──────
export type {
  AdapterFidelity,
  AgentElement,
  ElementFidelity,
  ExportAdapter,
  ExportAdapterInfo,
  ExportAdapterNeeds,
  ExportAdapterRegistry,
  ExportAdapterReport,
  ExportArtifactKind,
  ExportEverConfig,
  ExportShape,
  ExportTarget,
  ExportTargetConfig,
  ExportTargetId,
} from "./contracts.js";
export { AGENT_ELEMENTS, EXPORT_TARGETS } from "./contracts.js";

// ── Local 042 ExportReport placeholder (replaced by 042's authoritative shape when it lands) ─────
export type { ExportReport } from "./export-report.js";

// ── Honest fidelity grade + AdapterFidelity builder ──────────────────────────────────────────────
export {
  buildAdapterFidelity,
  gradeElements,
  isValidElementFidelity,
  ELEMENT_LEVELS,
} from "./fidelity.js";

// ── Per-run fidelity report (build + human/machine render) ───────────────────────────────────────
export {
  buildFidelityReport,
  renderFidelityReportHuman,
  renderFidelityReportMachine,
} from "./fidelity-report.js";
export type { FidelityReport, BuildFidelityReportInput } from "./fidelity-report.js";

// ── Observability reporter (per-export + per-element + fidelity-summary events, T037) ────────────
export {
  emitExportObservability,
  exportReporter,
  makeExportEmit,
} from "./fidelity-report.js";
export type { ExportObserver } from "./fidelity-report.js";

// ── The bi-modal export OUTCOME (one record, two projections, T038) ──────────────────────────────
export {
  buildExportOutcome,
  renderExportOutcomeHuman,
  renderExportOutcomeMachine,
} from "./fidelity-report.js";
export type {
  ExportOutcome,
  OutcomeArtifact,
  BuildExportOutcomeInput,
} from "./fidelity-report.js";

// ── Required-artifacts manifest + descriptor builders ────────────────────────────────────────────
export {
  artifactDescriptor,
  agentEntry,
  assertExportDescriptor,
  declareManifest,
  frameworkPrompt,
  instructionsArtifact,
  skillCopy,
  toolModule,
} from "./manifest.js";
export type { DescriptorOptions } from "./manifest.js";

// ── MaterializedArtifact builders + the secrets-by-name embed guard ──────────────────────────────
export {
  brandArtifacts,
  buildMaterializedArtifact,
  classifySecretValue,
  guardNoInlinedSecret,
  SecretEmbedError,
} from "./artifact.js";
export type { BuildArtifactInput } from "./artifact.js";

// ── The base adapter skeleton (delegates the engine to 037) ──────────────────────────────────────
export { createBaseAdapter, fidelityMapOf, runViaEngine } from "./base-adapter.js";
export type { BaseAdapterConfig } from "./base-adapter.js";

// ── The export-target identifier + name-token matcher + the ever.export ref ──────────────────────
export {
  ExportAdapterRef,
  isExportTargetId,
  matchTargetToken,
  mergeExportRegistries,
} from "./target.js";
export type {
  TargetMatch,
  TargetMatchOk,
  TargetMatchUnrecognized,
} from "./target.js";
