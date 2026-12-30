/** 071 FR-003. Time operations with the tracer chosen by this host. */
import { ROOT_CONTEXT, SpanStatusCode, type Tracer } from "@opentelemetry/api";
import type { Trace } from "./index.js";

export function openTelemetry(tracer: Tracer): Trace {
  return operation => {
    const span = tracer.startSpan(operation, { root: true }, ROOT_CONTEXT);
    return ({ outcome, latency }) => {
      try {
        span.setAttributes({ "zero.outcome": outcome, "zero.latency": latency });
        if (outcome === "failed" || outcome === "error") span.setStatus({ code: SpanStatusCode.ERROR });
      } finally { span.end(); }
    };
  };
}
