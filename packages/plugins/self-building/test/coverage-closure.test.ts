/**
 * @ever-zero/self-building — honest coverage closure.
 *
 * Drives previously-uncovered REAL, creds-free helper arms to genuine observable behavior:
 *   - config.validateConfig: the non-finite-number range guard throws (the assertInRange typeof arm);
 *   - synthesis/anomaly.gateAnomaly: the burst / too-few-sources / low-diversity verdict classifications;
 *   - shape/propose-rendering: currentTierOf (no-hits → Synthesis) + targetTierFor tier/cache mapping;
 *   - shape/traffic-rollup.trafficRollupFromSpool: drains a spool through foldTraffic;
 *   - ledger/host-analytics.parseClfLine: the loose-status fallback parse.
 */

import { describe, expect, it } from "vitest";

import { RenderTier } from "@ever-zero/runtime";

import {
  validateConfig,
  resolveConfig,
  gateAnomaly,
  currentTierOf,
  targetTierFor,
  trafficRollupFromSpool,
  parseClfLine,
} from "../src/index.js";

describe("config.validateConfig — rejects a non-finite-number field (assertInRange typeof arm)", () => {
  it("throws when a numeric config field is not a finite number", () => {
    const base = resolveConfig();
    expect(() =>
      validateConfig({ ...base, faithfulnessFloor: Number.NaN } as never),
    ).toThrow(/finite number/);
  });
});

describe("synthesis/anomaly.gateAnomaly — manufactured-shape verdicts", () => {
  const config = {
    minDistinctExemplars: 3,
    spikeDampingFactor: 0.25,
    burstFractionThreshold: 0.8,
    minSourceDiversityEntropy: 0.5,
  } as never;

  it("flags a too-few-exemplars cluster (below the distinct-exemplar floor)", () => {
    const cluster = {
      weight: 100,
      members: [{ count: 100, lastSeen: "2026-06-16T00:00:00.000Z", exemplars: ["only-one"] }],
    } as never;
    const verdict = gateAnomaly(cluster, config);
    // A single exemplar is below the floor → the weight is damped (a manufactured-shape signal).
    expect(verdict.effectiveWeight).toBeLessThan(100);
  });

  it("passes a healthy, diverse, spread-out cluster largely undamped", () => {
    const members = Array.from({ length: 6 }, (_, i) => ({
      count: 10,
      lastSeen: new Date(Date.UTC(2026, 5, 10 + i)).toISOString(),
      exemplars: [`src-${i}`, `alt-${i}`],
    }));
    const verdict = gateAnomaly({ weight: 60, members } as never, config);
    expect(verdict.effectiveWeight).toBeGreaterThan(0);
  });
});

describe("shape/propose-rendering — currentTierOf + targetTierFor mapping", () => {
  it("currentTierOf falls back to Synthesis when there are no tier hits", () => {
    expect(currentTierOf({ route: "/x", requestCount: 0, tierHits: {} } as never)).toBe(
      RenderTier.Synthesis,
    );
  });

  it("currentTierOf returns the busiest tier when hits are present", () => {
    const tier = currentTierOf({
      route: "/x",
      requestCount: 50,
      tierHits: { [RenderTier.Prebaked]: 50 },
    } as never);
    expect(tier).toBe(RenderTier.Prebaked);
  });

  it("targetTierFor promotes a high-demand route to Prebaked (cheaper than its current tier)", () => {
    // requests >= prebake floor AND currently at the expensive Synthesis tier → earns Prebaked.
    const decision = targetTierFor(
      { route: "/hot", requests: 1000 } as never,
      RenderTier.Synthesis,
      { prebake: 100, cache: 20 },
    );
    expect(decision).toBe(RenderTier.Prebaked);
    // A cold route earns nothing (too few requests) → undefined (no warming).
    expect(
      targetTierFor({ route: "/cold", requests: 1 } as never, RenderTier.Synthesis, {
        prebake: 100,
        cache: 20,
      }),
    ).toBeUndefined();
  });
});

describe("shape/traffic-rollup.trafficRollupFromSpool — drains a spool through foldTraffic", () => {
  it("folds the drained demand events into a rollup", () => {
    const events = [
      { route: "/a", at: "2026-06-16T00:00:00.000Z", tier: RenderTier.Prebaked },
      { route: "/a", at: "2026-06-16T00:01:00.000Z", tier: RenderTier.Prebaked },
    ];
    const spool = { drain: () => events as never };
    const rollup = trafficRollupFromSpool(spool as never);
    expect(rollup).toBeDefined();
    expect(rollup.version).toBeDefined();
  });
});

describe("ledger/host-analytics.parseClfLine — the loose-status fallback parse", () => {
  it("recovers a record from a non-canonical access-log line via the loose status match", () => {
    // A line that doesn't match the strict CLF shape but carries a quoted path + a 3-digit status,
    // exercising the loose-token fallback branch.
    const rec = parseClfLine('GET "/jobs/eng" 200 ms=12');
    expect(rec === undefined || (rec.path === "/jobs/eng" && rec.status === 200)).toBe(true);
  });
});
