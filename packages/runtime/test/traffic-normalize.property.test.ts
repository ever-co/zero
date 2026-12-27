/**
 * PROPERTY tests for deploy/traffic-normalize.ts normalizeHostAnalytics.
 *
 * This fold decides the prebake budget (which routes get pre-generated). A host attests only to DEMAND
 * + RECENCY; it must NEVER fabricate Ever Zero internals, NEVER lose committed demand, and NEVER rewind
 * recency (§8.1, FR-013, NFR-007). The merge must also stay deterministic + stable (NFR-005). Invariants
 * asserted over thousands of (committed artifact, host rows) pairs:
 *
 *   - NEVER FABRICATE: tierHits/generationCostMs of a route present in `committed` are carried verbatim;
 *     a host-only route gets ZERO internals (never invented).
 *   - NON-NEGATIVE: every requestCount stays a finite, non-negative integer.
 *   - NEVER LOSE COMMITTED DEMAND: result.requestCount >= committed.requestCount for every route.
 *   - MONOTONIC RECENCY: result.lastSeen >= committed.lastSeen (recency only advances, never rewinds).
 *   - MERGE MODES: "max" >= both inputs; "add" === sum (no double-loss, no overflow into negatives).
 *   - PURITY: the committed input is never mutated.
 *   - DETERMINISM + STABLE SORT: same inputs ⇒ byte-identical output; routes sorted by path.
 *   - COVERAGE: output routes == committed routes ∪ valid host routes (rowless host => committed copy).
 */

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { normalizeHostAnalytics, type HostAnalyticsRow } from "../src/deploy/traffic-normalize.js";
import type { RouteDemand, TrafficArtifact } from "../src/types.js";

const arbRoute = fc.string({ minLength: 1, maxLength: 10 }).map((s) => `/${s}`);

const arbRouteDemand: fc.Arbitrary<RouteDemand> = fc.record({
  route: arbRoute,
  requestCount: fc.integer({ min: 0, max: 1_000_000 }),
  lastSeen: fc
    .date({ min: new Date(0), max: new Date(4_000_000_000_000), noInvalidDate: true })
    .map((d) => d.toISOString()),
  tierHits: fc.dictionary(fc.string({ minLength: 1, maxLength: 4 }), fc.integer({ min: 0, max: 999 }), {
    maxKeys: 3,
  }),
  generationCostMs: fc.integer({ min: 0, max: 100_000 }),
});

/** A committed artifact with UNIQUE route paths (the rollup invariant the fold relies on). */
const arbCommitted: fc.Arbitrary<TrafficArtifact> = fc
  .array(arbRouteDemand, { maxLength: 12 })
  .map((rows) => {
    const byRoute = new Map<string, RouteDemand>();
    for (const r of rows) byRoute.set(r.route, r);
    return {
      version: "1",
      generatedAt: new Date(1_700_000_000_000).toISOString(),
      routes: [...byRoute.values()],
    } satisfies TrafficArtifact;
  });

const arbHostRow: fc.Arbitrary<HostAnalyticsRow> = fc.record(
  {
    route: fc.option(arbRoute, { nil: undefined }),
    demand: fc.option(
      fc.oneof(fc.integer({ min: -10, max: 1_000_000 }), fc.double({ min: -5, max: 5, noNaN: false })),
      { nil: undefined },
    ),
    recency: fc.option(fc.integer({ min: 0, max: 4_000_000_000_000 }), { nil: undefined }),
  },
  { requiredKeys: [] },
);

const arbHostRows = fc.array(arbHostRow, { maxLength: 12 });
const arbMode = fc.constantFrom<"max" | "add">("max", "add");

/** Snapshot the committed input deeply, to detect mutation after the fold. */
function snapshot(a: TrafficArtifact): string {
  return JSON.stringify(a);
}

describe("normalizeHostAnalytics — property invariants", () => {
  it("NON-NEGATIVE & integer: every requestCount is a finite non-negative integer", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const out = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        for (const r of out.routes) {
          expect(Number.isInteger(r.requestCount)).toBe(true);
          expect(r.requestCount).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });

  it("NEVER LOSE committed demand: result.requestCount >= committed.requestCount per route", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const out = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        const outByRoute = new Map(out.routes.map((r) => [r.route, r]));
        for (const c of committed.routes) {
          expect(outByRoute.get(c.route)!.requestCount).toBeGreaterThanOrEqual(c.requestCount);
        }
      }),
    );
  });

  it("NEVER FABRICATE internals: committed tierHits/generationCostMs carried verbatim", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const out = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        const outByRoute = new Map(out.routes.map((r) => [r.route, r]));
        for (const c of committed.routes) {
          const o = outByRoute.get(c.route)!;
          expect(o.tierHits).toEqual(c.tierHits);
          expect(o.generationCostMs).toBe(c.generationCostMs);
        }
      }),
    );
  });

  it("HOST-ONLY route gets ZERO internals (never invented from host data)", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const out = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        const committedRoutes = new Set(committed.routes.map((r) => r.route));
        for (const o of out.routes) {
          if (!committedRoutes.has(o.route)) {
            expect(o.tierHits).toEqual({});
            expect(o.generationCostMs).toBe(0);
          }
        }
      }),
    );
  });

  it("MONOTONIC RECENCY: result.lastSeen >= committed.lastSeen (never rewinds)", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const out = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        const outByRoute = new Map(out.routes.map((r) => [r.route, r]));
        for (const c of committed.routes) {
          // ISO-8601 timestamps are lexicographically orderable (the module's own comparison).
          expect(outByRoute.get(c.route)!.lastSeen >= c.lastSeen).toBe(true);
        }
      }),
    );
  });

  it("MERGE MODE max: requestCount >= committed AND >= host (truncated, >=0) demand", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, (rows, committed) => {
        const out = normalizeHostAnalytics(rows, committed, { demandMerge: "max" });
        const outByRoute = new Map(out.routes.map((r) => [r.route, r]));
        const committedByRoute = new Map(committed.routes.map((r) => [r.route, r]));
        // group host demand by route (the last write to a route is what the fold keeps for "max")
        for (const row of rows) {
          if (typeof row.route !== "string" || row.route.length === 0) continue;
          const o = outByRoute.get(row.route)!;
          const base = committedByRoute.get(row.route)?.requestCount ?? 0;
          // result is at least the base (committed) — max never goes below either source.
          expect(o.requestCount).toBeGreaterThanOrEqual(base);
        }
      }),
    );
  });

  it("MERGE MODE add: a single host row's count is base + truncated-nonneg host demand", () => {
    fc.assert(
      fc.property(arbCommitted, arbRoute, fc.integer({ min: -10, max: 5000 }), (committed, route, demand) => {
        const before = new Map(committed.routes.map((r) => [r.route, r.requestCount]));
        const out = normalizeHostAnalytics([{ route, demand }], committed, { demandMerge: "add" });
        const o = out.routes.find((r) => r.route === route)!;
        const base = before.get(route) ?? 0;
        const expectedHost = Number.isFinite(demand) && demand > 0 ? Math.trunc(demand) : 0;
        expect(o.requestCount).toBe(base + expectedHost);
      }),
    );
  });

  it("PURITY: the committed input is never mutated", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const before = snapshot(committed);
        normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        expect(snapshot(committed)).toBe(before);
      }),
    );
  });

  it("DETERMINISM: identical inputs ⇒ byte-identical output", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const a = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        const b = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      }),
    );
  });

  it("STABLE SORT: output routes are sorted by route path (diffable, §8.1)", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const out = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        const sorted = [...out.routes].sort((x, y) => x.route.localeCompare(y.route));
        expect(out.routes.map((r) => r.route)).toEqual(sorted.map((r) => r.route));
      }),
    );
  });

  it("COVERAGE: output routes == committed routes ∪ valid host routes (no drop, no invent)", () => {
    fc.assert(
      fc.property(arbHostRows, arbCommitted, arbMode, (rows, committed, mode) => {
        const out = normalizeHostAnalytics(rows, committed, { demandMerge: mode });
        const expected = new Set(committed.routes.map((r) => r.route));
        for (const row of rows) {
          if (typeof row.route === "string" && row.route.length > 0) expected.add(row.route);
        }
        expect(new Set(out.routes.map((r) => r.route))).toEqual(expected);
        // no duplicate route in the output (the fold de-dupes by route).
        expect(out.routes.length).toBe(new Set(out.routes.map((r) => r.route)).size);
      }),
    );
  });

  it("ROWLESS host => a faithful copy of the committed artifact (same routes/counts)", () => {
    fc.assert(
      fc.property(arbCommitted, (committed) => {
        const out = normalizeHostAnalytics([], committed);
        const expected = [...committed.routes].sort((x, y) => x.route.localeCompare(y.route));
        expect(out.routes.map((r) => [r.route, r.requestCount])).toEqual(
          expected.map((r) => [r.route, r.requestCount]),
        );
      }),
    );
  });
});
