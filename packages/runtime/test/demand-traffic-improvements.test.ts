/**
 * Additive hardening of the demand ledger + traffic rollup (028 §8.1; FR-002/013/014/016).
 *
 * Covers the NEW, backward-compatible seams added to the demand and traffic units:
 *  - DemandSpool bounded capacity (oldest-event eviction), drainUpTo, isEmpty, clear, drop count.
 *  - DemandHarvester.harvestResolvedHit + the default-harvester override seam.
 *  - normalizeIntent / lowFaithfulness defensive coercion (non-string raw, non-finite score).
 *  - INTENT_SCRUB_PATTERNS / DEMAND_EVENT_KINDS / isUnmetSignal / isDemandEvent.
 *  - TrafficRecorder cost coercion, get/routes/reset.
 *  - rollup options (version / compare / validate), safeValidateArtifact, the strict schema.
 *
 * Every assertion exercises behavior that DID NOT exist before, or pins prior behavior as a default,
 * so nothing here weakens the existing suites.
 */

import { describe, it, expect, vi } from "vitest";
import {
  DemandSpool,
  DemandHarvester,
  normalizeIntent,
  lowFaithfulness,
  routeMiss,
  INTENT_SCRUB_PATTERNS,
  DEMAND_EVENT_KINDS,
  DEMAND_LEDGER_VERSION,
  isUnmetSignal,
  isDemandEvent,
  defaultDemandHarvester,
  setDefaultDemandHarvester,
  harvest,
  TrafficRecorder,
  rollup,
  validateArtifact,
  safeValidateArtifact,
  TrafficArtifactSchema,
  StrictTrafficArtifactSchema,
  RouteDemandSchema,
  TRAFFIC_ARTIFACT_VERSION,
  RenderTier,
} from "../src/index.js";
import type { DemandSignal, DemandEvent, RouteDemand } from "../src/index.js";

// ---------------------------------------------------------------------------
// DemandSpool — new bounds + helpers (defaults preserve prior unbounded behavior)
// ---------------------------------------------------------------------------

describe("DemandSpool bounds + helpers (additive)", () => {
  it("is UNBOUNDED by default (prior behavior) — capacity() is undefined, nothing dropped", () => {
    const spool = new DemandSpool();
    for (let i = 0; i < 1000; i++) spool.append(routeMiss(`/a${i}`));
    expect(spool.capacity()).toBeUndefined();
    expect(spool.size()).toBe(1000);
    expect(spool.dropped()).toBe(0);
  });

  it("a positive maxEvents caps retention by evicting the OLDEST events (ring buffer)", () => {
    const spool = new DemandSpool({ maxEvents: 3 });
    spool.append(routeMiss("/1"));
    spool.append(routeMiss("/2"));
    spool.append(routeMiss("/3"));
    spool.append(routeMiss("/4")); // evicts /1
    expect(spool.capacity()).toBe(3);
    expect(spool.size()).toBe(3);
    expect(spool.dropped()).toBe(1);
    expect(spool.peek().map((e) => e.intent)).toEqual(["2", "3", "4"]);
  });

  it("a non-positive / non-finite maxEvents falls back to UNBOUNDED (never mis-caps)", () => {
    expect(new DemandSpool({ maxEvents: 0 }).capacity()).toBeUndefined();
    expect(new DemandSpool({ maxEvents: -5 }).capacity()).toBeUndefined();
    expect(new DemandSpool({ maxEvents: Number.NaN }).capacity()).toBeUndefined();
    expect(new DemandSpool({ maxEvents: Number.POSITIVE_INFINITY }).capacity()).toBeUndefined();
  });

  it("maxEvents is truncated to an integer", () => {
    expect(new DemandSpool({ maxEvents: 2.9 }).capacity()).toBe(2);
  });

  it("drainUpTo drains the oldest N and leaves the rest; no/zero limit drains all", () => {
    const spool = new DemandSpool();
    for (let i = 1; i <= 5; i++) spool.append(routeMiss(`/${i}`));
    const first2 = spool.drainUpTo(2);
    expect(first2.map((e) => e.intent)).toEqual(["1", "2"]);
    expect(spool.size()).toBe(3);
    expect(spool.drainUpTo().map((e) => e.intent)).toEqual(["3", "4", "5"]); // undefined => all
    expect(spool.isEmpty()).toBe(true);
  });

  it("isEmpty + clear behave as documented (clear keeps the drop count)", () => {
    const spool = new DemandSpool({ maxEvents: 1 });
    expect(spool.isEmpty()).toBe(true);
    spool.append(routeMiss("/a"));
    spool.append(routeMiss("/b")); // drops /a
    expect(spool.isEmpty()).toBe(false);
    spool.clear();
    expect(spool.isEmpty()).toBe(true);
    expect(spool.size()).toBe(0);
    expect(spool.dropped()).toBe(1); // drop count survives clear
  });
});

// ---------------------------------------------------------------------------
// DemandHarvester — resolved-hit + default-harvester override
// ---------------------------------------------------------------------------

describe("DemandHarvester.harvestResolvedHit (additive supply-side capture)", () => {
  it("appends a normalized resolved-hit carrying traffic meta, fire-and-forget", () => {
    const spool = new DemandSpool();
    const h = new DemandHarvester(spool);
    const ret = h.harvestResolvedHit("/Jobs/Robotics", { tier: 1, cost: 0 });
    expect(ret).toBeUndefined();
    const ev = spool.peek()[0]!;
    expect(ev.kind).toBe("resolved-hit");
    expect(ev.intent).toBe("jobs robotics"); // normalized, not the raw url
    expect(ev.meta).toEqual({ tier: 1, cost: 0 });
  });

  it("omits meta when not supplied", () => {
    const spool = new DemandSpool();
    new DemandHarvester(spool).harvestResolvedHit("/about");
    expect(spool.peek()[0]!.meta).toBeUndefined();
  });

  it("never throws even if the sink throws (NFR-006)", () => {
    const h = new DemandHarvester({ append: vi.fn(() => { throw new Error("disk full"); }) });
    expect(() => h.harvestResolvedHit("/x", { tier: 0 })).not.toThrow();
  });
});

describe("default harvester override seam (additive)", () => {
  it("setDefaultDemandHarvester swaps the module default that harvest() uses", () => {
    const original = defaultDemandHarvester();
    try {
      const spool = new DemandSpool();
      const replacement = new DemandHarvester(spool);
      expect(setDefaultDemandHarvester(replacement)).toBe(replacement);
      expect(defaultDemandHarvester()).toBe(replacement);
      const event: DemandEvent = { kind: "route-miss", intent: "x", at: "now" };
      harvest(event); // module-level convenience now targets the replacement spool
      expect(spool.size()).toBe(1);
    } finally {
      setDefaultDemandHarvester(original); // restore so other suites are unaffected
    }
  });
});

// ---------------------------------------------------------------------------
// signals — defensive coercion + exposed scrub patterns/constants
// ---------------------------------------------------------------------------

describe("normalizeIntent / lowFaithfulness defensive coercion (additive)", () => {
  it("normalizeIntent coerces a non-string raw to '' instead of throwing", () => {
    // @ts-expect-error — exercising the runtime guard against malformed upstream input
    expect(normalizeIntent(undefined)).toBe("");
    // @ts-expect-error
    expect(normalizeIntent(null)).toBe("");
    // @ts-expect-error
    expect(normalizeIntent(123)).toBe("");
    expect(normalizeIntent("")).toBe("");
  });

  it("lowFaithfulness coerces a non-finite score to 0 (poison-proof ledger)", () => {
    expect(lowFaithfulness("/p", Number.NaN).meta).toEqual({ faithfulness: 0 });
    expect(lowFaithfulness("/p", Number.POSITIVE_INFINITY).meta).toEqual({ faithfulness: 0 });
    // a finite score is unchanged (prior behavior preserved)
    expect(lowFaithfulness("/p", 0.41).meta).toEqual({ faithfulness: 0.41 });
  });

  it("lowFaithfulness merges extraMeta UNDER the canonical faithfulness field", () => {
    const ev = lowFaithfulness("/p", 0.3, "now", { judge: "j1", faithfulness: 9 });
    expect(ev.meta).toEqual({ judge: "j1", faithfulness: 0.3 }); // canonical wins
  });

  it("INTENT_SCRUB_PATTERNS is a frozen, non-empty pattern list reused by normalizeIntent", () => {
    expect(Object.isFrozen(INTENT_SCRUB_PATTERNS)).toBe(true);
    expect(INTENT_SCRUB_PATTERNS.length).toBeGreaterThan(0);
    // every entry is { pattern: RegExp, replace: string }
    for (const p of INTENT_SCRUB_PATTERNS) {
      expect(p.pattern).toBeInstanceOf(RegExp);
      expect(typeof p.replace).toBe("string");
    }
  });
});

describe("demand kind constants + guards (additive)", () => {
  it("DEMAND_EVENT_KINDS lists the four unmet signals plus resolved-hit", () => {
    expect([...DEMAND_EVENT_KINDS]).toEqual([
      "route-miss",
      "search-no-result",
      "agent-absent-resource",
      "low-faithfulness",
      "resolved-hit",
    ]);
  });

  it("DEMAND_LEDGER_VERSION is a stable version string", () => {
    expect(typeof DEMAND_LEDGER_VERSION).toBe("string");
    expect(DEMAND_LEDGER_VERSION.length).toBeGreaterThan(0);
  });

  it("isUnmetSignal accepts only the four §8.1 signals (excludes resolved-hit + junk)", () => {
    expect(isUnmetSignal("route-miss")).toBe(true);
    expect(isUnmetSignal("low-faithfulness")).toBe(true);
    expect(isUnmetSignal("resolved-hit")).toBe(false);
    expect(isUnmetSignal("nope")).toBe(false);
    expect(isUnmetSignal(undefined)).toBe(false);
  });

  it("isDemandEvent validates the structural shape of a (possibly untrusted) event", () => {
    expect(isDemandEvent({ kind: "route-miss", intent: "x", at: "now" })).toBe(true);
    expect(isDemandEvent({ kind: "resolved-hit", intent: "x", at: "now" })).toBe(true);
    expect(isDemandEvent({ kind: "bad", intent: "x", at: "now" })).toBe(false);
    expect(isDemandEvent({ kind: "route-miss", intent: 5, at: "now" })).toBe(false);
    expect(isDemandEvent(null)).toBe(false);
    expect(isDemandEvent("string")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// TrafficRecorder — cost coercion + new peek helpers
// ---------------------------------------------------------------------------

function signal(over: Partial<DemandSignal> = {}): DemandSignal {
  return {
    route: "/jobs",
    routeKeyFamily: "/jobs::jobs::::en-US",
    intent: { locale: "en-US" },
    tier: RenderTier.Synthesis,
    cacheHit: "miss",
    generationCostMs: 10,
    at: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

describe("TrafficRecorder cost coercion + peek helpers (additive)", () => {
  it("ignores non-finite / negative costs instead of poisoning the cumulative total", () => {
    const rec = new TrafficRecorder();
    rec.record(signal({ generationCostMs: Number.NaN }));
    rec.record(signal({ generationCostMs: -50 }));
    rec.record(signal({ generationCostMs: 30, generationCostUsd: Number.POSITIVE_INFINITY }));
    const d = rec.get("/jobs")!;
    expect(d.requestCount).toBe(3); // count still increments per request
    expect(d.generationCostMs).toBe(30); // only the one finite, positive cost counted
    expect(d.generationCostUsd).toBeUndefined(); // infinite usd ignored => omitted
  });

  it("keeps the latest lastSeen and ignores a non-string at", () => {
    const rec = new TrafficRecorder();
    rec.record(signal({ at: "2026-01-01T00:00:00.000Z" }));
    rec.record(signal({ at: "2026-03-01T00:00:00.000Z" }));
    // @ts-expect-error — malformed upstream at must not clobber a good lastSeen
    rec.record(signal({ at: 12345 }));
    expect(rec.get("/jobs")!.lastSeen).toBe("2026-03-01T00:00:00.000Z");
  });

  it("get() returns undefined for an unrecorded route; routes() lists recorded routes", () => {
    const rec = new TrafficRecorder();
    rec.record(signal({ route: "/a" }));
    rec.record(signal({ route: "/b" }));
    expect(rec.get("/missing")).toBeUndefined();
    expect(rec.routes().sort()).toEqual(["/a", "/b"]);
    expect(rec.size()).toBe(2);
  });

  it("reset() clears all recorded demand", () => {
    const rec = new TrafficRecorder();
    rec.record(signal());
    expect(rec.size()).toBe(1);
    rec.reset();
    expect(rec.size()).toBe(0);
    expect(rec.get("/jobs")).toBeUndefined();
  });

  it("snapshot still records tier hits and prebake marks (prior behavior preserved)", () => {
    const rec = new TrafficRecorder();
    rec.record(signal({ tier: RenderTier.CachedGen }));
    rec.record(signal({ tier: RenderTier.CachedGen }));
    rec.markPrebakeCandidate("/jobs");
    const d = rec.snapshot()[0]!;
    expect(d.tierHits[RenderTier.CachedGen]).toBe(2);
    expect(d.prebakeCandidate).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// rollup — new options + safe validation + strict schema
// ---------------------------------------------------------------------------

describe("rollup options + validation (additive; defaults reproduce prior behavior)", () => {
  function recorderWith(routes: string[]): TrafficRecorder {
    const rec = new TrafficRecorder();
    for (const r of routes) rec.record(signal({ route: r, routeKeyFamily: `${r}::::::` }));
    return rec;
  }

  it("defaults: version === TRAFFIC_ARTIFACT_VERSION, routes sorted ascending by path, validated", () => {
    const artifact = rollup(recorderWith(["/c", "/a", "/b"]));
    expect(artifact.version).toBe(TRAFFIC_ARTIFACT_VERSION);
    expect(artifact.routes.map((r) => r.route)).toEqual(["/a", "/b", "/c"]);
  });

  it("a custom version is stamped without changing anything else", () => {
    const artifact = rollup(recorderWith(["/a"]), undefined, "2026-01-01T00:00:00.000Z", {
      version: "2",
    });
    expect(artifact.version).toBe("2");
  });

  it("a custom comparator controls route order (e.g. descending)", () => {
    const artifact = rollup(recorderWith(["/a", "/b", "/c"]), undefined, undefined, {
      compare: (x: RouteDemand, y: RouteDemand) => y.route.localeCompare(x.route),
    });
    expect(artifact.routes.map((r) => r.route)).toEqual(["/c", "/b", "/a"]);
  });

  it("validate:false skips in-process validation (opt-out only)", () => {
    // Even with validation off the produced shape is still schema-valid here; this asserts the path
    // runs without throwing and produces the same artifact.
    const artifact = rollup(recorderWith(["/a"]), undefined, "2026-01-01T00:00:00.000Z", {
      validate: false,
    });
    expect(validateArtifact(artifact)).toEqual(artifact);
  });

  it("throws a TypeError on a missing/invalid recorder (input validation)", () => {
    // @ts-expect-error — exercising the runtime guard
    expect(() => rollup(undefined)).toThrow(TypeError);
    // @ts-expect-error
    expect(() => rollup({})).toThrow(/snapshot/);
  });

  it("safeValidateArtifact returns ok:true for a valid artifact, ok:false (with ZodError) otherwise", () => {
    const artifact = rollup(recorderWith(["/a"]));
    const good = safeValidateArtifact(artifact);
    expect(good.ok).toBe(true);

    const bad = safeValidateArtifact({ version: "1", generatedAt: "now" /* routes missing */ });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.issues.length).toBeGreaterThan(0);
  });

  it("the permissive schema accepts a loose timestamp; the STRICT schema rejects it", () => {
    const loose = {
      version: "1",
      generatedAt: "now", // not ISO
      routes: [],
    };
    expect(safeValidateArtifact(loose, TrafficArtifactSchema).ok).toBe(true);
    expect(safeValidateArtifact(loose, StrictTrafficArtifactSchema).ok).toBe(false);

    const strictGood = {
      version: "1",
      generatedAt: "2026-01-01T00:00:00.000Z",
      routes: [
        {
          route: "/a",
          requestCount: 1,
          lastSeen: "2026-01-01T00:00:00.000Z",
          tierHits: { 3: 1 },
          generationCostMs: 10,
        },
      ],
    };
    expect(safeValidateArtifact(strictGood, StrictTrafficArtifactSchema).ok).toBe(true);
  });

  it("RouteDemandSchema validates a single row in isolation (reusable)", () => {
    const row = {
      route: "/a",
      requestCount: 2,
      lastSeen: "2026-01-01T00:00:00.000Z",
      tierHits: { 1: 2 },
      generationCostMs: 5,
    };
    expect(RouteDemandSchema.safeParse(row).success).toBe(true);
    expect(RouteDemandSchema.safeParse({ ...row, requestCount: -1 }).success).toBe(false);
  });
});
