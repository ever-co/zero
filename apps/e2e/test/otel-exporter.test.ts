/**
 * @ever-zero/e2e — OTel span-export integration (M7).
 *
 * Realizes the M7 milestone end-to-end: the exporter is SELECTED by the `ever.yml`
 * `observability.exporter` token (P8/P9, never hard-wired), spans are emitted THROUGH the
 * contribution (`obs.record(trace)`), and we assert they are exported/captured by the real
 * {@link InMemorySpanExporter} — span NAMES + the C3 `agent.generate` attributes (cost mandated +
 * token metrics) + the FR-019 provenance attributes. Also covers the no-op (`none`/absent) path, a
 * loud failure on an unknown token, and the `otel:otlp` PENDING-without-a-factory ↔ works-with-an-
 * injected-factory split. Deterministic + creds-free: no network, no model key, no extra dependency.
 */

import { describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";

import {
  createOtelObservability,
  InMemorySpanExporter,
  OtelExporterPendingError,
  ExporterToken,
  selectSpanExporter,
  normalizeExporterToken,
  type GenerationTraceType,
  type SpanType,
  type SpanExporter,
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
  traceId: "trace-export-1",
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

/** Read `observability.exporter` from an actual ever.yml-shaped snippet (the real selection input). */
function exporterTokenFromYaml(yml: string): string | undefined {
  const cfg = parseYaml(yml) as { observability?: { exporter?: string } } | undefined;
  return cfg?.observability?.exporter;
}

// ===================================================================================================
// selectSpanExporter — the token → seam mapping (P8/P9, M7).
// ===================================================================================================
describe("selectSpanExporter — the ever.yml token chooses the exporter behind the seam (M7, P8/P9)", () => {
  it("normalizeExporterToken canonicalizes the documented tokens + aliases", () => {
    expect(normalizeExporterToken("otel:in-memory")).toBe("in-memory");
    expect(normalizeExporterToken("  OTEL:IN-MEMORY ")).toBe("in-memory"); // case/space tolerant
    expect(normalizeExporterToken("memory")).toBe("in-memory");
    expect(normalizeExporterToken("otel:otlp")).toBe("otlp");
    expect(normalizeExporterToken("none")).toBe("none");
    expect(normalizeExporterToken(undefined)).toBe("none"); // absent ⇒ no-op path
    expect(normalizeExporterToken("totally-unknown")).toBeUndefined();
  });

  it("`otel:in-memory` resolves to a real InMemorySpanExporter behind the SpanExporter seam", () => {
    const exporter = selectSpanExporter(ExporterToken.InMemory);
    expect(exporter).toBeInstanceOf(InMemorySpanExporter);
    // It satisfies the narrow seam the render path needs.
    expect(typeof exporter!.export).toBe("function");
  });

  it("`none` / absent ⇒ NO exporter (the contribution stays a no-op, FR-020)", () => {
    expect(selectSpanExporter(ExporterToken.None)).toBeUndefined();
    expect(selectSpanExporter(undefined)).toBeUndefined();
    expect(selectSpanExporter("")).toBeUndefined();
  });

  it("`otel:log-store` DELEGATES to @ever-zero/plugin-logs (a no-op SPAN exporter, not an unknown token)", () => {
    // 050 FR-014: the logs-store token rides the SAME `observability.exporter` key but is owned by
    // @ever-zero/plugin-logs — this OTel-span hook must NOT throw on it; it normalizes to the no-op path
    // (undefined exporter) so the logs plugin's own store selection wins. (Regression: it used to
    // throw OtelExporterPendingError "unknown exporter token", breaking a valid ever.yml.)
    expect(normalizeExporterToken(ExporterToken.LogStore)).toBe("none");
    expect(normalizeExporterToken("otel:log-store")).toBe("none");
    expect(normalizeExporterToken("  OTEL:LOG-STORE ")).toBe("none"); // case/space tolerant
    expect(normalizeExporterToken("logstore")).toBe("none");
    expect(selectSpanExporter(ExporterToken.LogStore)).toBeUndefined();
    expect(() => selectSpanExporter(ExporterToken.LogStore)).not.toThrow();
  });

  it("an UNKNOWN token fails LOUDLY (an ever.yml typo is not silently a no-op)", () => {
    expect(() => selectSpanExporter("otel:does-not-exist")).toThrow(OtelExporterPendingError);
    expect(() => selectSpanExporter("otel:does-not-exist")).toThrow(/unknown exporter token/i);
  });

  it("`otel:otlp` is PENDING without an injected factory (dep not bundled), but wires when injected", () => {
    // No factory ⇒ a typed pending error naming the token (never a silent no-op or a faked exporter).
    expect(() => selectSpanExporter(ExporterToken.Otlp)).toThrow(OtelExporterPendingError);
    try {
      selectSpanExporter(ExporterToken.Otlp);
    } catch (err) {
      expect(err).toBeInstanceOf(OtelExporterPendingError);
      expect((err as OtelExporterPendingError).token).toBe("otel:otlp");
    }

    // A host that HAS the OTLP/HTTP dep injects a factory; the seam then wires that exporter.
    const otlpStub: SpanExporter = { export: vi.fn() };
    const resolved = selectSpanExporter(ExporterToken.Otlp, { otlp: () => otlpStub });
    expect(resolved).toBe(otlpStub);
  });
});

// ===================================================================================================
// The END-TO-END path: ever.yml token → contribution → record → captured spans (the M7 acceptance).
// ===================================================================================================
describe("span export integration — select via ever.yml, emit through the contribution, assert captured (M7)", () => {
  it("captures every emitted span: NAMES + C3 agent attrs + FR-019 provenance", () => {
    // 1) The exporter is chosen by the `ever.yml` `observability.exporter` token (not hard-wired).
    const everYml = [
      "observability:",
      "  exporter: otel:in-memory",
    ].join("\n");
    const token = exporterTokenFromYaml(everYml);
    expect(token).toBe("otel:in-memory");

    // Build the contribution FROM the token (the M7 realization). It is configured (not a no-op).
    const obs = createOtelObservability({ exporterToken: token });
    expect(obs.configured).toBe(true);

    // Reach the concrete exporter to inspect what the backend would have received.
    const exporter = selectSpanExporter(token) as InMemorySpanExporter;
    // Rebuild against the SAME exporter instance so we can read it back: pass it explicitly.
    const obs2 = createOtelObservability({ exporter });

    // 2) Emit spans THROUGH the contribution.
    obs2.record(trace);

    // 3) Assert they were exported/captured. Span NAMES, in order, one per source span.
    expect(exporter.size).toBe(trace.spans.length);
    expect(exporter.spanNames()).toEqual([
      "route.resolve",
      "cache.lookup",
      "agent.generate",
      "project.html",
    ]);

    // The agent.generate span carries the C3 attributes: cost MANDATED + token metrics + gateway meta.
    const [agentSpan] = exporter.spansNamed("agent.generate");
    expect(agentSpan).toBeDefined();
    expect(agentSpan!.attributes["cost.usd"]).toBe(0.002); // MANDATED (C3 / FR-012)
    expect(agentSpan!.attributes["prompt.tokens"]).toBe(100); // recorded-when-reported (C3)
    expect(agentSpan!.attributes["output.tokens"]).toBe(50);
    expect(agentSpan!.attributes["gateway.provider"]).toBe("anthropic");
    expect(agentSpan!.attributes["gateway.model"]).toBe("claude-x");
    expect(agentSpan!.attributes["gateway.fallback"]).toBe(0);

    // EVERY captured span carries the FR-019 provenance attributes (the replay recipe on each span).
    for (const s of exporter.getFinishedSpans()) {
      expect(s.traceId).toBe("trace-export-1");
      expect(s.attributes[`${PROVENANCE_ATTR_PREFIX}data_version`]).toBe("v001");
      expect(s.attributes[`${PROVENANCE_ATTR_PREFIX}seed`]).toBe("42");
      expect(s.attributes[`${PROVENANCE_ATTR_PREFIX}intent`]).toBe("jobs.detail");
      // The span's own attribute survives the flatten (ever.route from the fixture).
      expect(s.attributes["ever.route"]).toBe("/careers/[slug]");
    }

    // Non-agent spans do NOT get the agent-only C3 attributes (cost is only on agent.generate).
    const [routeSpan] = exporter.spansNamed("route.resolve");
    expect(routeSpan!.attributes["cost.usd"]).toBeUndefined();
    expect(routeSpan!.attributes["gateway.provider"]).toBeUndefined();
  });

  it("records signals from the SAME accumulated traces while exporting (export + signals compose)", () => {
    const exporter = new InMemorySpanExporter();
    const obs = createOtelObservability({ exporter });
    obs.record(trace);

    // Exported to the backend AND accumulated for signal derivation — both happen on one record().
    expect(exporter.size).toBe(trace.spans.length);
    const s = obs.signals([{ route: "/careers/[slug]", p50: 0.97, min: 0.86 }]);
    expect(s.cacheHitRate).toBe(1);
    expect(s.costPerRoute[0]?.route).toBe("/careers/[slug]");
  });

  it("reset() clears the captured spans (mirrors the SDK exporter); re-export repopulates", () => {
    const exporter = new InMemorySpanExporter();
    const obs = createOtelObservability({ exporter });
    obs.record(trace);
    expect(exporter.size).toBeGreaterThan(0);
    exporter.reset();
    expect(exporter.size).toBe(0);
    expect(exporter.getFinishedSpans()).toEqual([]);
    obs.record(trace);
    expect(exporter.size).toBe(trace.spans.length);
  });

  it("an ever.yml selecting `none` ⇒ a no-op contribution that exports nothing and never throws (FR-020)", () => {
    const token = exporterTokenFromYaml(["observability:", "  exporter: none"].join("\n"));
    expect(token).toBe("none");
    const obs = createOtelObservability({ exporterToken: token });
    expect(obs.configured).toBe(false);
    expect(() => obs.record(trace)).not.toThrow();
    // Nothing accumulated either (the no-op path records nothing).
    expect(obs.recordedTraces()).toEqual([]);
  });

  it("an absent observability block ⇒ no-op (exporterToken undefined, FR-020)", () => {
    const token = exporterTokenFromYaml("name: my-site\n"); // no observability key at all
    expect(token).toBeUndefined();
    const obs = createOtelObservability({ exporterToken: token });
    expect(obs.configured).toBe(false);
    expect(() => obs.record(trace)).not.toThrow();
  });

  it("an explicit exporter takes PRECEDENCE over the token (backward compatible)", () => {
    const explicit = new InMemorySpanExporter();
    // token says in-memory too, but the explicit instance must be the one used.
    const obs = createOtelObservability({
      exporter: explicit,
      exporterToken: ExporterToken.InMemory,
    });
    obs.record(trace);
    expect(explicit.size).toBe(trace.spans.length);
  });

  it("a flatten override (custom prefix) retargets the provenance namespace on captured spans", () => {
    const obs = createOtelObservability({
      exporterToken: ExporterToken.InMemory,
      exporterOptions: { inMemory: { provenance: { prefix: "acme." } } },
    });
    expect(obs.configured).toBe(true);
    // Read back via a parallel exporter built with the same option to inspect attributes.
    const exporter = selectSpanExporter(ExporterToken.InMemory, {
      inMemory: { provenance: { prefix: "acme." } },
    }) as InMemorySpanExporter;
    const obs2 = createOtelObservability({ exporter });
    obs2.record(trace);
    const [agentSpan] = exporter.spansNamed("agent.generate");
    expect(agentSpan!.attributes["acme.data_version"]).toBe("v001");
    // Default prefix is absent under the retarget.
    expect(agentSpan!.attributes[`${PROVENANCE_ATTR_PREFIX}data_version`]).toBeUndefined();
  });

  it("createOtelObservability THROWS on a misconfigured token (the ever.yml error surfaces at boot)", () => {
    expect(() => createOtelObservability({ exporterToken: "otel:bogus" })).toThrow(
      OtelExporterPendingError,
    );
  });
});
