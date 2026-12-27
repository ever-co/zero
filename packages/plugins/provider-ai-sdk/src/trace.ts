/**
 * @ever-zero/provider-ai-sdk · trace.ts — the `agent.generate` OTel subtree (FR-012, §72.2,
 * contracts/trace.contract.ts).
 *
 * The render pipeline contributes the STRUCTURAL spans (route/ground/project/cache/eval); the
 * AgentProvider contributes the `agent.generate` subtree, which the AI SDK + AI Gateway emit
 * natively (provider, model, fallback hops, token counts, cost). This module pins the attribute
 * names and NESTS the subtree under the active pipeline trace so the two compose into one trace =
 * one replay recipe (§72.2).
 *
 * To stay runtime-agnostic and vendor-light, the adapter does not hard-depend on
 * `@opentelemetry/api`; it records against a small structural `SpanSink` the pipeline/host backs
 * with its real tracer (the AI SDK already emits OTel — the host wires `experimental_telemetry`).
 * A no-op sink is the default so the adapter runs without a tracer present.
 *
 * C3 (spec Clarification 3 — RESOLVED): only `cost.usd` is MANDATED at MVP; the token metrics are
 *   RECORDED WHEN REPORTED, asserted only for cost. The token set the reader surfaces is now the
 *   COMPLETE `LanguageModelUsage` shape the installed `ai@6` exposes (§72.2): prompt/output/total
 *   tokens plus the cache (read + write) and reasoning detail counts. Every token key stays optional
 *   so a gateway that omits a field simply omits the attribute — no field is ever invented.
 */

import { defaultAgentSpanOpener } from "./otlp-span.js";

/** The `agent.generate` attribute bag (contracts/trace.contract.ts). */
export interface AgentGenerateAttributes {
  "gateway.provider": string;
  "gateway.model": string;
  /** Failover hops; 0 when the primary served. */
  "gateway.fallback": number;
  /** The turn's cost in USD, AT COST — every billed call, no markup (cost.ts) — REQUIRED (FR-012). */
  "cost.usd": number;
  /** §72.2 shows these; per C3 they are RECORDED-WHEN-REPORTED (not mandated). Optional throughout. */
  "prompt.tokens"?: number;
  "output.tokens"?: number;
  /** Total tokens for the turn (v6 `usage.totalTokens`); recorded additively when reported. */
  "total.tokens"?: number;
  /** Cached input tokens read (v6 `usage.inputTokenDetails.cacheReadTokens`); when reported. */
  "cache.read.tokens"?: number;
  /** Cached input tokens written (v6 `usage.inputTokenDetails.cacheWriteTokens`); when reported. */
  "cache.write.tokens"?: number;
  /** Reasoning/thinking output tokens (v6 `usage.outputTokenDetails.reasoningTokens`); when reported. */
  "reasoning.tokens"?: number;
}

/** Shared provenance keys carried with the pipeline spans so the trace is a replay recipe. */
export interface AgentGenerateContext {
  "ever.data_version": string;
  "ever.kit_version": string;
  "ever.seed"?: string;
  "ever.tier": 2 | 3;
  /**
   * The 041 instruction-layer preamble's stable `contentHash` (when an instruction layer was folded
   * into this turn's prompt; FR-007/FR-008/FR-014). Present ONLY when a non-empty preamble was applied,
   * so a greenfield turn with no instruction file carries no attribute (zero-cost, FR-010). Lets the
   * trace prove WHICH committed instruction set shaped the served render — `git diff`-grade provenance.
   */
  "ever.instructions_hash"?: string;
}

/** Span events: the loop + validation boundary as observable events. */
export type AgentGenerateEvent =
  | { name: "tool.call"; tool: string }
  | { name: "tool.result"; tool: string }
  | { name: "validate"; ok: boolean }
  | { name: "repair"; attempt: number; ok: boolean };

/**
 * The minimal structural sink the adapter records against. The host backs this with its real OTel
 * tracer (nesting under `req.trace`); the default is a no-op. Mirrors the OTel span surface the
 * adapter needs without importing the vendor package (keeps the adapter dependency-light, §43).
 */
export interface SpanSink {
  setAttributes(attrs: Partial<AgentGenerateAttributes & AgentGenerateContext>): void;
  addEvent(event: AgentGenerateEvent): void;
  /** Mark the subtree failed (carries the surfaced AgentError code). */
  recordError(code: string, message: string): void;
  end(): void;
}

/** A no-op sink — used when no tracer is wired (the adapter still runs). */
export const NOOP_SPAN: SpanSink = {
  setAttributes() {},
  addEvent() {},
  recordError() {},
  end() {},
};

/**
 * Open the `agent.generate` span under the active pipeline trace. `start` is supplied by the host
 * (it owns the real tracer + the active OTel context from `req.trace`). When absent, the span goes
 * to the OTLP collector the environment names (`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`; otlp-span.ts:
 * how a hosted console meters `cost.usd`), else to the no-op sink. The returned sink is the seam every
 * internal module reports through.
 */
export function startAgentSpan(
  context: AgentGenerateContext,
  start?: (name: "agent.generate", context: AgentGenerateContext) => SpanSink,
): SpanSink {
  const open = start ?? defaultAgentSpanOpener();
  if (!open) return NOOP_SPAN;
  const span = open("agent.generate", context);
  span.setAttributes(context);
  return span;
}
