/**
 * @ever-zero/e2e — OTel observability tests (FR-018..023, NFR-005).
 * No-op-when-unconfigured, correlated trace, replay recipe, operator signals + anomalies.
 */

import { describe, expect, it } from "vitest";

import {
  createOtelObservability,
  type GenerationTraceType,
  type SpanType,
} from "../src/otel/index.js";
import { isCorrelated } from "../src/otel/spans.js";
import { detectAnomalies } from "../src/otel/anomaly.js";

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
  traceId: "trace-1",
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

describe("ABSENCE_DOES_NOT_BREAK_RENDER (FR-020)", () => {
  const obs = createOtelObservability(); // no exporter ⇒ unconfigured
  it("is not configured", () => {
    expect(obs.configured).toBe(false);
  });
  it("record / signals / anomalies never throw when unconfigured", () => {
    expect(() => obs.record(trace)).not.toThrow();
    const s = obs.signals();
    expect(() => obs.anomalies(s)).not.toThrow();
  });
});

describe("correlated trace + replay recipe (FR-018, NFR-005)", () => {
  it("a trace with the agent span + shared triple is correlated", () => {
    expect(isCorrelated(trace)).toBe(true);
  });
  it("replayRecipe returns the provenance triple", () => {
    const obs = createOtelObservability({ exporter: { export() {} } });
    const recipe = obs.replayRecipe(trace);
    expect(recipe.intent.name).toBe("jobs.detail");
    expect(recipe.dataVersion).toBe("v001");
    expect(recipe.seed).toBe("42");
  });
});

describe("operator signals + anomalies (FR-021/022/023)", () => {
  it("derives tier mix, cache hit-rate, and descending cost-per-route", () => {
    const obs = createOtelObservability({ exporter: { export() {} } });
    obs.record(trace);
    const s = obs.signals([{ route: "/careers/[slug]", p50: 0.97, min: 0.86 }]);
    expect(s.tierMix.tier0_1).toBe(1);
    expect(s.cacheHitRate).toBe(1);
    expect(s.costPerRoute[0]?.route).toBe("/careers/[slug]");
  });

  it("fires an eval-score-drop when a route falls below the floor", () => {
    const obs = createOtelObservability({ exporter: { export() {} } });
    const s = obs.signals([{ route: "/contact", p50: 0.7, min: 0.6 }]);
    const alerts = detectAnomalies(s);
    expect(alerts.some((a) => a.kind === "eval-score-drop" && a.route === "/contact")).toBe(true);
  });
});
