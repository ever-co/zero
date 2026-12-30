/** 071 FR-003. Optional server bootstrap. Invoke once in a dedicated instrumented process. */
import { registerOTel } from "@vercel/otel";
import { trace } from "@opentelemetry/api";
import { openTelemetry } from "./otel.js";

type ServerOptions = Exclude<Parameters<typeof registerOTel>[0], string | undefined>;
export function registerServerTracing(processors?: ServerOptions["spanProcessors"]) {
  registerOTel({
    serviceName: "ever-zero", autoDetectResources: false, attributesFromHeaders: {},
    instrumentations: [], propagators: [], ...(processors ? { spanProcessors: processors } : {}),
  });
  return openTelemetry(trace.getTracer("ever-zero"));
}
