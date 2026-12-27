/**
 * otlp-span.ts — the `agent.generate` span exported as OTLP/JSON when no host wired a tracer and the
 * environment names a collector (Ever One parity R110: a hosted console meters each span's
 * `cost.usd`; before this, no `0` process exported the span at all).
 *
 * Against a fake `fetch` (and once a real loopback HTTP server): the collector URL comes from the
 * OTel variables, the span's attributes and error ride as OTLP/JSON in the shape Ever One's console
 * reads, a failing collector is retried and then given up on, a refused batch is never retried, and
 * the exit flush tries each batch once and removes its hook.
 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  OtlpSpanExporter,
  agentSpanOpenerFromEnv,
  otlpHeaders,
  otlpSpan,
  otlpTracesUrl,
  resetDefaultAgentSpanOpener,
} from "../src/otlp-span.js";
import type { OtlpFetch } from "../src/otlp-span.js";
import { NOOP_SPAN, startAgentSpan } from "../src/trace.js";

const URL = "https://one.test/v1/console/otlp/tok_1/v1/traces";

type Body = {
  resourceSpans: Array<{
    resource: { attributes: Array<{ key: string; value: Record<string, unknown> }> };
    scopeSpans: Array<{ scope: { name: string }; spans: Array<Record<string, unknown>> }>;
  }>;
};

function fakeFetch(answer: (index: number) => number | Error = () => 200) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: Body }> = [];
  const fetch: OtlpFetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as Body });
    const result = answer(calls.length - 1);
    if (result instanceof Error) throw result;
    return { status: result, text: async () => "" };
  };
  return { fetch, calls };
}

function spansOf(body: Body) {
  return body.resourceSpans.flatMap((rs) => rs.scopeSpans.flatMap((s) => s.spans));
}

function attr(span: Record<string, unknown>, key: string) {
  return (span["attributes"] as Array<{ key: string; value: Record<string, unknown> }>).find((a) => a.key === key)?.value;
}

const context = { "ever.data_version": "d", "ever.kit_version": "1", "ever.tier": 3 as const };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetDefaultAgentSpanOpener();
});

/** A collector on loopback that records each request's body and headers. */
async function collector() {
  const seen: Array<{ body: Body; headers: Record<string, string | string[] | undefined> }> = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString("utf8")));
    req.on("end", () => {
      seen.push({ body: JSON.parse(body) as Body, headers: req.headers });
      res.statusCode = 200;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    seen,
    url: `http://127.0.0.1:${port}/v1/console/otlp/tok/v1/traces`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe("the collector the environment names", () => {
  it("the traces endpoint as is, or the base endpoint plus /v1/traces", () => {
    expect(otlpTracesUrl({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: URL })).toBe(URL);
    expect(otlpTracesUrl({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318/" })).toBe(
      "http://127.0.0.1:4318/v1/traces",
    );
    // The signal-specific variable wins.
    expect(
      otlpTracesUrl({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: URL, OTEL_EXPORTER_OTLP_ENDPOINT: "http://x:4318" }),
    ).toBe(URL);
  });

  it("off when unset, disabled, not http(s), or carrying credentials", () => {
    expect(otlpTracesUrl({})).toBeUndefined();
    expect(otlpTracesUrl({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: URL, OTEL_TRACES_EXPORTER: "none" })).toBeUndefined();
    expect(otlpTracesUrl({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: URL, OTEL_SDK_DISABLED: "true" })).toBeUndefined();
    expect(otlpTracesUrl({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "grpc://one.test:4317" })).toBeUndefined();
    expect(otlpTracesUrl({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://u:p@one.test/v1/traces" })).toBeUndefined();
    expect(otlpTracesUrl({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "not a url" })).toBeUndefined();
    expect(agentSpanOpenerFromEnv({})).toBeUndefined();
  });

  it("follows OTEL_TRACES_EXPORTER and the protocol: otlp only, grpc off", () => {
    const on = { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: URL };
    expect(otlpTracesUrl({ ...on, OTEL_TRACES_EXPORTER: "console" })).toBeUndefined();
    expect(otlpTracesUrl({ ...on, OTEL_TRACES_EXPORTER: "otlp,console" })).toBe(URL);
    expect(otlpTracesUrl({ ...on, OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: "grpc" })).toBeUndefined();
    expect(otlpTracesUrl({ ...on, OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: "GRPC" })).toBeUndefined();
    // Any HTTP protocol is served JSON (Ever One reads it whatever the declared protocol).
    expect(otlpTracesUrl({ ...on, OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: "http/protobuf" })).toBe(URL);
    // A project's general protocol never switches off a traces endpoint set on its own (Ever One's).
    expect(otlpTracesUrl({ ...on, OTEL_EXPORTER_OTLP_PROTOCOL: "grpc" })).toBe(URL);
    expect(otlpTracesUrl({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://x:4317", OTEL_EXPORTER_OTLP_PROTOCOL: "grpc" })).toBeUndefined();
  });

  it("a collector named but switched off is warned about once, without its URL", () => {
    const warn = vi.fn();
    expect(agentSpanOpenerFromEnv({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: URL, OTEL_TRACES_EXPORTER: "console" }, { warn })).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("OTEL_TRACES_EXPORTER=console");
    expect(String(warn.mock.calls[0]![0])).not.toContain("tok_1");
    // Nothing named, or tracing switched off on purpose: nothing to say.
    expect(agentSpanOpenerFromEnv({}, { warn })).toBeUndefined();
    expect(agentSpanOpenerFromEnv({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: URL, OTEL_SDK_DISABLED: "true" }, { warn })).toBeUndefined();
    expect(agentSpanOpenerFromEnv({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: URL, OTEL_TRACES_EXPORTER: "none" }, { warn })).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("OTEL_EXPORTER_OTLP_HEADERS: key=value pairs, URL-decoded; a bad pair is skipped", () => {
    expect(otlpHeaders({ OTEL_EXPORTER_OTLP_HEADERS: "authorization=Bearer%20abc, x-team = t1,=bad,no-equals" })).toEqual({
      authorization: "Bearer abc",
      "x-team": "t1",
    });
    expect(otlpHeaders({ OTEL_EXPORTER_OTLP_HEADERS: "a=1", OTEL_EXPORTER_OTLP_TRACES_HEADERS: "b=2" })).toEqual({ b: "2" });
    expect(otlpHeaders({})).toEqual({});
    // Values Node would refuse to send are skipped (CR/LF, NUL, past Latin-1).
    expect(otlpHeaders({ OTEL_EXPORTER_OTLP_HEADERS: "a=x%0D%0Ay,b=%00,c=%E2%82%AC,d=ok" })).toEqual({ d: "ok" });
  });
});

describe("the span on the wire (what Ever One's console reads)", () => {
  it("POSTs the batch: name, ids, times, attributes typed as OTLP values, an OK status", async () => {
    const { fetch, calls } = fakeFetch();
    const exporter = new OtlpSpanExporter({ url: URL, fetch, drainOnExit: false, serviceName: "my-app" });
    const span = otlpSpan("agent.generate", exporter);
    span.setAttributes({ ...context, "gateway.provider": "openrouter", "cost.usd": 0.0123, "prompt.tokens": 40 });
    span.addEvent({ name: "validate", ok: true });
    span.end();
    await exporter.flush();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(URL);
    expect(calls[0]!.headers).toEqual({ "Content-Type": "application/json" });
    expect(calls[0]!.body.resourceSpans[0]!.resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "my-app" } },
    ]);
    const [sent] = spansOf(calls[0]!.body);
    expect(sent!["name"]).toBe("agent.generate");
    expect(sent!["traceId"]).toMatch(/^[0-9a-f]{32}$/);
    expect(sent!["spanId"]).toMatch(/^[0-9a-f]{16}$/);
    expect(BigInt(sent!["endTimeUnixNano"] as string) >= BigInt(sent!["startTimeUnixNano"] as string)).toBe(true);
    expect(attr(sent!, "cost.usd")).toEqual({ doubleValue: 0.0123 });
    expect(attr(sent!, "prompt.tokens")).toEqual({ intValue: "40" });
    expect(attr(sent!, "gateway.provider")).toEqual({ stringValue: "openrouter" });
    expect(attr(sent!, "ever.tier")).toEqual({ intValue: "3" });
    expect(sent!["status"]).toEqual({ code: 1 });
    expect(sent!["events"]).toEqual([
      { timeUnixNano: expect.any(String), name: "validate", attributes: [{ key: "ok", value: { boolValue: true } }] },
    ]);
    expect(exporter.stats()).toMatchObject({ sent: 1, failed: 0, queued: 0 });
  });

  it("a failed turn: an error status and its code, the cost kept", async () => {
    const { fetch, calls } = fakeFetch();
    const exporter = new OtlpSpanExporter({ url: URL, fetch, drainOnExit: false });
    const span = otlpSpan("agent.generate", exporter);
    span.setAttributes({ "cost.usd": 0.004 });
    span.recordError("validation-exhausted", "repairs ran out");
    span.end();
    await exporter.flush();
    const [sent] = spansOf(calls[0]!.body);
    expect(sent!["status"]).toEqual({ code: 2, message: "repairs ran out" });
    expect(attr(sent!, "error.type")).toEqual({ stringValue: "validation-exhausted" });
    expect(attr(sent!, "cost.usd")).toEqual({ doubleValue: 0.004 });
  });

  it("a full batch goes at once", async () => {
    const { fetch, calls } = fakeFetch();
    const exporter = new OtlpSpanExporter({ url: URL, fetch, drainOnExit: false, maxBatch: 2, flushIntervalMs: 60_000 });
    for (let i = 0; i < 2; i += 1) otlpSpan("agent.generate", exporter).end();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(1);
    expect(spansOf(calls[0]!.body)).toHaveLength(2);
  });

  it("past the queue bound the OLDEST span is dropped and counted", async () => {
    const { fetch, calls } = fakeFetch();
    const exporter = new OtlpSpanExporter({ url: URL, fetch, drainOnExit: false, maxBatch: 100, maxQueue: 3, flushIntervalMs: 60_000 });
    for (let i = 0; i < 5; i += 1) {
      const span = otlpSpan("agent.generate", exporter);
      span.setAttributes({ "cost.usd": i + 0.5 });
      span.end();
    }
    expect(exporter.stats()).toMatchObject({ queued: 3, dropped: 2 });
    await exporter.flush();
    expect(spansOf(calls[0]!.body).map((sp) => attr(sp, "cost.usd"))).toEqual([
      { doubleValue: 2.5 },
      { doubleValue: 3.5 },
      { doubleValue: 4.5 },
    ]);
  });

  it("a long error message is capped on the span", async () => {
    const { fetch, calls } = fakeFetch();
    const exporter = new OtlpSpanExporter({ url: URL, fetch, drainOnExit: false });
    const span = otlpSpan("agent.generate", exporter);
    span.recordError("tool-failed", "x".repeat(5_000));
    span.end();
    await exporter.flush();
    expect((spansOf(calls[0]!.body)[0]!["status"] as { message: string }).message).toHaveLength(256);
  });
});

describe("a failing collector", () => {
  it("retries a 503 after its backoff, then delivers the same spans", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { fetch, calls } = fakeFetch((i) => (i === 0 ? 503 : 200));
    const exporter = new OtlpSpanExporter({ url: URL, fetch, drainOnExit: false, backoff: () => 1_000 });
    otlpSpan("agent.generate", exporter).end();
    await exporter.flush();
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toHaveLength(2);
    expect(spansOf(calls[1]!.body)).toEqual(spansOf(calls[0]!.body));
    expect(exporter.stats()).toMatchObject({ sent: 1, failed: 0 });
  });

  it("gives up after the last attempt, warns once; a refused batch (400) is never retried", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const down = fakeFetch(() => new TypeError("fetch failed"));
    const warn = vi.fn();
    const exporter = new OtlpSpanExporter({ url: URL, fetch: down.fetch, drainOnExit: false, backoff: () => 10, maxAttempts: 2, warn });
    otlpSpan("agent.generate", exporter).end();
    await exporter.flush();
    await vi.advanceTimersByTimeAsync(10);
    expect(down.calls).toHaveLength(2);
    expect(exporter.stats()).toMatchObject({ sent: 0, failed: 1 });
    expect(warn).toHaveBeenCalledTimes(1);

    const refused = fakeFetch(() => 400);
    const other = new OtlpSpanExporter({ url: URL, fetch: refused.fetch, drainOnExit: false, warn: () => {} });
    otlpSpan("agent.generate", other).end();
    await other.flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refused.calls).toHaveLength(1);
    expect(other.stats()).toMatchObject({ failed: 1 });
  });

  it("a full batch during a backoff waits for it (the backoff is not skipped)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { fetch, calls } = fakeFetch((i) => (i === 0 ? 503 : 200));
    const exporter = new OtlpSpanExporter({ url: URL, fetch, drainOnExit: false, maxBatch: 2, backoff: () => 1_000 });
    for (let i = 0; i < 2; i += 1) otlpSpan("agent.generate", exporter).end();
    await exporter.flush();
    expect(calls).toHaveLength(1);
    for (let i = 0; i < 2; i += 1) otlpSpan("agent.generate", exporter).end();
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("the exit flush (`beforeExit`, once)", () => {
  it("tries each batch once, ignores the backoff, and removes its hook", async () => {
    const before = new Set(process.listeners("beforeExit"));
    const { fetch, calls } = fakeFetch(() => 503);
    const exporter = new OtlpSpanExporter({ url: URL, fetch, maxBatch: 2, flushIntervalMs: 60_000, warn: () => {} });
    const hook = process.listeners("beforeExit").find((l) => !before.has(l)) as () => void;
    expect(hook).toBeDefined();
    // Three spans: one full batch goes at once (and fails), one partial waits.
    for (let i = 0; i < 3; i += 1) otlpSpan("agent.generate", exporter).end();
    await new Promise((r) => setTimeout(r, 0));
    hook();
    await vi.waitFor(() => expect(exporter.stats().failed).toBe(3), { timeout: 2_000, interval: 10 });
    expect(calls.length).toBeLessThanOrEqual(3);
    expect(process.listeners("beforeExit")).not.toContain(hook);
  });
});

describe("no host opener: the environment's collector (the console's path)", () => {
  it("startAgentSpan(ctx) with no opener exports to OTEL_EXPORTER_OTLP_TRACES_ENDPOINT, with its headers", async () => {
    const c = await collector();
    try {
      vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", c.url);
      vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "x-team=t1");
      for (const k of ["OTEL_EXPORTER_OTLP_TRACES_HEADERS", "OTEL_EXPORTER_OTLP_TRACES_PROTOCOL", "OTEL_TRACES_EXPORTER", "OTEL_SDK_DISABLED"]) {
        vi.stubEnv(k, "");
      }
      resetDefaultAgentSpanOpener();
      const span = startAgentSpan(context); // no host opener: what every Zero host does today
      span.setAttributes({ "cost.usd": 0.75 });
      span.end();
      await vi.waitFor(() => expect(c.seen).toHaveLength(1), { timeout: 3_000, interval: 20 });
      const [sent] = spansOf(c.seen[0]!.body);
      expect(sent!["name"]).toBe("agent.generate");
      expect(attr(sent!, "cost.usd")).toEqual({ doubleValue: 0.75 });
      expect(c.seen[0]!.headers["x-team"]).toBe("t1");
      expect(c.seen[0]!.headers["content-type"]).toBe("application/json");
    } finally {
      await c.close();
    }
  });

  it("without the variable it stays the no-op sink", () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "");
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "");
    resetDefaultAgentSpanOpener();
    expect(startAgentSpan(context)).toBe(NOOP_SPAN);
  });
});

describe("against a real collector on loopback", () => {
  it("startAgentSpan with no host opener exports through the environment's collector", async () => {
    const bodies: Body[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString("utf8")));
      req.on("end", () => {
        bodies.push(JSON.parse(body) as Body);
        res.statusCode = 200;
        res.end("{}");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    try {
      const open = agentSpanOpenerFromEnv(
        { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${port}/v1/console/otlp/tok/v1/traces` },
        { drainOnExit: false, flushIntervalMs: 10 },
      )!;
      const span = startAgentSpan(context, open);
      span.setAttributes({ "cost.usd": 0.25 });
      span.end();
      await vi.waitFor(() => expect(bodies).toHaveLength(1), { timeout: 2_000, interval: 10 });
      const [sent] = spansOf(bodies[0]!);
      expect(sent!["name"]).toBe("agent.generate");
      expect(attr(sent!, "cost.usd")).toEqual({ doubleValue: 0.25 });
      expect(attr(sent!, "ever.kit_version")).toEqual({ stringValue: "1" });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
