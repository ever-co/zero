/**
 * the STRUCTURAL generation trace (§76.2, FR-018/019/021).
 *
 * Drives the REAL `buildStructuralTrace()` transform (trace/structural-trace.ts) — the OTel span-tree
 * builder that previously had ZERO dedicated test coverage (~14% stmt / 0% fn). These tests exercise
 * the actual function with realistic pipeline inputs and pin its load-bearing behaviour:
 *  - the fixed span set + names, with the cache-write span present ONLY on a miss (§10);
 *  - the SAME provenance triple shared across every span (the correlation invariant);
 *  - intent params surfaced only when present; cache-outcome mapping (l1/l2/miss);
 *  - the agent subtree filled from reported usage OR the deterministic offline defaults;
 *  - cost precedence (generationCostUsd over agentUsage.costUsd over 0) and totalMs accounting;
 *  - the no-op default sink contract.
 *
 * No model, no network — a pure transform over plain values (golden-snapshot friendly, Principle 3).
 */

import { describe, it, expect, vi } from "vitest";
import {
  buildStructuralTrace,
  NOOP_GENERATION_TRACE_SINK,
  STRUCTURAL_SPAN_NAMES,
  type StructuralTraceInputs,
} from "../src/trace/structural-trace.js";
import { RenderTier } from "../src/index.js";
import type { GroundingSnapshot, Intent } from "../src/index.js";

const snapshot: GroundingSnapshot = {
  sources: [{ uri: "datarepo:facts/jobs.md", kind: "collection" }],
  dataVersion: "dv-abc123",
};

function baseInputs(over: Partial<StructuralTraceInputs> = {}): StructuralTraceInputs {
  const intent: Intent = { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" };
  return {
    route: "/jobs",
    intent,
    snapshot,
    modelVersion: "model-7",
    kitVersion: "kit-1",
    seed: 42,
    tier: RenderTier.Synthesis,
    cacheHit: "miss",
    audience: "human-html",
    generationCostMs: 250,
    ...over,
  };
}

describe("buildStructuralTrace — the correlated OTel span tree per served request (FR-018)", () => {
  it("emits the cache-write span ONLY on a miss (a hit writes nothing back, §10)", () => {
    const miss = buildStructuralTrace(baseInputs({ cacheHit: "miss" }));
    const missNames = miss.spans.map((s) => s.name);
    expect(missNames).toContain(STRUCTURAL_SPAN_NAMES.cacheWrite);
    // Full miss span set: route/cache/ground/agent/project/eval + cache-write = 7.
    expect(miss.spans).toHaveLength(7);

    const hitL1 = buildStructuralTrace(baseInputs({ cacheHit: "l1", generationCostMs: 0 }));
    const hitNames = hitL1.spans.map((s) => s.name);
    expect(hitNames).not.toContain(STRUCTURAL_SPAN_NAMES.cacheWrite);
    expect(hitL1.spans).toHaveLength(6);
  });

  it("shares ONE provenance triple across EVERY span (the correlation invariant)", () => {
    const trace = buildStructuralTrace(baseInputs());
    const first = trace.spans[0]!.provenance;
    for (const span of trace.spans) {
      // Reference identity: the builder reuses a single provenance object across all spans.
      expect(span.provenance).toBe(first);
    }
    expect(first.dataVersion).toBe("dv-abc123");
    expect(first.groundingSnapshot).toBe("dv-abc123");
    expect(first.modelVersion).toBe("model-7");
    expect(first.kitVersion).toBe("kit-1");
    expect(first.seed).toBe("42"); // stringified
    expect(first.tier).toBe(RenderTier.Synthesis);
  });

  it("maps the numeric cache layer to the structural cache outcome (l1→hit-exact, l2→hit-semantic, miss)", () => {
    expect(buildStructuralTrace(baseInputs({ cacheHit: "l1" })).spans[0]!.provenance.cache).toBe(
      "hit-exact",
    );
    expect(buildStructuralTrace(baseInputs({ cacheHit: "l2" })).spans[0]!.provenance.cache).toBe(
      "hit-semantic",
    );
    expect(buildStructuralTrace(baseInputs({ cacheHit: "miss" })).spans[0]!.provenance.cache).toBe(
      "miss",
    );
  });

  it("surfaces intent params only when present; falls back to the route when collection is absent", () => {
    const withParams = buildStructuralTrace(baseInputs());
    expect(withParams.spans[0]!.provenance.intent).toEqual({
      name: "jobs",
      params: { team: "robotics" },
    });

    // No filters AND no collection ⇒ name falls back to the route, params omitted entirely.
    const bare = buildStructuralTrace(
      baseInputs({ intent: { locale: "en-US" } as Intent, route: "/about" }),
    );
    expect(bare.spans[0]!.provenance.intent).toEqual({ name: "/about" });
    expect(bare.spans[0]!.provenance.intent.params).toBeUndefined();

    // An EMPTY filters object is treated as "no params" (Object.keys length 0 branch).
    const emptyFilters = buildStructuralTrace(
      baseInputs({ intent: { collection: "jobs", filters: {}, locale: "en-US" } }),
    );
    expect(emptyFilters.spans[0]!.provenance.intent).toEqual({ name: "jobs" });
    expect(emptyFilters.spans[0]!.provenance.intent.params).toBeUndefined();
  });

  it("fills the agent subtree from REPORTED usage when present", () => {
    const trace = buildStructuralTrace(
      baseInputs({
        agentUsage: {
          promptTokens: 120,
          outputTokens: 340,
          provider: "anthropic",
          model: "claude-x",
          fallbackHops: 2,
          costUsd: 0.0042,
          constrainBackend: "gbnf",
        },
      }),
    );
    expect(trace.agent).toEqual({
      promptTokens: 120,
      outputTokens: 340,
      provider: "anthropic",
      model: "claude-x",
      fallbackHops: 2,
      costUsd: 0.0042,
      constrainBackend: "gbnf",
    });
    // The agent.generate span carries the cost as an attribute.
    const agentSpan = trace.spans.find((s) => s.name === STRUCTURAL_SPAN_NAMES.agent)!;
    expect(agentSpan.attributes["ever.cost_usd"]).toBe(0.0042);
    expect(agentSpan.durationMs).toBe(250); // the real generation cost drives the span duration
  });

  it("fills the DETERMINISTIC offline subtree when no usage is reported (creds-free path)", () => {
    const trace = buildStructuralTrace(baseInputs({ agentUsage: undefined }));
    expect(trace.agent).toEqual({
      promptTokens: 0,
      outputTokens: 0,
      provider: "offline",
      model: "offline",
      fallbackHops: 0,
      costUsd: 0,
    });
    // constrainBackend is omitted (not present) — never fabricated.
    expect("constrainBackend" in trace.agent).toBe(false);
  });

  it("applies cost precedence: explicit generationCostUsd wins over agentUsage.costUsd", () => {
    const trace = buildStructuralTrace(
      baseInputs({ generationCostUsd: 0.99, agentUsage: { costUsd: 0.01 } }),
    );
    expect(trace.agent.costUsd).toBe(0.99);
    const agentSpan = trace.spans.find((s) => s.name === STRUCTURAL_SPAN_NAMES.agent)!;
    expect(agentSpan.attributes["ever.cost_usd"]).toBe(0.99);
  });

  it("clamps a negative generationCostMs to 0 for the agent span duration", () => {
    const trace = buildStructuralTrace(baseInputs({ generationCostMs: -5 }));
    const agentSpan = trace.spans.find((s) => s.name === STRUCTURAL_SPAN_NAMES.agent)!;
    expect(agentSpan.durationMs).toBe(0);
  });

  it("totalMs is the sum of every span duration, and the traceId defaults to dataVersion:seed", () => {
    const trace = buildStructuralTrace(baseInputs({ generationCostMs: 250, cacheHit: "miss" }));
    const expectedTotal = trace.spans.reduce((s, sp) => s + sp.durationMs, 0);
    expect(trace.totalMs).toBe(expectedTotal);
    // route(1)+cache(1)+ground(1)+agent(250)+project(1)+eval(0)+cacheWrite(1) = 255
    expect(trace.totalMs).toBe(255);
    expect(trace.traceId).toBe("dv-abc123:42");
    expect(trace.route).toBe("/jobs");
  });

  it("honours an explicit traceId override", () => {
    const trace = buildStructuralTrace(baseInputs({ traceId: "trace-xyz" }));
    expect(trace.traceId).toBe("trace-xyz");
  });

  it("is deterministic — identical inputs yield a byte-identical trace (golden-snapshot, Principle 3)", () => {
    const a = buildStructuralTrace(baseInputs());
    const b = buildStructuralTrace(baseInputs());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("the default sink is a no-op that never throws", () => {
    const fn = vi.fn(NOOP_GENERATION_TRACE_SINK);
    expect(() => fn(buildStructuralTrace(baseInputs()))).not.toThrow();
    expect(fn).toHaveReturnedWith(undefined);
  });
});
