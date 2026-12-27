/**
 * @ever-zero/e2e · otel — the OpenTelemetry hook (FR-018..023).
 *
 * Barrel for the swappable observability contribution: provenance keys (the replay recipe),
 * correlated generation traces, operator signals, anomaly alerts, and the no-op-when-unconfigured
 * {@link createOtelObservability} entry. Kept inside `apps/e2e` per this feature's scope; the
 * standalone `@ever-zero/plugin-obs-otel` package shares the same contract shapes.
 */

export {
  ProvenanceKeys,
  CacheOutcome,
  RenderTierLiteral,
  PROVENANCE_ATTR_PREFIX,
  provenanceAttributes,
} from "./provenance.js";
export type {
  ProvenanceKeys as ProvenanceKeysType,
  ProvenanceAttributeOptions,
} from "./provenance.js";

export {
  StructuralSpanName,
  Span,
  AgentSubtree,
  GenerationTrace,
  isCorrelated,
  correlationIssues,
} from "./spans.js";
export type {
  Span as SpanType,
  AgentSubtree as AgentSubtreeType,
  GenerationTrace as GenerationTraceType,
} from "./spans.js";

export {
  OperatorSignals,
  CostPerRoute,
  PerRouteFaithfulness,
  costBand,
  costPerRoute,
  deriveSignals,
  COST_BANDS,
} from "./signals.js";
export type {
  OperatorSignals as OperatorSignalsType,
  CostPerRoute as CostPerRouteType,
  PerRouteFaithfulness as PerRouteFaithfulnessType,
} from "./signals.js";

export {
  AnomalyAlert,
  DEFAULT_BASELINE,
  DEFAULT_INJECTION_FLOOR,
  detectAnomalies,
} from "./anomaly.js";
export type {
  AnomalyAlert as AnomalyAlertType,
  AnomalyBaseline,
} from "./anomaly.js";

export {
  createOtelObservability,
  ABSENCE_DOES_NOT_BREAK_RENDER,
} from "./contribution.js";
export type {
  OtelObservability,
  OtelOptions,
  SpanExporter,
} from "./contribution.js";

export {
  InMemorySpanExporter,
  OtelExporterPendingError,
  ExporterToken,
  selectSpanExporter,
  normalizeExporterToken,
} from "./exporter.js";
export type {
  ExportedSpan,
  InMemoryExporterOptions,
  SelectExporterOptions,
  OtlpEndpointConfig,
  OtlpExporterWiring,
} from "./exporter.js";

export {
  OtlpHttpSpanExporter,
  OtlpExportError,
  traceToOtlpJson,
  resolveTracesUrl,
  deterministicTraceId,
  deterministicSpanId,
  OTLP_TRACES_PATH,
  OTLP_SCOPE_NAME,
} from "./otlp-http.js";
export type {
  OtlpHttpExporterOptions,
  OtlpMappingOptions,
  OtlpExportTraceServiceRequest,
  OtlpResourceSpans,
  OtlpScopeSpans,
  OtlpSpan,
  OtlpKeyValue,
  OtlpAnyValue,
  FetchLike,
} from "./otlp-http.js";
