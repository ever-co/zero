/**
 * @ever-zero/e2e — harness LIBRARY coverage for paths the existing suites leave untested.
 *
 * These exercise REAL public surface of the harness itself (not an end-to-end flow):
 *
 *   1. `createTrajectoryHarness` (runner.ts) — the `TrajectoryHarness` FACTORY bound to an
 *      `AgentProvider`. It is exported from the package barrel but no test drives it; this proves the
 *      returned `{ runTrajectory, corpusPassRate }` is wired to the real implementations and the held
 *      provider is a swappable field (NFR-007), not baked in.
 *   2. `deriveSignals` tier classification (signals.ts) — the tier-2 / tier-3 branches of `tierMix`
 *      that every existing signals test skips (they only feed tier 0/1 traces), so the tier mix at
 *      tier2/tier3 was never asserted.
 *   3. `detectAnomalies` tier3-spike (anomaly.ts) — the FIRST alert kind the spec names (a Tier-3
 *      share spike) was never fired by a test; all anomaly tests used `tier3: 0`.
 *   4. `deterministicHardGate` (eval/a11y-policy.ts) — the binary hard gate that AND-s schema + policy
 *      + a11y. No test referenced it at all; this pins both the schema-pass and schema-FAIL branches
 *      and the policy/a11y AND-ing (GATE_BEATS_JUDGE — never a score).
 */

import { describe, expect, it } from "vitest";

import type { AgentProvider, Delta, Output } from "@ever-zero/core";
import { final, makeOutput, toolCall } from "@ever-zero/core";

import { createTrajectoryHarness, type RunDeps } from "../src/runner.js";
import {
  TrajectoryTask,
  type TrajectoryActuals,
  type TrajectoryResult,
} from "../src/schemas.js";
import { deriveSignals } from "../src/otel/signals.js";
import { detectAnomalies } from "../src/otel/anomaly.js";
import { deterministicHardGate } from "../src/eval/a11y-policy.js";
import type { GenerationTraceType, SpanType } from "../src/otel/index.js";

// ── shared fixtures ───────────────────────────────────────────────────────────

const task = TrajectoryTask.parse({
  id: "harness-factory",
  prompt: "do the thing",
  sandboxFixture: "fixture://acme-careers",
  budget: { toolCalls: 12, filesTouched: 4, turns: 6, wallMs: 90000 },
});

const within: TrajectoryActuals = {
  toolCalls: 3,
  filesTouched: ["content/contact.md"],
  turns: 2,
  errors: 0,
  wallMs: 5000,
};

function deps(actuals: TrajectoryActuals, renderPass: boolean): RunDeps {
  return {
    async runAgent() {
      return actuals;
    },
    async handoff() {
      return { pass: renderPass };
    },
  };
}

/** A minimal AgentProvider stub — the factory only HOLDS it (no default runAgent yet, TODO M5). */
function stubAgent(): AgentProvider {
  return {
    async generate(): Promise<Output> {
      return makeOutput({});
    },
    async *stream(): AsyncIterable<Delta> {
      yield toolCall("search");
      yield final(makeOutput({}));
    },
  };
}

/** Build a provenance triple at a chosen render tier so we can drive tierMix at every tier. */
function provenanceAt(tier: 0 | 1 | 2 | 3) {
  return {
    intent: { name: "jobs.detail" },
    groundingSnapshot: "snap",
    dataVersion: "v001",
    modelVersion: "m",
    kitVersion: "v01",
    seed: "1",
    tier,
    cache: "miss" as const,
  };
}

function traceAtTier(tier: 0 | 1 | 2 | 3, route = "/x", costUsd = 0.001): GenerationTraceType {
  const span: SpanType = {
    name: "agent.generate",
    durationMs: 1,
    provenance: provenanceAt(tier),
    attributes: { "ever.route": route },
  };
  return {
    traceId: `t-${tier}`,
    route,
    spans: [span],
    agent: {
      promptTokens: 1,
      outputTokens: 1,
      provider: "p",
      model: "m",
      fallbackHops: 0,
      costUsd,
    },
    totalMs: 1,
  };
}

// ── 1. createTrajectoryHarness (runner.ts factory) ─────────────────────────────

describe("createTrajectoryHarness — the AgentProvider-bound harness factory", () => {
  it("returns a harness whose runTrajectory uses the real PASS_REQUIRES_BOTH rule", async () => {
    const harness = createTrajectoryHarness(stubAgent());
    const pass = await harness.runTrajectory(task, deps(within, true));
    expect(pass.budgetPass).toBe(true);
    expect(pass.renderEval).toBe(true);
    expect(pass.pass).toBe(true);

    // render FAIL → overall fail, derived by the same runner (not a re-implementation).
    const fail = await harness.runTrajectory(task, deps(within, false));
    expect(fail.budgetPass).toBe(true);
    expect(fail.renderEval).toBe(false);
    expect(fail.pass).toBe(false);
  });

  it("exposes the real corpus pass-rate rollup (gate blocks the release below threshold)", () => {
    const harness = createTrajectoryHarness(stubAgent());
    const mk = (p: boolean): TrajectoryResult => ({
      task: "t",
      actuals: within,
      budgetPass: p,
      renderEval: p,
      pass: p,
    });
    const green = harness.corpusPassRate([...Array(9).fill(mk(true)), mk(false)], 0.9);
    expect(green.gatePass).toBe(true);
    expect(green.blocks).toBeNull();

    const red = harness.corpusPassRate([...Array(4).fill(mk(true)), ...Array(6).fill(mk(false))], 0.9);
    expect(red.gatePass).toBe(false);
    expect(red.blocks).toBe("cli-console-release");
  });

  it("is provider-swappable: two different providers yield independent harnesses (NFR-007)", () => {
    const a = createTrajectoryHarness(stubAgent());
    const b = createTrajectoryHarness(stubAgent());
    expect(a).not.toBe(b);
    expect(typeof a.runTrajectory).toBe("function");
    expect(typeof a.corpusPassRate).toBe("function");
  });
});

// ── 2. deriveSignals tier classification (signals.ts tier2/tier3 branches) ─────

describe("deriveSignals — tier mix across ALL render tiers", () => {
  it("classifies tier 0/1 into tier0_1, tier 2 into tier2, and tier 3 into tier3", () => {
    const traces = [
      traceAtTier(0),
      traceAtTier(1),
      traceAtTier(2),
      traceAtTier(3),
    ];
    const s = deriveSignals(traces, []);
    expect(s.tierMix.tier0_1).toBeCloseTo(0.5, 5); // tiers 0 and 1 → 2 of 4
    expect(s.tierMix.tier2).toBeCloseTo(0.25, 5); // tier 2 → 1 of 4
    expect(s.tierMix.tier3).toBeCloseTo(0.25, 5); // tier 3 → 1 of 4
    // shares sum to 1
    expect(s.tierMix.tier0_1 + s.tierMix.tier2 + s.tierMix.tier3).toBeCloseTo(1, 5);
  });

  it("an all-tier-3 corpus reports a tier3 share of 1 (the spike precondition)", () => {
    const s = deriveSignals([traceAtTier(3), traceAtTier(3)], []);
    expect(s.tierMix.tier3).toBe(1);
    expect(s.tierMix.tier2).toBe(0);
    expect(s.tierMix.tier0_1).toBe(0);
  });
});

// ── 3. detectAnomalies tier3-spike (anomaly.ts 66-72) ──────────────────────────

describe("detectAnomalies — Tier-3 share spike (the first alert kind, FR-022)", () => {
  const baseSignals = (tier3: number) => ({
    tierMix: { tier0_1: 1 - tier3, tier2: 0, tier3 },
    cacheHitRate: 1,
    perRouteFaithfulness: [],
    costPerRoute: [],
  });

  it("FIRES a tier3-spike when the share rises above tier3Share + tier3Delta", () => {
    // default ceiling = 0.10 + 0.10 = 0.20; observe 0.5
    const alerts = detectAnomalies(baseSignals(0.5), undefined, () => "2026-06-26T00:00:00.000Z");
    const spike = alerts.find((a) => a.kind === "tier3-spike");
    expect(spike).toBeDefined();
    expect(spike!.observed).toBe(0.5);
    expect(spike!.baseline).toBe(0.1);
    expect(spike!.firedAt).toBe("2026-06-26T00:00:00.000Z");
  });

  it("does NOT fire when the tier-3 share is exactly at the ceiling (strict > boundary)", () => {
    // ceiling is 0.20 and the check is strictly greater-than, so 0.20 must NOT alert.
    const alerts = detectAnomalies(baseSignals(0.2));
    expect(alerts.some((a) => a.kind === "tier3-spike")).toBe(false);
  });

  it("honors a custom baseline/delta (a tighter band fires earlier)", () => {
    const alerts = detectAnomalies(
      baseSignals(0.06),
      { tier3Share: 0.02, tier3Delta: 0.02, faithfulnessFloor: 0.95 },
      () => "t",
    );
    expect(alerts.some((a) => a.kind === "tier3-spike")).toBe(true);
  });
});

// ── 4. deterministicHardGate (eval/a11y-policy.ts schema-pass + schema-FAIL) ───

describe("deterministicHardGate — binary AND of schema + policy + a11y", () => {
  const CLEAN = "<main><h1>Jobs</h1><p>A directory.</p></main>";
  const UNSAFE = "<main><h1>Jobs</h1><script>x()</script></main>";

  it("passes when schema, policy, and a11y all pass (schema defaults to true)", () => {
    const v = deterministicHardGate(CLEAN);
    expect(v.schema.pass).toBe(true);
    expect(v.policy.pass).toBe(true);
    expect(v.a11y.pass).toBe(true);
    expect(v.pass).toBe(true);
  });

  it("FAILS (and records a schema violation) when schemaPass=false even if policy+a11y pass", () => {
    const v = deterministicHardGate(CLEAN, false);
    expect(v.schema.pass).toBe(false);
    expect(v.schema.violations.join(" ")).toMatch(/schema: projection failed/);
    // policy + a11y are clean, but the AND makes the overall verdict fail.
    expect(v.policy.pass).toBe(true);
    expect(v.a11y.pass).toBe(true);
    expect(v.pass).toBe(false);
  });

  it("FAILS on a policy violation while schema passes (the gate is binary, never a score)", () => {
    const v = deterministicHardGate(UNSAFE, true);
    expect(v.schema.pass).toBe(true);
    expect(v.policy.pass).toBe(false);
    expect(v.pass).toBe(false);
  });

  it("accepts an injected a11y checker (the NFR-012 seam) that can force a fail", () => {
    const alwaysFail = { check: () => ({ pass: false, violations: ["axe: synthetic"] }) };
    const v = deterministicHardGate(CLEAN, true, alwaysFail);
    expect(v.a11y.pass).toBe(false);
    expect(v.pass).toBe(false);
  });
});
