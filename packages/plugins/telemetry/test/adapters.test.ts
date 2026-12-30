/** 071 T004. Use an in-memory processor and test transports for installed SDKs. */
import { afterEach, expect, it, vi } from "vitest";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { PostHog } from "posthog-node";
import { createTelemetry } from "../src/index.js";
import { serverAnalytics } from "../src/analytics.js";
import { registerServerTracing } from "../src/vercel-otel.js";
import { postHogAnalytics } from "../src/posthog.js";

const sample = { operation:"conversation.send", outcome:"completed", latency:"1s_to_10s", user:"private" } as const;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("records an independent trace with a local processor and no automatic request fields", async () => {
  const store = new InMemorySpanExporter();
  const processor = new SimpleSpanProcessor(store);
  const sink = createTelemetry({trace:registerServerTracing([processor])});
  const span = sink.startSpan(sample.operation,{prompt:"private"});
  span.recordException(new Error("private"));
  span.end();
  span.end();
  await processor.forceFlush();
  const results = store.getFinishedSpans();
  expect(results).toHaveLength(1);
  expect(results[0]!.name).toBe(sample.operation);
  expect(results[0]!.attributes["zero.outcome"]).toBe("error");
  expect(JSON.stringify(results[0]!.attributes)).not.toContain("private");
  expect(results[0]!.events).toEqual([]);
  await processor.shutdown();
});

it("submits a single server event and refuses ambient request data", async () => {
  vi.stubEnv("VERCEL_WEB_ANALYTICS_ENDPOINT","https://analytics.invalid/event");
  vi.stubEnv("VERCEL_AUTOMATION_BYPASS_SECRET",undefined);
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => new Response("ok"));
  vi.stubGlobal("fetch",fetcher);
  await serverAnalytics(sample);
  const first = fetcher.mock.calls[0]![1];
  expect(JSON.parse(String(first.body)).ed).toEqual({
    operation:sample.operation,outcome:sample.outcome,latency:sample.latency,
  });
  expect(JSON.stringify(first)).not.toContain("private");
  vi.stubGlobal(Symbol.for("@vercel/request-context"),{get:()=>({url:"private"})});
  await expect(serverAnalytics(sample)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("sends a project event without an individual profile", async () => {
  const received:string[] = [];
  const client = new PostHog("local",{
    host:"https://analytics.invalid", disableCompression:true, fetchRetryCount:0,
    fetch:async (_url, init) => {
      received.push(String(init.body));
      return Response.json({ results: {} });
    },
  });
  try {
    await postHogAnalytics(client)(sample);
    expect(received).toHaveLength(1);
    expect(received[0]).toContain("ever-zero-server");
    expect(received[0]).toContain("zero.operation");
    const batch = JSON.parse(received[0]!).batch;
    expect(batch[0].options.process_person_profile).toBe(false);
    expect(batch[0].properties.$geoip_disable).toBe(true);
    expect(received[0]).not.toContain("private");
  } finally { await client.shutdown(); }
});
