/**
 * diffHeads → PromotionEvent[] (012 §76.6, FR-008; data-model §8) — the reviewer's enter/leave-the-head
 * diff.
 *
 * REAL tests (pure over two ordered head lists):
 *   - a route in next-not-prev → `promote` (`demand-rose`) carrying its toRank;
 *   - a route in prev-not-next → `demote` (`demand-fell`) carrying its fromRank;
 *   - a demoted route NOT in the manifest → `content-removed` (the phantom-routes edge case);
 *   - a promoted SEEDED route → `seed`;
 *   - a route in BOTH heads emits nothing (it stayed baked);
 *   - events are returned in a stable, diffable order (promotes then demotes, by rank).
 */

import { describe, it, expect } from "vitest";
import { diffHeads, type PrebakeTarget } from "../src/index.js";

/** An ordered head from a list of routes (rank = index). requestCount is irrelevant to the diff. */
function head(routes: string[]): PrebakeTarget[] {
  return routes.map((route) => ({ route, requestCount: 0, prebakeCandidate: false }));
}

describe("diffHeads — promote / demote (FR-008)", () => {
  it("a route entering the head is a promote (demand-rose) with its toRank", () => {
    const prev = head(["/a", "/b"]);
    const next = head(["/a", "/b", "/c"]);
    const events = diffHeads(prev, next);
    expect(events).toEqual([{ route: "/c", kind: "promote", toRank: 2, reason: "demand-rose" }]);
  });

  it("a route leaving the head is a demote (demand-fell) with its fromRank", () => {
    const prev = head(["/a", "/b", "/c"]);
    const next = head(["/a", "/b"]);
    const events = diffHeads(prev, next);
    expect(events).toEqual([{ route: "/c", kind: "demote", fromRank: 2, reason: "demand-fell" }]);
  });

  it("a route in BOTH heads emits no event (it stayed baked — a rank shift is not a promote/demote)", () => {
    const prev = head(["/a", "/b"]);
    const next = head(["/b", "/a"]); // same set, swapped order
    expect(diffHeads(prev, next)).toEqual([]);
  });
});

describe("diffHeads — reason attribution", () => {
  it("a demoted route absent from the manifest is content-removed (phantom-routes edge case)", () => {
    const prev = head(["/a", "/gone"]);
    const next = head(["/a"]);
    const events = diffHeads(prev, next, { manifestRoutes: ["/a"] }); // /gone no longer exists
    expect(events).toEqual([{ route: "/gone", kind: "demote", fromRank: 1, reason: "content-removed" }]);
  });

  it("a demoted route STILL in the manifest is demand-fell (it exists; demand dropped)", () => {
    const prev = head(["/a", "/cold"]);
    const next = head(["/a"]);
    const events = diffHeads(prev, next, { manifestRoutes: ["/a", "/cold"] });
    expect(events[0]!.reason).toBe("demand-fell");
  });

  it("a promoted SEEDED route is attributed to seed (cold-start), not demand-rose", () => {
    const prev = head([]);
    const next = head(["/", "/jobs"]);
    const events = diffHeads(prev, next, { seededRoutes: ["/", "/jobs"] });
    expect(events.map((e) => e.reason)).toEqual(["seed", "seed"]);
    expect(events.every((e) => e.kind === "promote")).toBe(true);
  });
});

describe("diffHeads — stable, diffable order", () => {
  it("returns promotes first (by toRank) then demotes (by fromRank)", () => {
    // prev: a,b,c,d ; next: a,e,f (b,c,d demoted; e,f promoted).
    const prev = head(["/a", "/b", "/c", "/d"]);
    const next = head(["/a", "/e", "/f"]);
    const events = diffHeads(prev, next, { manifestRoutes: ["/a", "/b", "/c", "/d", "/e", "/f"] });

    const kinds = events.map((e) => e.kind);
    // All promotes come before all demotes.
    expect(kinds.indexOf("demote")).toBeGreaterThan(kinds.lastIndexOf("promote"));
    // Promotes ordered by toRank: /e (rank 1) then /f (rank 2).
    const promotes = events.filter((e) => e.kind === "promote").map((e) => e.route);
    expect(promotes).toEqual(["/e", "/f"]);
    // Demotes ordered by fromRank: /b (1), /c (2), /d (3).
    const demotes = events.filter((e) => e.kind === "demote").map((e) => e.route);
    expect(demotes).toEqual(["/b", "/c", "/d"]);
  });
});
