/**
 * The STRUCTURAL generation trace (§76.2, FR-018/019/021) — the per-stage span tree a served request
 * emits for the OTel observability hook.
 *
 * This is the SECOND trace shape the runtime can produce, distinct from the FLAT replay trace
 * (`trace.ts` — intent/snapshot/versions/seed/tier/cacheHit/audience, written every request via the
 * `trace:written` hook). The flat trace is the REPLAY RECIPE; THIS one is the OTel span tree
 * (`route.resolve` / `cache.lookup` / `ground.snapshot` / `agent.generate` / `project.html` /
 * `eval.sample` / `cache.write`) plus the correlated `agent.generate` subtree (tokens/provider/cost/
 * fallback hops). The two never met before: the runtime never built the structural spans and never
 * called the OTel `record()`. This module builds them and a SEAM (`onGenerationTrace`) lets a host
 * (the `@ever-zero/e2e` plugin) forward the trace to `otel.record(trace)`.
 *
 * CREDS-FREE + ABSENCE_DOES_NOT_BREAK_RENDER: the seam defaults to a no-op; building the trace is a
 * pure transform of values the persist stage already has; the agent subtree is filled from the
 * offline provider's deterministic metadata (0 cost, provider "offline") on the creds-free path and
 * from the live AI-SDK adapter's real usage when one is present. The structural shape mirrors the
 * `apps/e2e/src/otel/spans.ts` Zod `GenerationTrace` so the plugin validates + records it directly.
 */

import type {
  Audience,
  CacheHit,
  GroundingSnapshot,
  Intent,
  RenderTier,
} from "../types.js";

/** The render-tier literal carried on each span's provenance (0 prebake … 3 synthesis). */
export type StructuralRenderTier = 0 | 1 | 2 | 3;

/** Cache outcome on the span provenance — mirrors the OTel `CacheOutcome` enum. */
export type StructuralCacheOutcome = "hit-exact" | "hit-semantic" | "miss";

/**
 * The provenance keys carried on EVERY structural span (the replay recipe; FR-019, NFR-005). Mirrors
 * `apps/e2e/src/otel/provenance.ts` `ProvenanceKeys` field-for-field so the plugin can Zod-parse it.
 */
export interface StructuralProvenanceKeys {
  intent: { name: string; params?: Record<string, string> };
  groundingSnapshot: string;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
  seed: string;
  tier: StructuralRenderTier;
  cache: StructuralCacheOutcome;
}

/** One structural span: name, duration, the provenance it carries, and free-form attributes. */
export interface StructuralSpan {
  name: string;
  durationMs: number;
  provenance: StructuralProvenanceKeys;
  attributes: Record<string, string | number>;
}

/** The agent subtree (token counts, provider, fallback hops, cost) correlated within the trace. */
export interface StructuralAgentSubtree {
  promptTokens: number;
  outputTokens: number;
  provider: string;
  model: string;
  fallbackHops: number;
  costUsd: number;
  constrainBackend?: string;
}

/** One served request as a correlated structural trace (FR-018). */
export interface StructuralGenerationTrace {
  traceId: string;
  route: string;
  spans: StructuralSpan[];
  agent: StructuralAgentSubtree;
  totalMs: number;
}

/**
 * The structural-trace seam: a host-supplied sink that receives one {@link StructuralGenerationTrace}
 * per served request. DEFAULT = a no-op (the runtime renders exactly as before; FR-020). The
 * `@ever-zero/e2e` plugin supplies a sink that Zod-validates the trace and calls `otel.record(trace)`.
 *
 * It MUST NOT throw into the render path — a misbehaving sink can never break the response
 * (ABSENCE_DOES_NOT_BREAK_RENDER). The persist stage invokes it defensively (try/catch + swallow).
 */
export type GenerationTraceSink = (trace: StructuralGenerationTrace) => void;

/** A no-op sink — the default when no observability host wires one (FR-020). */
export const NOOP_GENERATION_TRACE_SINK: GenerationTraceSink = () => {};

/** The OTel structural-span names the render pipeline maps its stages onto (§76.2). */
export const STRUCTURAL_SPAN_NAMES = {
  route: "route.resolve",
  cache: "cache.lookup",
  ground: "ground.snapshot",
  agent: "agent.generate",
  project: "project.html",
  evalSample: "eval.sample",
  cacheWrite: "cache.write",
} as const;

/** Map the runtime's numeric {@link CacheHit} layer to the structural cache outcome. */
function cacheOutcome(cacheHit: CacheHit): StructuralCacheOutcome {
  // L1 is an exact hit; L2 is the semantic layer; a miss forced inference (§76.2).
  return cacheHit === "l1" ? "hit-exact" : cacheHit === "l2" ? "hit-semantic" : "miss";
}

/** The metered agent usage the AgentProvider/tier reported, when any (else the offline defaults). */
export interface AgentUsage {
  promptTokens?: number;
  outputTokens?: number;
  provider?: string;
  model?: string;
  fallbackHops?: number;
  costUsd?: number;
  constrainBackend?: string;
}

/** The inputs the persist stage assembles into a structural trace (everything it already has). */
export interface StructuralTraceInputs {
  route: string;
  intent: Intent;
  snapshot: GroundingSnapshot;
  modelVersion: string;
  kitVersion: string;
  seed: number;
  tier: RenderTier;
  cacheHit: CacheHit;
  audience: Audience;
  /** Wall-clock generation cost in ms (0 on a hit) — the `agent.generate` span duration. */
  generationCostMs: number;
  /** Metered USD cost when reported by the agent/tier — the `ever.cost_usd` attribute. */
  generationCostUsd?: number;
  /** Reported agent usage; absent ⇒ the deterministic offline subtree (0 cost, provider "offline"). */
  agentUsage?: AgentUsage;
  /**
   * How the answer was degraded (050 FR-028) — carried on every span as `ever.degraded`
   * (comma-separated) so a logs exporter can stamp `LogEntry.degradation`. Absent ⇒ no attribute.
   */
  degradation?: readonly string[];
  /** A stable trace id (e.g. the dataVersion + seed); generated when absent. */
  traceId?: string;
  /** Injected clock for deterministic span durations in tests; defaults to `Date.now`. */
  now?: () => number;
}

/**
 * Build the provenance triple every span shares (intent name + params, the three versions, seed,
 * tier, cache outcome, grounding snapshot ref). One object reused across spans so the correlation
 * invariant (`isCorrelated`) holds by construction (every span shares the same triple).
 */
function buildProvenance(inputs: StructuralTraceInputs): StructuralProvenanceKeys {
  const params = inputs.intent.filters;
  const provenance: StructuralProvenanceKeys = {
    intent: {
      name: inputs.intent.collection ?? inputs.route,
      ...(params && Object.keys(params).length > 0 ? { params } : {}),
    },
    // A stable ref to the grounding snapshot: its data version (the content hash over the sources).
    groundingSnapshot: inputs.snapshot.dataVersion,
    dataVersion: inputs.snapshot.dataVersion,
    modelVersion: inputs.modelVersion,
    kitVersion: inputs.kitVersion,
    seed: String(inputs.seed),
    tier: inputs.tier as StructuralRenderTier,
    cache: cacheOutcome(inputs.cacheHit),
  };
  return provenance;
}

/**
 * Build the correlated STRUCTURAL trace for one served request (§76.2, FR-018). Produces the fixed
 * structural spans — `route.resolve`, `cache.lookup`, `ground.snapshot`, `agent.generate`,
 * `project.html`, `eval.sample`, `cache.write` — each carrying the SAME provenance triple (so the
 * trace is correlated), plus the `agent.generate` subtree (tokens/provider/cost/fallback hops).
 *
 * Durations: the cheap deterministic stages get small fixed costs; `agent.generate` gets the real
 * `generationCostMs` (0 on a hit, so a cached serve shows a zero-cost agent span — correct). On a
 * cache HIT there is no fresh generation, so the agent subtree is the offline/zero subtree unless a
 * tier reported usage. The cache-write span is present only on a miss (a hit writes nothing).
 *
 * Pure + deterministic given fixed inputs + clock: the same request yields the same trace
 * (golden-snapshot friendly, Principle 3).
 */
export function buildStructuralTrace(inputs: StructuralTraceInputs): StructuralGenerationTrace {
  const provenance = buildProvenance(inputs);
  const isHit = inputs.cacheHit !== "miss";
  const costUsd = inputs.generationCostUsd ?? inputs.agentUsage?.costUsd ?? 0;

  // Shared attributes every span clusters under (so a backend groups by route/tier/cache).
  const base: Record<string, string | number> = {
    "ever.route": inputs.route,
    "ever.tier": inputs.tier,
    "ever.cache": provenance.cache,
    ...(inputs.degradation !== undefined && inputs.degradation.length > 0
      ? { "ever.degraded": inputs.degradation.join(",") }
      : {}),
  };

  const spans: StructuralSpan[] = [
    { name: STRUCTURAL_SPAN_NAMES.route, durationMs: 1, provenance, attributes: { ...base } },
    { name: STRUCTURAL_SPAN_NAMES.cache, durationMs: 1, provenance, attributes: { ...base } },
    { name: STRUCTURAL_SPAN_NAMES.ground, durationMs: 1, provenance, attributes: { ...base } },
    {
      // The ONE model span — its duration is the real generation cost; cost surfaced as an attribute.
      name: STRUCTURAL_SPAN_NAMES.agent,
      durationMs: Math.max(0, inputs.generationCostMs),
      provenance,
      attributes: { ...base, "ever.cost_usd": costUsd },
    },
    { name: STRUCTURAL_SPAN_NAMES.project, durationMs: 1, provenance, attributes: { ...base } },
    { name: STRUCTURAL_SPAN_NAMES.evalSample, durationMs: 0, provenance, attributes: { ...base } },
  ];
  // The cache-write span exists only on a MISS (a hit writes nothing back, §10).
  if (!isHit) {
    spans.push({
      name: STRUCTURAL_SPAN_NAMES.cacheWrite,
      durationMs: 1,
      provenance,
      attributes: { ...base },
    });
  }

  const agent: StructuralAgentSubtree = {
    promptTokens: inputs.agentUsage?.promptTokens ?? 0,
    outputTokens: inputs.agentUsage?.outputTokens ?? 0,
    // The deterministic offline path reports no provider/model → "offline"/"offline" (0 cost).
    provider: inputs.agentUsage?.provider ?? "offline",
    model: inputs.agentUsage?.model ?? "offline",
    fallbackHops: inputs.agentUsage?.fallbackHops ?? 0,
    costUsd,
    ...(inputs.agentUsage?.constrainBackend
      ? { constrainBackend: inputs.agentUsage.constrainBackend }
      : {}),
  };

  const totalMs = spans.reduce((sum, s) => sum + s.durationMs, 0);

  return {
    // A stable id keyed by the replay triple so the same request reproduces the same trace id.
    traceId: inputs.traceId ?? `${inputs.snapshot.dataVersion}:${inputs.seed}`,
    route: inputs.route,
    spans,
    agent,
    totalMs,
  };
}
