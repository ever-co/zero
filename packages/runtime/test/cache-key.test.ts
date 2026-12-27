/**
 * The composite cache key (§10 Listing 3) — the bi-modal invariant (FR-025) and tag derivation.
 *
 * Tests the REAL `cacheKey` / `canonicalizeKey` algorithm: two intents that differ ONLY by filter
 * insertion order MUST hash identically, and the ONE field that legitimately differs between a
 * human and an agent request is `audience` (acceptance scenario #7).
 */

import { describe, it, expect } from "vitest";
import { cacheKey, canonicalizeKey, dataTag, routeTag } from "../src/index.js";
import type { CacheKey } from "../src/index.js";

function baseKey(over: Partial<CacheKey> = {}): CacheKey {
  return {
    route: "/jobs",
    resolvedIntent: {
      collection: "jobs",
      filters: { team: "robotics", level: "senior" },
      locale: "en-US",
    },
    audience: "human-html",
    visitorClass: { locale: "en-US", role: "anon" },
    dataVersion: "dv0",
    modelVersion: "m0",
    kitVersion: "k0",
    ...over,
  };
}

describe("cacheKey (§10 Listing 3)", () => {
  it("is stable and order-independent over the intent filter set (FR-025)", () => {
    const a = baseKey({
      resolvedIntent: { collection: "jobs", filters: { team: "robotics", level: "senior" }, locale: "en-US" },
    });
    const b = baseKey({
      // same filters, reversed insertion order
      resolvedIntent: { collection: "jobs", filters: { level: "senior", team: "robotics" }, locale: "en-US" },
    });
    expect(canonicalizeKey(a)).toBe(canonicalizeKey(b));
    expect(cacheKey(a)).toBe(cacheKey(b));
  });

  it("produces a hex sha-256 digest", () => {
    expect(cacheKey(baseKey())).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs when ANY keyed field differs (data/model/kit/audience/route)", () => {
    const base = cacheKey(baseKey());
    expect(cacheKey(baseKey({ dataVersion: "dv1" }))).not.toBe(base);
    expect(cacheKey(baseKey({ modelVersion: "m1" }))).not.toBe(base);
    expect(cacheKey(baseKey({ kitVersion: "k1" }))).not.toBe(base);
    expect(cacheKey(baseKey({ audience: "agent-json" }))).not.toBe(base);
    expect(cacheKey(baseKey({ route: "/people" }))).not.toBe(base);
  });

  it("human GET and agent call share the key family, differing ONLY in audience (scenario #7)", () => {
    // Same route/intent/visitor/versions; the human reads html, the agent reads json.
    const human = baseKey({ audience: "human-html" });
    const agent = baseKey({ audience: "agent-json" });

    // The keys differ (audience is a key field) ...
    expect(cacheKey(human)).not.toBe(cacheKey(agent));

    // ... but ONLY because of audience: zero the audience and they are bit-for-bit identical.
    expect(canonicalizeKey({ ...human, audience: "crawler" })).toBe(
      canonicalizeKey({ ...agent, audience: "crawler" }),
    );
  });

  it("derives data + route invalidation tags", () => {
    expect(dataTag("dv0")).toBe("data:dv0");
    expect(routeTag("/jobs")).toBe("route:/jobs");
  });
});
