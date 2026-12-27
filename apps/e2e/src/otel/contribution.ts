/**
 * @ever-zero/e2e — the OpenTelemetry observability contribution (FR-018..023, NFR-005/007).
 *
 * A swappable §37 contribution (Appendix L.4): vendor-neutral OTel traces/metrics. The exporter is
 * selected by TOKEN, never hard-wired (P8/P9). When no provider is configured the contribution is a
 * NO-OP and the render path + both harnesses keep working (FR-020) — `record`/`signals`/`anomalies`/
 * `replayRecipe` MUST NOT throw in that state (ABSENCE_DOES_NOT_BREAK_RENDER).
 *
 * NOTE on the name: `@ever-zero/plugin` already exports an `ObservabilityContribution` for the simple
 * `{ name, emit }` accumulator on `ObservabilityPoint`. THIS interface is the richer §76 surface
 * from `contracts/observability.contract.ts`; we name it `OtelObservability` to avoid the clash and
 * adapt it onto the plugin's accumulator in `../plugin.ts`.
 */

import {
  detectAnomalies,
  type AnomalyAlert,
  type AnomalyBaseline,
} from "./anomaly.js";
import {
  selectSpanExporter,
  type SelectExporterOptions,
} from "./exporter.js";
import { ProvenanceKeys } from "./provenance.js";
import {
  deriveSignals,
  type OperatorSignals,
  type PerRouteFaithfulness,
} from "./signals.js";
import type { GenerationTrace } from "./spans.js";

/**
 * A span exporter selected by token (P8/P9). Kept to the narrow `export(trace)` slice the render
 * path needs; the concrete OTLP/console exporter is wired behind this seam.
 */
export interface SpanExporter {
  /** Export one correlated trace (structural spans + agent subtree). */
  export(trace: GenerationTrace): void;
}

/** Options for constructing the contribution. */
export interface OtelOptions {
  /**
   * An explicit exporter behind the {@link SpanExporter} seam. Takes PRECEDENCE over
   * {@link OtelOptions.exporterToken} (an injected instance always wins). ABSENT (and no token) ⇒ the
   * contribution is a no-op (FR-020).
   */
  readonly exporter?: SpanExporter;
  /**
   * The `ever.yml` `observability.exporter` token, resolved to a concrete exporter via
   * {@link selectSpanExporter} (M7 — the exporter is chosen by TOKEN, never hard-wired; P8/P9). E.g.
   * `"otel:in-memory"` selects the shipped deterministic exporter; `"none"`/absent ⇒ no-op (FR-020).
   * Ignored when {@link OtelOptions.exporter} is supplied. An unknown token (or `otel:otlp` with no
   * injected factory) throws from {@link selectSpanExporter} so an `ever.yml` typo fails loudly.
   */
  readonly exporterToken?: string;
  /**
   * Wiring passed to {@link selectSpanExporter} when resolving {@link OtelOptions.exporterToken} —
   * e.g. flattening overrides for the in-memory exporter, or an injected `otlp` factory for a host
   * that has installed the OTLP/HTTP exporter dependency.
   */
  readonly exporterOptions?: SelectExporterOptions;
  /** Anomaly baseline overrides (§76.2 defaults otherwise). */
  readonly baseline?: AnomalyBaseline;
  /** Clock injection for deterministic alert timestamps in tests. */
  readonly now?: () => string;
}

/**
 * The richer observability surface (contracts/observability.contract.ts `ObservabilityContribution`).
 * `configured` reflects whether an exporter is wired; when false every method is a no-op.
 */
export interface OtelObservability {
  readonly configured: boolean;
  /** Record a served request's trace; attaches provenance to each span (FR-018/019). No-op if unconfigured. */
  record(trace: GenerationTrace): void;
  /** Derive the four operator signals from accumulated traces + per-route faithfulness (FR-021/023). */
  signals(perRouteFaithfulness?: PerRouteFaithfulness[]): OperatorSignals;
  /** Emit anomaly alerts on spikes vs baseline (FR-022). */
  anomalies(signals: OperatorSignals): AnomalyAlert[];
  /** Replay recipe (NFR-005): a trace's provenance keys reproduce the response offline. */
  replayRecipe(trace: GenerationTrace): ProvenanceKeys;
  /**
   * A read-only snapshot of the traces accumulated for signal derivation (a fresh array; mutating it
   * never affects the contribution). Always `[]` when unconfigured (nothing is recorded). Useful for
   * tests/operators to inspect what has been recorded this window without exposing the internal store.
   */
  recordedTraces(): readonly GenerationTrace[];
}

/**
 * Build the OTel observability contribution. With no exporter (neither an explicit `exporter` nor an
 * `exporterToken` that resolves to one) it is a NO-OP: `record` accumulates nothing to export and
 * never throws, so an unconfigured deployment renders exactly as before (FR-020). With an exporter it
 * accumulates traces in memory for signal derivation and forwards each to the exporter.
 *
 * M7 (REALIZED): the exporter is selected by the `ever.yml` `observability.exporter` TOKEN, never
 * hard-wired (P8/P9). Pass `exporterToken: "otel:in-memory"` to wire the shipped, deterministic,
 * creds-free {@link InMemorySpanExporter} behind the `SpanExporter` seam; `"none"`/absent stays a
 * no-op. An explicit `exporter` still takes precedence (e.g. a host injecting an OTLP/HTTP exporter
 * once that dependency is installed — `"otel:otlp"` is selectable via an injected factory in
 * `exporterOptions.otlp`). Resolution happens HERE, off the render path, so a missing/absent exporter
 * can never break render (P9, FR-020, ABSENCE_DOES_NOT_BREAK_RENDER).
 */
export function createOtelObservability(
  options: OtelOptions = {},
): OtelObservability {
  const { exporter: explicitExporter, exporterToken, exporterOptions, baseline, now } = options;
  // M7: an explicit exporter wins; otherwise resolve the `ever.yml` token to a concrete exporter.
  // `selectSpanExporter` returns `undefined` for "none"/absent (the no-op path) and throws on an
  // unknown token or an un-wired `otel:otlp` — an `ever.yml` misconfiguration fails loudly, by design.
  const exporter =
    explicitExporter ?? selectSpanExporter(exporterToken, exporterOptions);
  const configured = exporter !== undefined;
  const recorded: GenerationTrace[] = [];

  return {
    configured,

    record(trace: GenerationTrace): void {
      if (!configured) return; // no-op when unconfigured (FR-020)
      recorded.push(trace);
      // `exporter` is defined whenever `configured` is true.
      exporter!.export(trace);
    },

    signals(perRouteFaithfulness: PerRouteFaithfulness[] = []): OperatorSignals {
      // Safe even unconfigured: with no recorded traces this yields zeroed signals, never throws.
      return deriveSignals(recorded, perRouteFaithfulness);
    },

    anomalies(signals: OperatorSignals): AnomalyAlert[] {
      // Pure over the passed signals; never throws regardless of `configured`.
      return detectAnomalies(
        signals,
        baseline,
        now ?? (() => new Date().toISOString()),
      );
    },

    replayRecipe(trace: GenerationTrace): ProvenanceKeys {
      // The replay recipe is the provenance of the request's first span (every span shares the
      // triple). Validated through the schema so a malformed trace fails loudly, not silently.
      const first = trace.spans[0];
      if (!first) {
        // An empty trace cannot replay; surface the provenance-less state explicitly rather than
        // fabricating keys. Callers (rollback, feature-013) MUST handle a non-replayable trace.
        throw new Error(
          `trace ${trace.traceId} has no spans; there is no replay recipe (NFR-005).`,
        );
      }
      return ProvenanceKeys.parse(first.provenance);
    },

    recordedTraces(): readonly GenerationTrace[] {
      // Defensive copy so callers cannot mutate the accumulation that feeds `signals`.
      return [...recorded];
    },
  };
}

/** INVARIANT: an unconfigured contribution MUST NOT throw on any method. Re-exported for tests. */
export const ABSENCE_DOES_NOT_BREAK_RENDER = true as const;
