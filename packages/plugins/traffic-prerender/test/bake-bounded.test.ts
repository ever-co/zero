/**
 * Bake bounded (012 NFR-001/FR-016) — "seconds, not 30 minutes" on a large catalogue.
 *
 * A 100k-route synthetic manifest + a power-law artifact: `selectPrebakeTargetsWithPolicy` MUST return
 * a head no larger than the cap and MUST do it in seconds — proving the head size, not the total
 * route count, bounds the bake (NFR-001, FR-016). This is a REAL run over real data (no mocks).
 */

import { describe, it, expect } from "vitest";
import {
  selectPrebakeTargetsWithPolicy,
  type TrafficArtifact,
  type RouteManifest,
  type RouteDemand,
} from "../src/index.js";

describe("selectPrebakeTargetsWithPolicy — bounded on a 100k-route catalogue (NFR-001/FR-016)", () => {
  it("returns <= maxRoutes in seconds on a 100k catalogue", () => {
    const N = 100_000;
    const rows: RouteDemand[] = new Array(N);
    const patterns: { pattern: string; parameterized: false }[] = new Array(N);
    for (let i = 0; i < N; i++) {
      const route = `/r/${i}`;
      // A power law: a few very hot routes, a vast cheap tail (requestCount decreasing).
      rows[i] = {
        route,
        requestCount: i < 50 ? 1_000_000 - i : Math.max(1, 1000 - (i % 1000)),
        lastSeen: "2026-06-16T00:00:00.000Z",
        tierHits: {},
        generationCostMs: 5,
      };
      patterns[i] = { pattern: route, parameterized: false };
    }
    const artifact: TrafficArtifact = { version: "1", generatedAt: "2026-06-16T00:00:00.000Z", routes: rows };
    const manifest: RouteManifest = { version: "1", routes: patterns };

    const t0 = performance.now();
    const { targets, coverage } = selectPrebakeTargetsWithPolicy(artifact, manifest, {
      coverageTarget: 0.9,
      maxRoutes: 200,
    });
    const elapsedMs = performance.now() - t0;

    // The head is bounded by the cap, NOT the 100k catalogue (FR-016).
    expect(targets.length).toBeLessThanOrEqual(200);
    expect(targets.length).toBeGreaterThan(0);
    expect(coverage).toBeGreaterThan(0);
    // Selection is an in-memory rank/scan: sub-second on an idle machine, 1.35 s in a busy in-cluster
    // CI pod. 5 s still holds NFR-001's "seconds"; a quadratic slip on 100k routes
    // would take minutes.
    expect(elapsedMs).toBeLessThan(5000);
  });
});
