/**
 * Contract: the `agent.generate` OpenTelemetry subtree this adapter contributes.
 *
 * The render pipeline contributes the STRUCTURAL spans (route.resolve, cache.lookup,
 * ground.snapshot, project.html, eval.sample, cache.write); the AgentProvider contributes
 * the `agent.generate` subtree, which the AI SDK and AI Gateway instrument NATIVELY
 * (token counts, provider, fallback hops, cost) — §72.2 trace listing. This contract pins
 * the attribute names the adapter surfaces so the two compose into one trace = one replay
 * recipe (§72.2). Appendix L.4 Table 37: OpenTelemetry is the decided default. FR-012.
 *
 * CREDS-FREE OFFLINE PATH (IMPLEMENTED — FR-024…FR-027, NFR-013): the deterministic `OfflineAgent`
 * (src/offline.ts) records this SAME `agent.generate` span against the SAME structural `SpanSink`,
 * with `gateway.provider = "offline"`, `gateway.fallback = 0`, `cost.usd = 0`, and `gateway.model =
 * "<vendor>/<name> (offline)"` so a dev/offline run is unmistakable in a trace. It emits the
 * `validate`/`repair` events from the shared validate-or-repair boundary; no tokens/cost are reported
 * (no model is called). The attribute/event names below are unchanged — this is an additive, distinctly
 * labelled provider value, not a new contract.
 */

/** Standard OTel attribute bag for the agent.generate span. */
export interface AgentGenerateAttributes {
  /** Routed provider (e.g. "anthropic"). §72.2: gateway.provider=anthropic */
  "gateway.provider": string;
  /** Routed model string. §72.2: model=claude-… */
  "gateway.model": string;
  /** Failover hops; 0 when the primary served. §72.2: (fallback=0) */
  "gateway.fallback": number;
  /**
   * The turn's cost in USD, AT COST — every billed call (tool-loop steps + repairs), no markup; as
   * the provider reports it (0 when it reports no price). §72.2: cost.usd=0.0019 — REQUIRED (FR-012).
   */
  "cost.usd": number;

  /**
   * §72.2 shows prompt.tokens / output.tokens in the example trace.
   * [NEEDS CLARIFICATION: are token counts (and latency) MANDATED at MVP, or is cost the
   *  only required agent-contributed metric? — spec Clarification 3.]
   */
  "prompt.tokens"?: number;
  "output.tokens"?: number;

  /**
   * As-built ADDITIVE metrics (NFR-010): recorded when the SDK/gateway reports them.
   *  - total.tokens      ← v6 `usage.totalTokens`
   *  - cache.read.tokens ← v6 `usage.inputTokenDetails.cacheReadTokens`
   * Only `cost.usd` (+ the three gateway.* attributes) is asserted required; these are optional.
   */
  "total.tokens"?: number;
  "cache.read.tokens"?: number;
}

/** Events nested in the span — the loop and validation boundary as observable events. */
export type AgentGenerateEvent =
  | { name: "tool.call"; attributes: { tool: string } }
  | { name: "tool.result"; attributes: { tool: string } }
  | { name: "validate"; attributes: { ok: boolean } }
  | { name: "repair"; attributes: { attempt: number; ok: boolean } };

/**
 * The span contract. MUST nest under the active pipeline trace (req.trace) and carry the
 * shared provenance keys (data/kit version, seed, tier) so the trace is a replay recipe
 * (§72.2). The adapter ATTACHES/propagates the AI SDK + Gateway native spans rather than
 * re-instrumenting from scratch.
 */
export interface AgentGenerateSpan {
  name: "agent.generate";
  attributes: AgentGenerateAttributes;
  events: AgentGenerateEvent[];
  /** Provenance keys shared with the pipeline spans (§72.2): data-version, kitVersion, seed, tier. */
  context: {
    "ever.data_version": string;
    "ever.kit_version": string;
    "ever.seed"?: string;
    "ever.tier": 2 | 3;
  };
}
