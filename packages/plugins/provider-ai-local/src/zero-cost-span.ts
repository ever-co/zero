/**
 * @ever-zero/provider-ai-local · zero-cost-span.ts — force `cost.usd = 0` on the local path.
 *
 * Local inference runs on the operator's own hardware: it costs Ever Zero nothing and is NEVER marked up
 * (OSS BYOK path, plan §4/D6 — "a 0% OSS BYOK path so price-sensitive users opt out of the fee, not
 * the platform"). The Platform meters AI cost by reading the `cost.usd` attribute the AgentProvider
 * writes on the `agent.generate` span, at cost; to guarantee the local path is billed at ZERO (its
 * real cost) we wrap the host's `startSpan` opener so any `cost.usd` written by the underlying Agent is
 * pinned to 0 before it reaches the host's sink. Every other attribute/event/error passes through
 * unchanged, so the trace is otherwise identical.
 *
 * This wraps the EXISTING `SpanSink` seam (no core/provider-ai-sdk edit) — strictly additive.
 */

import { defaultAgentSpanOpener } from "@ever-zero/provider-ai-sdk";
import type { SpanSink, AgentGenerateContext } from "@ever-zero/provider-ai-sdk";

/** The `startSpan` opener shape the Agent accepts (mirrors `@ever-zero/provider-ai-sdk`). */
export type StartSpan = (name: "agent.generate", context: AgentGenerateContext) => SpanSink;

/**
 * Wrap a {@link SpanSink} so any `cost.usd` it is asked to record is forced to 0 (local = free, never
 * marked up). All other attributes are forwarded verbatim; events/errors/end pass straight through.
 */
export function zeroCostSink(inner: SpanSink): SpanSink {
  return {
    setAttributes(attrs) {
      // Pin cost.usd to 0 on the local path; forward everything else unchanged.
      if (Object.prototype.hasOwnProperty.call(attrs, "cost.usd")) {
        inner.setAttributes({ ...attrs, "cost.usd": 0 });
      } else {
        inner.setAttributes(attrs);
      }
    },
    addEvent(event) {
      inner.addEvent(event);
    },
    recordError(code, message) {
      inner.recordError(code, message);
    },
    end() {
      inner.end();
    },
  };
}

/**
 * Wrap a host `startSpan` opener so the spans it produces are {@link zeroCostSink zero-cost}. When the
 * host wires no opener, the Agent's default is wrapped instead (the OTLP collector the environment
 * names, `defaultAgentSpanOpener`), so a local turn exported there still reports 0; with neither,
 * returns `undefined` and the Agent uses its no-op sink (still free).
 * Additive: the underlying Agent is unchanged; only the observable cost is pinned to 0 for the local path.
 */
export function zeroCostStartSpan(start?: StartSpan): StartSpan | undefined {
  const open = start ?? defaultAgentSpanOpener();
  if (!open) return undefined;
  return (name, context) => zeroCostSink(open(name, context));
}
