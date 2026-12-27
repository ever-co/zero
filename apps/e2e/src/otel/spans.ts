/**
 * @ever-zero/e2e — structural render-pipeline spans + the correlated agent subtree (FR-018).
 *
 * Mirrors `contracts/observability.contract.ts`. One served request is ONE {@link GenerationTrace}:
 * the structural spans (`route.resolve`, `cache.lookup`, `ground.snapshot`, `project.html`,
 * `eval.sample`, `cache.write`) and the `agent.generate` subtree (token counts, provider, fallback
 * hops, cost — §76.2) are correlated within the SAME trace, every span carrying provenance keys.
 */

import { z } from "zod";

import { ProvenanceKeys } from "./provenance.js";

/** The fixed structural span names the render pipeline emits (§76.2). */
export const StructuralSpanName = z.enum([
  "http.request",
  "route.resolve",
  "cache.lookup",
  "ground.snapshot",
  "agent.generate",
  "project.html",
  "eval.sample",
  "cache.write",
]);
export type StructuralSpanName = z.infer<typeof StructuralSpanName>;

/** One span: name, duration, the provenance it carries, and free-form attributes. */
export const Span = z.object({
  name: z.union([StructuralSpanName, z.string()]),
  durationMs: z.number().nonnegative(),
  provenance: ProvenanceKeys, // carried on EVERY span (FR-019)
  attributes: z.record(z.string(), z.union([z.string(), z.number()])), // ever.tier, ever.cache, ever.cost_usd, ever.route
});
export type Span = z.infer<typeof Span>;

/** The agent subtree contributed by the AgentProvider (AI SDK + Gateway) — §76.2. */
export const AgentSubtree = z.object({
  promptTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  provider: z.string(),
  model: z.string(),
  fallbackHops: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  constrainBackend: z.string().optional(), // e.g. "xgrammar" (local tier only)
});
export type AgentSubtree = z.infer<typeof AgentSubtree>;

/** One served request, correlated end-to-end (FR-018). */
export const GenerationTrace = z.object({
  traceId: z.string(),
  route: z.string(),
  spans: z.array(Span),
  agent: AgentSubtree, // correlated WITHIN the same trace
  totalMs: z.number().nonnegative(),
});
export type GenerationTrace = z.infer<typeof GenerationTrace>;

/**
 * Assert a trace is well-correlated: it carries an `agent.generate` structural span AND the agent
 * subtree, and every span shares the same provenance triple (intent/dataVersion/seed). Used by the
 * trace-replay invariant (FR-018, NFR-005).
 */
export function isCorrelated(trace: GenerationTrace): boolean {
  return correlationIssues(trace).length === 0;
}

/**
 * The reasons a trace FAILS the correlation invariant, in stable order — empty ⇒ well-correlated
 * (so `isCorrelated(t) === (correlationIssues(t).length === 0)`). Returning the specific reasons makes
 * a mis-instrumented pipeline debuggable (which span broke the shared triple) rather than a bare
 * boolean. Used by the trace-replay invariant tooling (FR-018, NFR-005).
 */
export function correlationIssues(trace: GenerationTrace): string[] {
  const issues: string[] = [];
  if (trace.spans.length === 0) {
    issues.push("trace has no spans");
    return issues; // nothing else is checkable without a first span
  }
  if (!trace.spans.some((s) => s.name === "agent.generate")) {
    issues.push("missing the `agent.generate` structural span");
  }
  const first = trace.spans[0]!.provenance;
  for (const [i, s] of trace.spans.entries()) {
    if (s.provenance.intent.name !== first.intent.name) {
      issues.push(`span[${i}] intent.name differs from span[0]`);
    }
    if (s.provenance.dataVersion !== first.dataVersion) {
      issues.push(`span[${i}] dataVersion differs from span[0]`);
    }
    if (s.provenance.seed !== first.seed) {
      issues.push(`span[${i}] seed differs from span[0]`);
    }
  }
  return issues;
}
