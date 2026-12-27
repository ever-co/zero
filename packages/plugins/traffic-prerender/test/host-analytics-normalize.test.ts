/**
 * normalizeHostAnalytics (012 §8.1, FR-013, NFR-005/007) — the runtime-owned merge of host analytics
 * into the committed in-repo artifact (the deploy-cloudflare TODO(M3) target, re-exported here).
 *
 * REAL tests (drive the real runtime normaliser):
 *   - host rows ADD demand + ADVANCE recency; the runtime keeps authority;
 *   - Ever Zero-internal fields (`tierHits`, `generationCostMs`) are NEVER fabricated from host data (NFR-007);
 *   - SOURCE PARITY: a `request-log` artifact and an equivalent host-normalised one drive a BYTE-IDENTICAL
 *     ranking + head (FR-013/NFR-005) — the invariant the prebake decision depends on;
 *   - a host-only route (no committed counterpart) ranks with zero internals (no fabrication);
 *   - a host row without a route is dropped.
 */

import { describe, it, expect } from "vitest";
import {
  normalizeHostAnalytics,
  selectPrebakeTargets,
  type TrafficArtifact,
  type RouteManifest,
  type RouteDemand,
} from "../src/index.js";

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
function art(routes: RouteDemand[]): TrafficArtifact {
  return { version: "1", generatedAt: "2026-06-16T00:00:00.000Z", routes };
}
function manifestOf(patterns: string[]): RouteManifest {
  return { version: "1", routes: patterns.map((pattern) => ({ pattern, parameterized: false })) };
}

describe("normalizeHostAnalytics — merge keeps runtime authority (FR-013/NFR-007)", () => {
  it("advances demand (max) + recency from the host, carries Ever Zero internals untouched", () => {
    const committed = art([
      row("/jobs", 10, { tierHits: { 0: 10 }, generationCostMs: 250, lastSeen: "2026-06-16T00:00:00.000Z" }),
    ]);
    const hostRows = [{ route: "/jobs", demand: 999, recency: Date.parse("2026-06-17T00:00:00.000Z") }];

    const merged = normalizeHostAnalytics(hostRows, committed);
    const jobs = merged.routes.find((r) => r.route === "/jobs")!;
    // Demand: the host's larger view wins (two views of one traffic; not double-counted).
    expect(jobs.requestCount).toBe(999);
    // Recency: advanced to the host's newer bucket.
    expect(jobs.lastSeen).toBe("2026-06-17T00:00:00.000Z");
    // Ever Zero internals carried VERBATIM — the host cannot attest to these (NFR-007).
    expect(jobs.tierHits).toEqual({ 0: 10 });
    expect(jobs.generationCostMs).toBe(250);
  });

  it("never rewinds committed recency to an OLDER host bucket", () => {
    const committed = art([row("/a", 5, { lastSeen: "2026-06-16T12:00:00.000Z" })]);
    const merged = normalizeHostAnalytics(
      [{ route: "/a", demand: 5, recency: Date.parse("2026-06-15T00:00:00.000Z") }],
      committed,
    );
    expect(merged.routes[0]!.lastSeen).toBe("2026-06-16T12:00:00.000Z"); // kept the newer committed one
  });

  it("a host-only route ranks with zero internals (no fabrication)", () => {
    const committed = art([row("/known", 3)]);
    const merged = normalizeHostAnalytics([{ route: "/host-only", demand: 7 }], committed);
    const hostOnly = merged.routes.find((r) => r.route === "/host-only")!;
    expect(hostOnly.requestCount).toBe(7);
    expect(hostOnly.tierHits).toEqual({}); // never fabricated
    expect(hostOnly.generationCostMs).toBe(0);
  });

  it("drops a host row without a route (nothing to merge)", () => {
    const committed = art([row("/a", 1)]);
    const merged = normalizeHostAnalytics([{ demand: 100 }, { route: "", demand: 50 }], committed);
    expect(merged.routes.map((r) => r.route)).toEqual(["/a"]); // unchanged
  });

  it("the 'add' strategy sums a disjoint host source", () => {
    const committed = art([row("/a", 10)]);
    const merged = normalizeHostAnalytics([{ route: "/a", demand: 5 }], committed, { demandMerge: "add" });
    expect(merged.routes[0]!.requestCount).toBe(15);
  });
});

describe("normalizeHostAnalytics — SOURCE PARITY (FR-013/NFR-005)", () => {
  it("a request-log artifact and an equivalent host-normalised one yield a BYTE-IDENTICAL head", () => {
    // The committed request-log view (the authority): three routes with known demand.
    const requestLog = art([row("/a", 300), row("/b", 200), row("/c", 100)]);
    const manifest = manifestOf(["/a", "/b", "/c"]);

    // An empty committed base + host rows carrying the SAME demand (a host that observed identical
    // traffic). After normalisation the ranking the prebaker computes must be the SAME.
    const emptyBase = art([]);
    const hostRows = [
      { route: "/a", demand: 300 },
      { route: "/b", demand: 200 },
      { route: "/c", demand: 100 },
    ];
    const hostNormalised = normalizeHostAnalytics(hostRows, emptyBase);

    const headFromLog = selectPrebakeTargets(requestLog, manifest, 3).map((t) => ({
      route: t.route,
      requestCount: t.requestCount,
    }));
    const headFromHost = selectPrebakeTargets(hostNormalised, manifest, 3).map((t) => ({
      route: t.route,
      requestCount: t.requestCount,
    }));

    // Identical ranking + counts ⇒ the prebake decision is identical regardless of source (FR-013).
    expect(headFromHost).toEqual(headFromLog);
  });
});
