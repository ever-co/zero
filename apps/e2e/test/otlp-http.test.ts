/**
 * @ever-zero/e2e — OTLP/HTTP span-export integration (M7), DEP-FREE.
 *
 * Proves the M7 OTLP/HTTP leg end-to-end with NO OpenTelemetry dependency: select `otel:otlp` from a
 * `ever.yml`-shaped `observability.exporterEndpoint`, emit spans THROUGH the real contribution
 * (`obs.record(trace)`), and assert that a local `node:http` OTLP receiver got a well-formed OTLP/JSON
 * `ExportTraceServiceRequest` — `resourceSpans -> scopeSpans -> spans[]` with the right names, the
 * FR-019 `ever.*` provenance on EVERY span, and the C3 `agent.generate` attributes (cost MANDATED +
 * token metrics + gateway meta) on the agent span. Also asserts: a non-2xx receiver surfaces the typed
 * {@link OtlpExportError} WITHOUT breaking render (the seam never throws), `otel:otlp` with no endpoint
 * stays a typed pending error, and the ids/timestamps are DETERMINISTIC (stable wire bytes).
 *
 * Creds-free + offline: the only network is a localhost loopback receiver this test owns.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

import {
  createOtelObservability,
  selectSpanExporter,
  ExporterToken,
  OtelExporterPendingError,
  OtlpHttpSpanExporter,
  OtlpExportError,
  traceToOtlpJson,
  resolveTracesUrl,
  deterministicTraceId,
  deterministicSpanId,
  OTLP_SCOPE_NAME,
  type GenerationTraceType,
  type SpanType,
  type OtlpExportTraceServiceRequest,
} from "../src/otel/index.js";
import { PROVENANCE_ATTR_PREFIX } from "../src/otel/provenance.js";

// ── A correlated trace fixture (the same shape the other otel suites use) ──────────────────────────
const provenance = {
  intent: { name: "jobs.detail", params: { slug: "staff-eng" } },
  groundingSnapshot: "snap-abc",
  dataVersion: "v001",
  modelVersion: "anthropic/claude-x",
  kitVersion: "v01",
  seed: "42",
  tier: 1 as const,
  cache: "hit-exact" as const,
};

function span(name: string): SpanType {
  return { name, durationMs: 5, provenance, attributes: { "ever.route": "/careers/[slug]" } };
}

const trace: GenerationTraceType = {
  traceId: "trace-otlp-1",
  route: "/careers/[slug]",
  spans: [span("route.resolve"), span("cache.lookup"), span("agent.generate"), span("project.html")],
  agent: {
    promptTokens: 100,
    outputTokens: 50,
    provider: "anthropic",
    model: "claude-x",
    fallbackHops: 0,
    costUsd: 0.002,
  },
  totalMs: 20,
};

/** Read `observability.exporter` / `observability.exporterEndpoint` from a real ever.yml-shaped snippet. */
function observabilityFromYaml(yml: string): { exporter?: string; exporterEndpoint?: string } {
  const cfg = parseYaml(yml) as
    | { observability?: { exporter?: string; exporterEndpoint?: string } }
    | undefined;
  return cfg?.observability ?? {};
}

/** A flattened attribute lookup over one OTLP span's KeyValue[] (decoding the AnyValue variant). */
function attrsOf(
  s: OtlpExportTraceServiceRequest["resourceSpans"][number]["scopeSpans"][number]["spans"][number],
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const kv of s.attributes) {
    const v = kv.value;
    if ("stringValue" in v) out[kv.key] = v.stringValue;
    else if ("intValue" in v) out[kv.key] = Number(v.intValue);
    else if ("doubleValue" in v) out[kv.key] = v.doubleValue;
    else out[kv.key] = v.boolValue;
  }
  return out;
}

// ── A tiny local OTLP/HTTP receiver (records each POSTed request) ──────────────────────────────────
interface Received {
  readonly url: string;
  readonly method: string;
  readonly contentType: string | undefined;
  readonly body: OtlpExportTraceServiceRequest;
}

interface Receiver {
  readonly endpoint: string; // base origin (no path) — exercises the /v1/traces append
  readonly received: Received[];
  setStatus(status: number): void;
  close(): Promise<void>;
}

async function startReceiver(initialStatus = 200): Promise<Receiver> {
  const received: Received[] = [];
  let status = initialStatus;

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let parsed: OtlpExportTraceServiceRequest = { resourceSpans: [] };
      try {
        parsed = raw ? (JSON.parse(raw) as OtlpExportTraceServiceRequest) : { resourceSpans: [] };
      } catch {
        // Leave the default empty body; the assertions will catch a malformed POST.
      }
      received.push({
        url: req.url ?? "",
        method: req.method ?? "",
        contentType: req.headers["content-type"],
        body: parsed,
      });
      res.writeHead(status, { "content-type": "application/json" });
      res.end(status >= 200 && status < 300 ? "{}" : '{"error":"rejected"}');
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    endpoint: `http://127.0.0.1:${port}`,
    received,
    setStatus(next: number) {
      status = next;
    },
    close() {
      return new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

let receiver: Receiver;
beforeEach(async () => {
  receiver = await startReceiver();
});
afterEach(async () => {
  await receiver.close();
});

// ===================================================================================================
// The END-TO-END path: ever.yml token+endpoint → contribution → record → POSTed OTLP/JSON (M7).
// ===================================================================================================
describe("OTLP/HTTP export — select otel:otlp via ever.yml, emit through the contribution, assert the POST (M7)", () => {
  it("POSTs a well-formed OTLP/JSON body: resourceSpans -> scopeSpans -> spans with the right names", async () => {
    // 1) ever.yml selects otel:otlp AND names the collector endpoint (declarative; not hard-wired).
    const everYml = [
      "observability:",
      "  exporter: otel:otlp",
      `  exporterEndpoint: ${receiver.endpoint}`,
    ].join("\n");
    const { exporter: token, exporterEndpoint } = observabilityFromYaml(everYml);
    expect(token).toBe("otel:otlp");
    expect(exporterEndpoint).toBe(receiver.endpoint);

    // Build the contribution FROM the token + endpoint — the M7 realization (DEP-FREE OtlpHttpSpanExporter).
    const obs = createOtelObservability({
      exporterToken: token,
      exporterOptions: { otlpEndpoint: exporterEndpoint },
    });
    expect(obs.configured).toBe(true);

    // 2) Emit spans THROUGH the contribution (the real record() seam, off the render path).
    obs.record(trace);

    // 3) Await the POST. We reach the same configured exporter to flush + inspect lastError; rebuild
    //    against an explicit instance so we can await its in-flight POST deterministically.
    const exporter = selectSpanExporter(ExporterToken.Otlp, {
      otlp: { endpoint: receiver.endpoint },
    }) as OtlpHttpSpanExporter;
    const obs2 = createOtelObservability({ exporter });
    obs2.record(trace);
    await exporter.flush();
    expect(exporter.lastError()).toBeUndefined(); // a 2xx receiver ⇒ no captured error
    expect(exporter.successCount).toBeGreaterThanOrEqual(1);

    // The receiver got POSTs to /v1/traces with content-type application/json.
    expect(receiver.received.length).toBeGreaterThanOrEqual(1);
    const last = receiver.received.at(-1)!;
    expect(last.method).toBe("POST");
    expect(last.url).toBe("/v1/traces");
    expect(last.contentType).toBe("application/json");

    // resourceSpans -> scopeSpans -> spans, with the structural span names in order.
    const body = last.body;
    expect(body.resourceSpans).toHaveLength(1);
    const rs = body.resourceSpans[0]!;
    expect(rs.scopeSpans).toHaveLength(1);
    const ss = rs.scopeSpans[0]!;
    expect(ss.scope.name).toBe(OTLP_SCOPE_NAME);
    expect(ss.spans.map((s) => s.name)).toEqual([
      "route.resolve",
      "cache.lookup",
      "agent.generate",
      "project.html",
    ]);

    // The resource carries service.name.
    const resourceAttrs: Record<string, unknown> = {};
    for (const kv of rs.resource.attributes) {
      resourceAttrs[kv.key] = "stringValue" in kv.value ? kv.value.stringValue : kv.value;
    }
    expect(resourceAttrs["service.name"]).toBe(OTLP_SCOPE_NAME);
  });

  it("carries the FR-019 ever.* provenance on EVERY span and the C3 attrs on agent.generate", async () => {
    const exporter = new OtlpHttpSpanExporter({ endpoint: receiver.endpoint });
    const obs = createOtelObservability({ exporter });
    obs.record(trace);
    await exporter.flush();
    expect(exporter.lastError()).toBeUndefined();

    const spans = receiver.received.at(-1)!.body.resourceSpans[0]!.scopeSpans[0]!.spans;
    expect(spans).toHaveLength(trace.spans.length);

    // EVERY span carries the provenance attrs (the replay recipe) + its own ever.route + the same traceId.
    const traceIdHex = deterministicTraceId(trace.traceId);
    for (const s of spans) {
      expect(s.traceId).toBe(traceIdHex);
      expect(s.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(s.spanId).toMatch(/^[0-9a-f]{16}$/);
      const a = attrsOf(s);
      expect(a[`${PROVENANCE_ATTR_PREFIX}data_version`]).toBe("v001");
      expect(a[`${PROVENANCE_ATTR_PREFIX}seed`]).toBe("42");
      expect(a[`${PROVENANCE_ATTR_PREFIX}intent`]).toBe("jobs.detail");
      expect(a["ever.route"]).toBe("/careers/[slug]"); // the span's own attr survives the flatten
    }

    // The agent.generate span carries the C3 attributes: cost MANDATED + token metrics + gateway meta.
    const agentSpan = spans.find((s) => s.name === "agent.generate")!;
    const agentAttrs = attrsOf(agentSpan);
    expect(agentAttrs["cost.usd"]).toBe(0.002); // MANDATED (C3 / FR-012) — double-encoded
    expect(agentAttrs["prompt.tokens"]).toBe(100); // recorded-when-reported (C3) — int-encoded
    expect(agentAttrs["output.tokens"]).toBe(50);
    expect(agentAttrs["gateway.provider"]).toBe("anthropic");
    expect(agentAttrs["gateway.model"]).toBe("claude-x");
    expect(agentAttrs["gateway.fallback"]).toBe(0);

    // Non-agent spans do NOT get the agent-only C3 attributes.
    const routeSpan = spans.find((s) => s.name === "route.resolve")!;
    const routeAttrs = attrsOf(routeSpan);
    expect(routeAttrs["cost.usd"]).toBeUndefined();
    expect(routeAttrs["gateway.provider"]).toBeUndefined();
  });

  it("a non-2xx receiver surfaces the typed OtlpExportError WITHOUT breaking render (seam never throws)", async () => {
    receiver.setStatus(503); // collector down / rejecting

    const exporter = new OtlpHttpSpanExporter({ endpoint: receiver.endpoint });
    const obs = createOtelObservability({ exporter });

    // ABSENCE_DOES_NOT_BREAK_RENDER: record() MUST NOT throw even though the POST will fail.
    expect(() => obs.record(trace)).not.toThrow();
    await exporter.flush();

    // The failure is CAPTURED as a typed error, never thrown past the seam.
    const err = exporter.lastError();
    expect(err).toBeInstanceOf(OtlpExportError);
    expect(err!.status).toBe(503);
    expect(err!.endpoint).toBe(`${receiver.endpoint}/v1/traces`);
    expect(err!.message).toMatch(/HTTP 503/);
    expect(exporter.failureCount).toBe(1);
    expect(exporter.successCount).toBe(0);

    // The contribution still accumulated the trace for signals (export failure is isolated).
    expect(obs.recordedTraces()).toHaveLength(1);
    expect(() => obs.signals()).not.toThrow();
  });

  it("a transport error (no server) is captured as a typed error, never thrown past the seam", async () => {
    // Point at a closed port: the POST rejects at the transport layer.
    await receiver.close();
    const exporter = new OtlpHttpSpanExporter({ endpoint: receiver.endpoint });
    const obs = createOtelObservability({ exporter });
    expect(() => obs.record(trace)).not.toThrow();
    await exporter.flush();
    const err = exporter.lastError();
    expect(err).toBeInstanceOf(OtlpExportError);
    expect(err!.status).toBeUndefined(); // transport error ⇒ no HTTP status
    expect(err!.cause).toBeDefined();
    // Reopen a receiver so afterEach's close() has a live server to close.
    receiver = await startReceiver();
  });

  it("`otel:otlp` with NO endpoint anywhere still returns the typed pending error (genuine misconfig)", () => {
    // No otlp config, no ever.yml endpoint, and an EMPTY env (so the host's real env can't leak in).
    expect(() => selectSpanExporter(ExporterToken.Otlp, { env: {} })).toThrow(OtelExporterPendingError);
    try {
      selectSpanExporter(ExporterToken.Otlp, { env: {} });
    } catch (e) {
      expect(e).toBeInstanceOf(OtelExporterPendingError);
      expect((e as OtelExporterPendingError).token).toBe("otel:otlp");
      expect((e as OtelExporterPendingError).message).toMatch(/endpoint/i);
    }
    // And the contribution surfaces it at boot (the ever.yml misconfig fails loudly).
    expect(() =>
      createOtelObservability({ exporterToken: "otel:otlp", exporterOptions: { env: {} } }),
    ).toThrow(OtelExporterPendingError);
  });
});

// ===================================================================================================
// Endpoint resolution + selection precedence (P8/P9): config endpoint, ever.yml, env, injected factory.
// ===================================================================================================
describe("selectSpanExporter otel:otlp — endpoint resolution + factory precedence (DEP-FREE)", () => {
  it("an `otlp.endpoint` config resolves to a real OtlpHttpSpanExporter pointed at it", () => {
    const exporter = selectSpanExporter(ExporterToken.Otlp, {
      otlp: { endpoint: "http://collector.local:4318" },
    });
    expect(exporter).toBeInstanceOf(OtlpHttpSpanExporter);
    expect((exporter as OtlpHttpSpanExporter).url).toBe("http://collector.local:4318/v1/traces");
  });

  it("an ever.yml `observability.exporterEndpoint` (otlpEndpoint) wires the exporter", () => {
    const exporter = selectSpanExporter(ExporterToken.Otlp, {
      otlpEndpoint: "http://yaml-collector:4318/v1/traces",
    });
    expect(exporter).toBeInstanceOf(OtlpHttpSpanExporter);
    // A path already ending /v1/traces is respected verbatim (not double-appended).
    expect((exporter as OtlpHttpSpanExporter).url).toBe("http://yaml-collector:4318/v1/traces");
  });

  it("an OTEL_EXPORTER_OTLP_* env var is the lowest-precedence endpoint source", () => {
    const exporter = selectSpanExporter(ExporterToken.Otlp, {
      env: { OTEL_EXPORTER_OTLP_ENDPOINT: "http://env-collector:4318" },
    });
    expect(exporter).toBeInstanceOf(OtlpHttpSpanExporter);
    expect((exporter as OtlpHttpSpanExporter).url).toBe("http://env-collector:4318/v1/traces");

    // The traces-specific var wins over the generic one.
    const specific = selectSpanExporter(ExporterToken.Otlp, {
      env: {
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://generic:4318",
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://traces:4318",
      },
    }) as OtlpHttpSpanExporter;
    expect(specific.url).toBe("http://traces:4318/v1/traces");
  });

  it("precedence: explicit otlp.endpoint > ever.yml otlpEndpoint > env", () => {
    const exporter = selectSpanExporter(ExporterToken.Otlp, {
      otlp: { endpoint: "http://explicit:4318" },
      otlpEndpoint: "http://yaml:4318",
      env: { OTEL_EXPORTER_OTLP_ENDPOINT: "http://env:4318" },
    }) as OtlpHttpSpanExporter;
    expect(exporter.url).toBe("http://explicit:4318/v1/traces");
  });

  it("an injected FUNCTION factory still wins over a configured endpoint (backward compatible)", () => {
    const stub = { export() {} };
    const resolved = selectSpanExporter(ExporterToken.Otlp, {
      otlp: () => stub,
      otlpEndpoint: "http://ignored:4318", // present, but the factory takes precedence
    });
    expect(resolved).toBe(stub);
  });
});

// ===================================================================================================
// Pure mapping + deterministic ids (stable wire bytes — no randomness, no wall clock).
// ===================================================================================================
describe("traceToOtlpJson — deterministic OTLP/JSON mapping", () => {
  it("derives STABLE hex ids from the trace (same input ⇒ identical bytes across calls)", () => {
    const a = traceToOtlpJson(trace);
    const b = traceToOtlpJson(trace);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b)); // byte-stable

    const spans = a.resourceSpans[0]!.scopeSpans[0]!.spans;
    // 16-byte trace id (32 hex), shared by all spans of the trace.
    const tid = spans[0]!.traceId;
    expect(tid).toMatch(/^[0-9a-f]{32}$/);
    expect(spans.every((s) => s.traceId === tid)).toBe(true);
    // 8-byte span ids (16 hex), distinct per span index.
    const spanIds = spans.map((s) => s.spanId);
    expect(spanIds.every((id) => /^[0-9a-f]{16}$/.test(id))).toBe(true);
    expect(new Set(spanIds).size).toBe(spans.length); // all distinct

    // The id helpers match what the mapping emits.
    expect(deterministicTraceId(trace.traceId)).toBe(tid);
    expect(deterministicSpanId(trace.traceId, 2)).toBe(spans[2]!.spanId);
  });

  it("encodes int/double/bool/string AnyValue variants per OTLP/JSON", () => {
    const spans = traceToOtlpJson(trace).resourceSpans[0]!.scopeSpans[0]!.spans;
    const agent = spans.find((s) => s.name === "agent.generate")!;
    const byKey = new Map(agent.attributes.map((kv) => [kv.key, kv.value]));

    // Integer token counts → intValue, encoded as a STRING (proto3 int64 JSON encoding).
    expect(byKey.get("prompt.tokens")).toEqual({ intValue: "100" });
    expect(byKey.get("output.tokens")).toEqual({ intValue: "50" });
    // Fractional cost → doubleValue (a number).
    expect(byKey.get("cost.usd")).toEqual({ doubleValue: 0.002 });
    // Strings → stringValue.
    expect(byKey.get("gateway.provider")).toEqual({ stringValue: "anthropic" });
    // tier (an integer provenance value) → intValue string.
    expect(byKey.get(`${PROVENANCE_ATTR_PREFIX}tier`)).toEqual({ intValue: "1" });

    // Timestamps are fixed64 strings; end >= start by durationMs.
    expect(agent.startTimeUnixNano).toMatch(/^\d+$/);
    expect(BigInt(agent.endTimeUnixNano)).toBeGreaterThanOrEqual(BigInt(agent.startTimeUnixNano));
    expect(BigInt(agent.endTimeUnixNano) - BigInt(agent.startTimeUnixNano)).toBe(5_000_000n); // 5ms
  });

  it("resolveTracesUrl appends /v1/traces to a base origin but respects an explicit traces path", () => {
    expect(resolveTracesUrl("http://c:4318")).toBe("http://c:4318/v1/traces");
    expect(resolveTracesUrl("http://c:4318/")).toBe("http://c:4318/v1/traces");
    expect(resolveTracesUrl("http://c:4318/v1/traces")).toBe("http://c:4318/v1/traces");
    expect(resolveTracesUrl("http://c:4318/v1/traces/")).toBe("http://c:4318/v1/traces");
  });
});
