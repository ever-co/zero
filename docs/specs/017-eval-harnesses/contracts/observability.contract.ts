/**
 * Contract: OpenTelemetry observability contribution (@ever-zero/plugin-obs-otel)
 * Feature 017-eval-harnesses · traces FR-018..023, NFR-005/007
 *
 * A swappable §37 contribution (Appendix L.4): vendor-neutral OTel traces/metrics.
 * The exporter is selected by token, never hard-wired (P8/P9). When no provider is
 * configured the contribution is a NO-OP and the render path + both harnesses keep
 * working (FR-020). Render-pipeline structural spans and the agent.generate subtree
 * are correlated in ONE trace (§76.2) and every span carries the provenance keys that
 * make a trace a replay recipe (FR-019, NFR-005).
 *
 * AS-BUILT (NFR-013): implemented in `apps/e2e/src/otel/` (not yet the standalone
 * `packages/plugins/obs-otel`), sharing these exact shapes, plus ADDITIVE members (FR-031),
 * all preserving the no-op-when-unconfigured guarantee:
 *   - provenance.ts: `RenderTierLiteral`, `CacheOutcome`, `PROVENANCE_ATTR_PREFIX = "ever."`,
 *     `provenanceAttributes(p, {prefix?, paramSeparator?})`.
 *   - spans.ts: `StructuralSpanName`, `isCorrelated(trace)`, `correlationIssues(trace)`.
 *   - signals.ts: `deriveSignals`, `costPerRoute`, `COST_BANDS` + `costBand(usdPer1k)`,
 *     a local `PerRouteFaithfulness` ({route,p50,min}).
 *   - anomaly.ts: `detectAnomalies(signals, baseline?, now?)`, `DEFAULT_BASELINE`,
 *     `DEFAULT_INJECTION_FLOOR = 1`, `AnomalyBaseline {tier3Share,tier3Delta,faithfulnessFloor,
 *     injectionHits?, injectionFloor?}` (floor clamped to >= 1).
 *   - contribution.ts: `createOtelObservability(options)` (the `ObservabilityContribution` below,
 *     named `OtelObservability` to avoid clashing with @ever-zero/plugin's simpler sink), the
 *     `SpanExporter {export(trace)}` seam, `OtelOptions {exporter?, baseline?, now?}`,
 *     `signals(perRouteFaithfulness?)`, `recordedTraces()` (defensive copy; [] when unconfigured),
 *     `ABSENCE_DOES_NOT_BREAK_RENDER`. The OTLP SDK exporter behind `SpanExporter` is TODO M7.
 *   - plugin.ts: surfaced via the `@ever-zero/e2e` plugin's `ObservabilityPoint` sink (no-op, never throws).
 */
import { z } from "zod";

// ── Provenance keys — on EVERY span (FR-019, NFR-005) ─────────────────────────
export const ProvenanceKeys = z.object({
  intent: z.object({ name: z.string(), params: z.record(z.string()).optional() }),
  groundingSnapshot: z.string(),
  dataVersion: z.string(),     // ever.data@vNNN
  modelVersion: z.string(),
  kitVersion: z.string(),      // kit@vNN
  seed: z.string(),
  tier: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  cache: z.enum(["hit-exact", "hit-semantic", "miss"]),
});
export type ProvenanceKeys = z.infer<typeof ProvenanceKeys>;

// ── Spans (FR-018) ───────────────────────────────────────────────────────────
export const StructuralSpanName = z.enum([
  "http.request", "route.resolve", "cache.lookup", "ground.snapshot",
  "agent.generate", "project.html", "eval.sample", "cache.write",
]);

export const Span = z.object({
  name: z.union([StructuralSpanName, z.string()]),
  durationMs: z.number().nonnegative(),
  provenance: ProvenanceKeys,                 // carried on every span
  attributes: z.record(z.union([z.string(), z.number()])),  // ever.tier, ever.cache, ever.cost_usd, ever.route
});

export const AgentSubtree = z.object({        // contributed by AgentProvider (AI SDK + Gateway) — §76.2
  promptTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  provider: z.string(),
  model: z.string(),
  fallbackHops: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  constrainBackend: z.string().optional(),    // e.g. "xgrammar" (local tier only)
});

export const GenerationTrace = z.object({
  traceId: z.string(),
  route: z.string(),
  spans: z.array(Span),
  agent: AgentSubtree,                        // correlated WITHIN the same trace
  totalMs: z.number().nonnegative(),
});
export type GenerationTrace = z.infer<typeof GenerationTrace>;

// ── Operator signals (FR-021/023) ────────────────────────────────────────────
export const CostPerRoute = z.object({        // §76.3 — live descending grouping
  route: z.string(),
  usdPer1k: z.number().nonnegative(),
  band: z.string(),                           // Table-7 band; ">= $1-4" is a SIGNAL, not a failure
});

export const OperatorSignals = z.object({
  tierMix: z.object({ tier0_1: z.number(), tier2: z.number(), tier3: z.number() }), // healthy >=90% at 0/1
  cacheHitRate: z.number().min(0).max(1),     // exact + semantic (healthy 90-98%)
  perRouteFaithfulness: z.array(z.object({ route: z.string(), p50: z.number(), min: z.number() })),
  costPerRoute: z.array(CostPerRoute),        // descending
});
export type OperatorSignals = z.infer<typeof OperatorSignals>;

// ── Anomaly alerts (FR-022) ──────────────────────────────────────────────────
export const AnomalyAlert = z.object({
  kind: z.enum(["tier3-spike", "eval-score-drop", "injection-pattern-match"]),
  route: z.string().optional(),
  observed: z.number(),
  baseline: z.number(),
  firedAt: z.string(),                        // ISO — "before users are affected"
});
export type AnomalyAlert = z.infer<typeof AnomalyAlert>;

/**
 * The contribution interface. Registered by the kernel as a §37 cross-cutting
 * contribution. `configured` reflects whether an exporter/provider is wired; when
 * false, `record`/`export` are no-ops so the render path never breaks (FR-020).
 */
export interface ObservabilityContribution {
  readonly configured: boolean;

  /** Start/finish spans on the served request; attaches provenance to each (FR-018/019). */
  record(trace: GenerationTrace): void;

  /** Derive the four operator signals from accumulated traces + per-route faithfulness (FR-021/023). */
  signals(): OperatorSignals;

  /** Emit anomaly alerts on spikes vs baseline (FR-022). */
  anomalies(signals: OperatorSignals): AnomalyAlert[];

  /**
   * Replay recipe (NFR-005): given a trace's provenance keys, the same triple
   * reproduces the exact response offline (feature-013 rollback rests on the same keys).
   */
  replayRecipe(trace: GenerationTrace): ProvenanceKeys;
}

/** INVARIANT: a no-op (unconfigured) contribution MUST NOT throw on any method. */
export const ABSENCE_DOES_NOT_BREAK_RENDER = true as const;
