/**
 * cache-key cohort ISOLATION + the two-layer similarity floor.
 *
 * These tests close mutants that survived mutation testing of the runtime cache:
 *
 *  - cache/key.ts · canonicalVisitor: each coarse cohort dimension (stage / device /
 *    referrerCohort) MUST fold into the composite key. Dropping any one of them lets two
 *    DIFFERENT cohorts collide on the same storage key — a cross-cohort render leak (§10
 *    Listing 3, 032 FR-007/NFR-009). The prior cohort suite only proved `role` + `region`
 *    fold in, so a mutant that zeroed `stage`, `device`, or `referrerCohort` SURVIVED.
 *
 *  - cache/two-layer.ts · clampSimilarity: a policy `semanticThreshold` outside [0,1] MUST be
 *    clamped — an unclamped floor > 1 would reject every L2 candidate (or a floor < 0 accept
 *    everything). Removing the clamp SURVIVED because no prior test drove an out-of-band floor
 *    through a real L2 probe.
 *
 * Real algorithm, no IO: `cacheKey`/`canonicalizeKey` are pure; the two-layer probe runs over the
 * in-memory UnstorageCacheProvider with the toy embedder.
 */

import { describe, it, expect } from "vitest";
import {
  cacheKey,
  canonicalizeKey,
  TwoLayerCache,
  UnstorageCacheProvider,
} from "../src/index.js";
import type { CacheKey, CachePolicy, VisitorClass } from "../src/index.js";
import { makeFakeGrounding, planFor } from "./fakes.js";

function keyFor(visitorClass: VisitorClass, over: Partial<CacheKey> = {}): CacheKey {
  return {
    route: "/jobs",
    resolvedIntent: { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" },
    audience: "human-html",
    visitorClass,
    dataVersion: "dv0",
    modelVersion: "m0",
    kitVersion: "k0",
    ...over,
  };
}

/** A fully-populated coarse class so each dimension can be varied in isolation. */
const FULL_CLASS: VisitorClass = {
  locale: "en-US",
  role: "backend-eng",
  device: "mobile",
  referrerCohort: "search",
  region: "EU",
  stage: "senior",
};

describe("cache/key cohort isolation — every coarse dimension folds into the key (032 §10 FR-007)", () => {
  it("two classes differing ONLY by `stage` produce DIFFERENT keys (no cross-stage collision)", () => {
    const senior = keyFor({ ...FULL_CLASS, stage: "senior" });
    const junior = keyFor({ ...FULL_CLASS, stage: "junior" });
    // The dimension must reach BOTH the canonical encoding and the hash.
    expect(canonicalizeKey(senior)).not.toBe(canonicalizeKey(junior));
    expect(cacheKey(senior)).not.toBe(cacheKey(junior));
    // ...and the encoding actually carries the stage value (so a "drop stage" mutant is visibly red).
    expect(canonicalizeKey(senior)).toContain("senior");
  });

  it("two classes differing ONLY by `device` produce DIFFERENT keys (no cross-device collision)", () => {
    const mobile = keyFor({ ...FULL_CLASS, device: "mobile" });
    const desktop = keyFor({ ...FULL_CLASS, device: "desktop" });
    expect(canonicalizeKey(mobile)).not.toBe(canonicalizeKey(desktop));
    expect(cacheKey(mobile)).not.toBe(cacheKey(desktop));
    expect(canonicalizeKey(mobile)).toContain("mobile");
  });

  it("two classes differing ONLY by `referrerCohort` produce DIFFERENT keys (no cross-referrer collision)", () => {
    const search = keyFor({ ...FULL_CLASS, referrerCohort: "search" });
    const social = keyFor({ ...FULL_CLASS, referrerCohort: "social" });
    expect(canonicalizeKey(search)).not.toBe(canonicalizeKey(social));
    expect(cacheKey(search)).not.toBe(cacheKey(social));
    expect(canonicalizeKey(search)).toContain("search");
  });

  it("a same coarse class still HITS identically (the isolation does not over-fragment)", () => {
    const a = keyFor({ ...FULL_CLASS });
    const b = keyFor({ ...FULL_CLASS });
    expect(cacheKey(a)).toBe(cacheKey(b));
  });
});

describe("cache/two-layer clampSimilarity — an out-of-band threshold is clamped into [0,1]", () => {
  const semanticPolicy = (semanticThreshold: number): CachePolicy => ({
    exactMatchOnly: false,
    namespace: "shared",
    semanticThreshold,
  });

  it("a threshold ABOVE 1 is clamped to 1 — an identical-query L2 entry still serves (no reject-all)", async () => {
    const provider = new UnstorageCacheProvider();
    const grounding = makeFakeGrounding({ withEmbed: true });
    const cache = new TwoLayerCache(provider, grounding);
    const plan = planFor("clamped-high");

    // Fill key A (filter team=robotics) under a sane floor with the query "jobs robotics".
    await cache.fill(keyFor(FULL_CLASS), semanticPolicy(0.5), plan, "jobs robotics");

    // Probe a DIFFERENT exact key B (filter team=design) so L1 MISSES, but with the IDENTICAL semantic
    // query "jobs robotics" → the L2 cosine is exactly 1.0. The probe floor is an absurd 1.5: with the
    // clamp, 1.5 → 1.0 and `1.0 >= 1.0` serves the L2 entry; WITHOUT the clamp, minSimilarity stays 1.5
    // and `1.0 >= 1.5` is impossible → the mutant turns this into a miss.
    const otherKey = keyFor(FULL_CLASS, {
      resolvedIntent: { collection: "jobs", filters: { team: "design" }, locale: "en-US" },
    });
    const l2 = await cache.probe(otherKey, semanticPolicy(1.5), "jobs robotics");
    expect(l2.hit).toBe(true);
    expect(l2.via).toBe("l2");
    expect(l2.plan).toEqual(plan);
  });
});
