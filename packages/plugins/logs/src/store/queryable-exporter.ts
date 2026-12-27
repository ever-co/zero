/**
 * @ever-zero/plugin-logs — the QUERYABLE exporter seam (050 FR-014/FR-024; design §76.2).
 *
 * `QueryableSpanExporter` is the existing token-selected `SpanExporter` (the narrow
 * `export(trace)` slice the render path emits through — mirror of apps/e2e/src/otel/
 * contribution.ts) WIDENED with `query(filter)`, so a PERSISTENT log store drops in behind the
 * SAME `ever.yml` `observability.exporter` seam as the in-memory/OTLP exporters. ADDITIVE
 * (NFR-010): `export` is unchanged and every existing exporter stays a valid `SpanExporter`; only
 * `query` is added. One object is the store's write + read side — it RECEIVES traces (`export`)
 * and ANSWERS the `LogsProvider` (`query`).
 *
 * Also here: the pure flattener that lifts an exported structural trace (`GenerationTrace`-shaped,
 * read STRUCTURALLY — no @ever-zero/e2e dependency) into `LogEntry[]`, one entry per span, with the
 * replay recipe (`ProvenanceKeys`) carried when the span's provenance validates (NFR-002).
 */

import { primitiveAttributes, normalizeLogDegradation } from '@ever-zero/core';
import type { LogEntry, LogQuery, LogRenderTier, ProvenanceKeys } from '@ever-zero/core';

/**
 * The narrow exporter seam the render path emits through (mirror of the e2e `SpanExporter`; the
 * trace is opaque here — this package reads it structurally, never importing the eval harness).
 */
export interface SpanExporter {
  /** Export one correlated trace (structural spans + agent subtree). */
  export(trace: unknown): void;
}

/**
 * The persistent, QUERYABLE span exporter — the log STORE behind the `otel:log-store` token
 * (FR-014). `query` MUST be read-only, newest-first, and MUST return `[]` for no matches
 * (FR-011 invariant I1 — an empty result is a usable state, never an error).
 */
export interface QueryableSpanExporter extends SpanExporter {
  query(filter: LogQuery): Promise<readonly LogEntry[]>;
}

/** Numeric provenance tier (0..3) → the RenderTrace tier string (Principle 4's ladder). */
const TIER_BY_NUMBER: readonly LogRenderTier[] = ['static', 'cached', 'template-fill', 'synthesis'];

/** Structurally validate a span's provenance as the reused `ProvenanceKeys` replay recipe. */
function asProvenanceKeys(value: unknown): ProvenanceKeys | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const p = value as Record<string, unknown>;
  const intent = p['intent'] as Record<string, unknown> | undefined;
  if (
    intent === undefined ||
    typeof intent !== 'object' ||
    typeof (intent as { name?: unknown }).name !== 'string'
  ) {
    return undefined;
  }
  if (typeof p['dataVersion'] !== 'string') return undefined;
  if (typeof p['modelVersion'] !== 'string') return undefined;
  if (typeof p['kitVersion'] !== 'string') return undefined;
  if (typeof p['seed'] !== 'string') return undefined;
  if (typeof p['groundingSnapshot'] !== 'string') return undefined;
  if (![0, 1, 2, 3].includes(p['tier'] as number)) return undefined;
  if (!['hit-exact', 'hit-semantic', 'miss'].includes(p['cache'] as string)) return undefined;
  return p as unknown as ProvenanceKeys;
}

/** The `ever.degraded` span attribute (comma-separated kinds) as a `degradation` field, if any. */
function degradationOf(
  attrs: Readonly<Record<string, string | number | boolean>> | undefined,
): { degradation?: ReadonlyArray<{ readonly kind: string; readonly detail?: string }> } {
  const raw = attrs?.['ever.degraded'];
  if (typeof raw !== 'string') return {};
  const degradation = normalizeLogDegradation(raw.split(','));
  return degradation !== undefined ? { degradation } : {};
}

/**
 * Flatten one exported structural trace into `LogEntry[]` — one entry per span (the exporter's
 * lift, FR-008/FR-014). READ STRUCTURALLY + TOTAL: a trace/span missing a field degrades to the
 * conservative default (`level: 'info'`, `source: 'runtime'`, empty route) rather than throwing —
 * an observability write must never fail the render path (NFR-005). The span's provenance rides
 * as the `replay` recipe when it validates (NFR-002); attribute values are primitives only (FR-009).
 */
export function logEntriesFromTrace(trace: unknown, now: () => string = () => new Date().toISOString()): LogEntry[] {
  if (trace === null || typeof trace !== 'object') return [];
  const t = trace as Record<string, unknown>;
  const traceId = typeof t['traceId'] === 'string' ? t['traceId'] : '';
  const spans = Array.isArray(t['spans']) ? (t['spans'] as unknown[]) : [];
  const entries: LogEntry[] = [];
  for (const raw of spans) {
    if (raw === null || typeof raw !== 'object') continue;
    const span = raw as Record<string, unknown>;
    const replay = asProvenanceKeys(span['provenance']);
    const attrs = primitiveAttributes(span['attributes']);
    const route = typeof attrs?.['ever.route'] === 'string' ? (attrs['ever.route'] as string) : '';
    const tier: LogRenderTier = replay !== undefined ? TIER_BY_NUMBER[replay.tier]! : 'static';
    const seedNum = replay !== undefined ? Number(replay.seed) : 0;
    entries.push({
      requestId: traceId,
      route,
      tier,
      cacheHit: replay !== undefined ? replay.cache !== 'miss' : false,
      provenance: {
        model: replay?.modelVersion ?? '',
        version: replay?.dataVersion ?? '',
        seed: Number.isFinite(seedNum) ? seedNum : 0,
      },
      timestamp: now(),
      level: 'info',
      source: 'runtime',
      ...(typeof span['name'] === 'string' ? { message: span['name'] as string } : {}),
      ...(replay !== undefined ? { replay } : {}),
      ...(attrs !== undefined ? { attributes: attrs } : {}),
      // 050 FR-028: the runtime carries the answer's degradation on every span as `ever.degraded`.
      ...degradationOf(attrs),
    });
  }
  return entries;
}
