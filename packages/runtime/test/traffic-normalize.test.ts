/**
 * the host-analytics NORMALISER (§8.1, FR-013, NFR-007).
 *
 * Drives the REAL `normalizeHostAnalytics()` (deploy/traffic-normalize.ts) — the runtime-owned merge
 * of optional host analytics into the committed `TrafficArtifact`. This module previously had ~4% stmt
 * / 0% fn coverage. These tests exercise the actual function and pin the load-bearing invariants:
 *  - the committed log is the base; host rows only ADD demand + ADVANCE recency (never rewind);
 *  - Ever Zero-internal fields (tierHits/generationCostMs) are CARRIED untouched, never fabricated (NFR-007);
 *  - the "max" (two views) vs "add" (disjoint source) demand-merge strategies;
 *  - a host-only route creates a fresh ZERO-internal row (no fabricated internals);
 *  - rows without a route, with non-finite/negative demand, are dropped/coerced;
 *  - the output is route-sorted + the input is never mutated; version/timestamp overrides.
 *
 * No I/O — a pure transform over plain artifacts.
 */

import { describe, it, expect } from "vitest";
import {
  normalizeHostAnalytics,
  type HostAnalyticsRow,
} from "../src/deploy/traffic-normalize.js";
import { TRAFFIC_ARTIFACT_VERSION } from "../src/index.js";
import type { RouteDemand, TrafficArtifact } from "../src/index.js";

function row(over: Partial<RouteDemand> & { route: string }): RouteDemand {
  return {
    route: over.route,
    requestCount: over.requestCount ?? 10,
    lastSeen: over.lastSeen ?? "2026-01-01T00:00:00.000Z",
    tierHits: over.tierHits ?? { 0: 3, 1: 7 },
    generationCostMs: over.generationCostMs ?? 1234,
  };
}

function artifact(routes: RouteDemand[]): TrafficArtifact {
  return {
    version: TRAFFIC_ARTIFACT_VERSION,
    generatedAt: "2026-01-01T00:00:00.000Z",
    routes,
  };
}

describe("normalizeHostAnalytics — fold host analytics into the committed traffic artifact (FR-013)", () => {
  it('default "max" merge takes the larger of host vs committed demand (two views, not additive)', () => {
    const committed = artifact([row({ route: "/jobs", requestCount: 10 })]);
    const hostRows: HostAnalyticsRow[] = [{ route: "/jobs", demand: 25 }];
    const out = normalizeHostAnalytics(hostRows, committed);
    expect(out.routes).toHaveLength(1);
    expect(out.routes[0]!.requestCount).toBe(25); // max(10, 25)

    // When the committed count is larger it wins (never lose the in-repo count).
    const out2 = normalizeHostAnalytics([{ route: "/jobs", demand: 4 }], committed);
    expect(out2.routes[0]!.requestCount).toBe(10); // max(10, 4)
  });

  it('"add" merge sums host + committed demand (a disjoint host source)', () => {
    const committed = artifact([row({ route: "/jobs", requestCount: 10 })]);
    const out = normalizeHostAnalytics([{ route: "/jobs", demand: 25 }], committed, {
      demandMerge: "add",
    });
    expect(out.routes[0]!.requestCount).toBe(35);
  });

  it("carries Ever Zero-internal fields (tierHits/generationCostMs) UNTOUCHED — never fabricated (NFR-007)", () => {
    const committed = artifact([
      row({ route: "/jobs", requestCount: 10, tierHits: { 3: 9 }, generationCostMs: 999 }),
    ]);
    const out = normalizeHostAnalytics([{ route: "/jobs", demand: 50 }], committed);
    expect(out.routes[0]!.tierHits).toEqual({ 3: 9 });
    expect(out.routes[0]!.generationCostMs).toBe(999);
    expect(out.routes[0]!.requestCount).toBe(50); // only demand changed
  });

  it("advances lastSeen ONLY when the host bucket is newer (never rewinds committed recency)", () => {
    const committed = artifact([
      row({ route: "/jobs", lastSeen: "2026-06-01T00:00:00.000Z" }),
    ]);
    // A NEWER host recency advances lastSeen.
    const newer = new Date("2026-06-15T00:00:00.000Z").getTime();
    const advanced = normalizeHostAnalytics([{ route: "/jobs", recency: newer }], committed);
    expect(advanced.routes[0]!.lastSeen).toBe("2026-06-15T00:00:00.000Z");

    // An OLDER host recency leaves the committed lastSeen untouched.
    const older = new Date("2026-05-01T00:00:00.000Z").getTime();
    const kept = normalizeHostAnalytics([{ route: "/jobs", recency: older }], committed);
    expect(kept.routes[0]!.lastSeen).toBe("2026-06-01T00:00:00.000Z");
  });

  it("ignores a non-finite recency (NaN/Infinity) — leaves lastSeen untouched", () => {
    const committed = artifact([row({ route: "/jobs", lastSeen: "2026-06-01T00:00:00.000Z" })]);
    const out = normalizeHostAnalytics(
      [{ route: "/jobs", recency: Number.NaN }, { route: "/jobs", recency: Infinity }],
      committed,
    );
    expect(out.routes[0]!.lastSeen).toBe("2026-06-01T00:00:00.000Z");
  });

  it("a host-only route (no committed counterpart) creates a fresh ZERO-internal row", () => {
    const committed = artifact([row({ route: "/jobs", requestCount: 10 })]);
    const newer = new Date("2026-06-15T00:00:00.000Z").getTime();
    const out = normalizeHostAnalytics(
      [{ route: "/pricing", demand: 7, recency: newer }],
      committed,
    );
    const pricing = out.routes.find((r) => r.route === "/pricing")!;
    expect(pricing.requestCount).toBe(7);
    expect(pricing.tierHits).toEqual({}); // no fabricated internals
    expect(pricing.generationCostMs).toBe(0);
    expect(pricing.lastSeen).toBe("2026-06-15T00:00:00.000Z"); // host recency (newer than epoch)
  });

  it("drops a host row without a route and one with an empty-string route (nothing to merge)", () => {
    const committed = artifact([row({ route: "/jobs", requestCount: 10 })]);
    const out = normalizeHostAnalytics(
      [
        { demand: 99 } as HostAnalyticsRow,
        { route: "", demand: 99 },
        { route: "/jobs", demand: 12 },
      ],
      committed,
    );
    // Only the /jobs row merged; no phantom routes created.
    expect(out.routes.map((r) => r.route)).toEqual(["/jobs"]);
    expect(out.routes[0]!.requestCount).toBe(12);
  });

  it("coerces a negative / non-finite / non-number host demand to 0 (toCount guard)", () => {
    const committed = artifact([row({ route: "/jobs", requestCount: 5 })]);
    // "add" so a coerced 0 is observable (max would just keep 5 anyway).
    const out = normalizeHostAnalytics(
      [
        { route: "/jobs", demand: -3 },
        { route: "/jobs", demand: Number.NaN },
        { route: "/jobs", demand: "20" as unknown as number },
        { route: "/jobs", demand: 2.9 },
      ],
      committed,
      { demandMerge: "add" },
    );
    // -3→0, NaN→0, "20"→0 (not a number), 2.9→trunc 2. Sum on top of 5: 5+0+0+0+2 = 7.
    expect(out.routes[0]!.requestCount).toBe(7);
  });

  it("sorts the output routes by path and never mutates the committed input", () => {
    const committed = artifact([
      row({ route: "/zeta", requestCount: 1 }),
      row({ route: "/alpha", requestCount: 1 }),
    ]);
    const before = JSON.stringify(committed);
    const out = normalizeHostAnalytics([{ route: "/mid", demand: 3 }], committed);
    expect(out.routes.map((r) => r.route)).toEqual(["/alpha", "/mid", "/zeta"]);
    // Input untouched (new artifact returned).
    expect(JSON.stringify(committed)).toBe(before);
    expect(out).not.toBe(committed);
  });

  it("honours version/generatedAt overrides, else carries the committed stamp", () => {
    const committed = artifact([row({ route: "/jobs" })]);
    const overridden = normalizeHostAnalytics([], committed, {
      version: "9",
      generatedAt: "2030-01-01T00:00:00.000Z",
    });
    expect(overridden.version).toBe("9");
    expect(overridden.generatedAt).toBe("2030-01-01T00:00:00.000Z");

    const carried = normalizeHostAnalytics([], committed);
    expect(carried.version).toBe(TRAFFIC_ARTIFACT_VERSION);
    expect(carried.generatedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("an empty host-row set returns the committed rows verbatim (route-sorted)", () => {
    const committed = artifact([
      row({ route: "/b", requestCount: 2 }),
      row({ route: "/a", requestCount: 1 }),
    ]);
    const out = normalizeHostAnalytics([], committed);
    expect(out.routes.map((r) => r.route)).toEqual(["/a", "/b"]);
    expect(out.routes[0]!.requestCount).toBe(1);
  });
});
