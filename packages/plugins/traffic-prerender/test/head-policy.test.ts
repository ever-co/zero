/**
 * HeadPolicy (012 §8.1, FR-006/010/016, research D2/D3; data-model §4) — the richer head bound over
 * the runtime's fixed top-20.
 *
 * REAL tests (drive `selectPrebakeTargetsWithPolicy` + `reproducibleKey` over real artifacts/manifests,
 * no mocks):
 *   - coverage-target stops at ~90% on a power-law curve (1 hot route + a long tail);
 *   - the hard cap (200, clamped) is honoured on a FLAT curve so the bake stays bounded (FR-016);
 *   - `bakeBudgetMs` truncates the head by cumulative generation cost;
 *   - a cold-start `seed` pre-warms the manifest-valid seed routes on an EMPTY summary (D3);
 *   - DEFAULT (no policy) === the runtime's top-20 (`selectPrebakeTargets`) — no regression;
 *   - `reproducibleKey` is STABLE across two runs of the same inputs and CHANGES when the dataVersion
 *     (or the policy / the head order) changes (FR-010, NFR-005).
 */

import { describe, it, expect } from "vitest";
import {
  selectPrebakeTargetsWithPolicy,
  reproducibleKey,
  selectPrebakeTargets,
  DEFAULT_HEAD_POLICY,
  type TrafficArtifact,
  type RouteManifest,
  type RouteDemand,
} from "../src/index.js";

/** A RouteDemand row with sensible defaults (only `route`/`requestCount`/`generationCostMs` vary here). */
function row(route: string, requestCount: number, over: Partial<RouteDemand> = {}): RouteDemand {
  return {
    route,
    requestCount,
    lastSeen: "2026-06-16T00:00:00.000Z",
    tierHits: {},
    generationCostMs: 0,
    ...over,
  };
}

function artifact(routes: RouteDemand[]): TrafficArtifact {
  return { version: "1", generatedAt: "2026-06-16T00:00:00.000Z", routes };
}

function manifestOf(patterns: string[]): RouteManifest {
  return { version: "1", routes: patterns.map((pattern) => ({ pattern, parameterized: false })) };
}

describe("selectPrebakeTargetsWithPolicy — coverage target (power-law)", () => {
  it("stops once ~90% of total demand is covered (the hot head, not the long tail)", () => {
    // 1 dominant route (900) + a long tail of 100 routes (1 each) ⇒ total 1000. coverage 0.90 ⇒ the
    // head should be just the hot route once it alone covers 90%.
    const tail = Array.from({ length: 100 }, (_, i) => row(`/t${i}`, 1));
    const art = artifact([row("/hot", 900), ...tail]);
    const man = manifestOf(["/hot", ...tail.map((r) => r.route)]);

    const { targets, coverage } = selectPrebakeTargetsWithPolicy(art, man, { coverageTarget: 0.9 });

    expect(targets[0]!.route).toBe("/hot");
    expect(coverage).toBeGreaterThanOrEqual(0.9);
    // The hot route alone already covers 90%, so the head is tiny — NOT the whole tail.
    expect(targets.length).toBeLessThan(5);
  });

  it("a higher coverage target pulls in more of the tail", () => {
    const tail = Array.from({ length: 50 }, (_, i) => row(`/t${i}`, 10));
    const art = artifact([row("/hot", 500), ...tail]); // total 1000
    const man = manifestOf(["/hot", ...tail.map((r) => r.route)]);

    const low = selectPrebakeTargetsWithPolicy(art, man, { coverageTarget: 0.5 });
    const high = selectPrebakeTargetsWithPolicy(art, man, { coverageTarget: 0.95 });
    expect(high.targets.length).toBeGreaterThan(low.targets.length);
  });
});

describe("selectPrebakeTargetsWithPolicy — hard cap on a flat curve (FR-016)", () => {
  it("never exceeds maxRoutes even when the curve is flat and coverage is unreachable in few routes", () => {
    // 500 routes of EQUAL demand ⇒ a perfectly flat curve. Even at coverage 0.90 you'd need ~450
    // routes — but the cap bounds it. maxRoutes 50 ⇒ head is exactly 50.
    const flat = Array.from({ length: 500 }, (_, i) => row(`/f${i}`, 100));
    const art = artifact(flat);
    const man = manifestOf(flat.map((r) => r.route));

    const { targets } = selectPrebakeTargetsWithPolicy(art, man, { coverageTarget: 0.9, maxRoutes: 50 });
    expect(targets).toHaveLength(50);
  });

  it("clamps an over-large maxRoutes to the absolute ceiling (200)", () => {
    const flat = Array.from({ length: 1000 }, (_, i) => row(`/f${i}`, 1));
    const art = artifact(flat);
    const man = manifestOf(flat.map((r) => r.route));
    // Ask for 5000 — the absolute ceiling clamps the head to 200 (FR-016, never unbounded).
    const { targets } = selectPrebakeTargetsWithPolicy(art, man, { coverageTarget: 1, maxRoutes: 5000 });
    expect(targets).toHaveLength(200);
  });
});

describe("selectPrebakeTargetsWithPolicy — bake budget", () => {
  it("truncates the head once the cumulative generation cost would exceed bakeBudgetMs", () => {
    // 10 routes, each 100ms to bake, descending demand. Budget 250ms ⇒ only the first 2 fit (200ms);
    // the 3rd would push to 300 > 250, so it is excluded.
    const rows = Array.from({ length: 10 }, (_, i) => row(`/r${i}`, 1000 - i, { generationCostMs: 100 }));
    const art = artifact(rows);
    const man = manifestOf(rows.map((r) => r.route));

    const { targets } = selectPrebakeTargetsWithPolicy(art, man, {
      coverageTarget: 1,
      maxRoutes: 200,
      bakeBudgetMs: 250,
    });
    expect(targets).toHaveLength(2);
  });
});

describe("selectPrebakeTargetsWithPolicy — cold-start seed (D3)", () => {
  it("pre-warms the manifest-valid seed routes when the summary is empty", () => {
    const art = artifact([]); // no recorded demand yet
    const man = manifestOf(["/", "/jobs", "/about"]);
    const { targets, coverage } = selectPrebakeTargetsWithPolicy(art, man, {
      coverageTarget: 0.9,
      maxRoutes: 200,
      seed: ["/", "/jobs", "/ghost"], // /ghost is NOT in the manifest → dropped
    });
    expect(targets.map((t) => t.route).sort()).toEqual(["/", "/jobs"]);
    expect(coverage).toBe(0); // seeded routes have zero recorded demand
  });

  it("a seed is ignored once there IS demand (the demand head wins)", () => {
    const art = artifact([row("/hot", 100)]);
    const man = manifestOf(["/hot", "/seed"]);
    const { targets } = selectPrebakeTargetsWithPolicy(art, man, { seed: ["/seed"] });
    expect(targets.map((t) => t.route)).toEqual(["/hot"]);
  });
});

describe("selectPrebakeTargetsWithPolicy — DEFAULT === runtime top-20 (no regression)", () => {
  it("with NO policy returns exactly selectPrebakeTargets(artifact, manifest)", () => {
    // 30 routes of descending demand ⇒ the runtime default head is the top 20.
    const rows = Array.from({ length: 30 }, (_, i) => row(`/r${String(i).padStart(2, "0")}`, 1000 - i));
    const art = artifact(rows);
    const man = manifestOf(rows.map((r) => r.route));

    const policyHead = selectPrebakeTargetsWithPolicy(art, man).targets.map((t) => t.route);
    const runtimeHead = selectPrebakeTargets(art, man).map((t) => t.route);
    expect(policyHead).toEqual(runtimeHead);
    expect(policyHead).toHaveLength(20); // DEFAULT_PREBAKE_HEAD
  });
});

describe("reproducibleKey — deterministic + change-detecting (FR-010, NFR-005)", () => {
  it("is identical for two runs of the same artifact (same repo → same head)", () => {
    const rows = Array.from({ length: 40 }, (_, i) => row(`/r${i}`, 100 - i));
    const art = artifact(rows);
    const man = manifestOf(rows.map((r) => r.route));

    const a = selectPrebakeTargetsWithPolicy(art, man, DEFAULT_HEAD_POLICY, "data@abc");
    const b = selectPrebakeTargetsWithPolicy(art, man, DEFAULT_HEAD_POLICY, "data@abc");
    expect(a.reproducibleKey).toBe(b.reproducibleKey);
    // Same head across two distinct manifests carrying the same routes (portability, scenario 7).
    const man2 = manifestOf([...rows.map((r) => r.route)].reverse());
    const c = selectPrebakeTargetsWithPolicy(art, man2, DEFAULT_HEAD_POLICY, "data@abc");
    expect(c.reproducibleKey).toBe(a.reproducibleKey);
  });

  it("CHANGES when the dataVersion changes (a different committed repo → a different key)", () => {
    const rows = [row("/a", 3), row("/b", 2), row("/c", 1)];
    const art = artifact(rows);
    const man = manifestOf(["/a", "/b", "/c"]);
    const v1 = selectPrebakeTargetsWithPolicy(art, man, DEFAULT_HEAD_POLICY, "data@v1").reproducibleKey;
    const v2 = selectPrebakeTargetsWithPolicy(art, man, DEFAULT_HEAD_POLICY, "data@v2").reproducibleKey;
    expect(v1).not.toBe(v2);
  });

  it("CHANGES when the head order changes (the key folds the ranking, not just the set)", () => {
    const k1 = reproducibleKey(["/a", "/b"], "data@x", DEFAULT_HEAD_POLICY);
    const k2 = reproducibleKey(["/b", "/a"], "data@x", DEFAULT_HEAD_POLICY);
    expect(k1).not.toBe(k2);
  });

  it("CHANGES when the policy bound changes (a different head is a different identity)", () => {
    const k1 = reproducibleKey(["/a"], "data@x", { coverageTarget: 0.9, maxRoutes: 200 });
    const k2 = reproducibleKey(["/a"], "data@x", { coverageTarget: 0.5, maxRoutes: 200 });
    expect(k1).not.toBe(k2);
  });
});
