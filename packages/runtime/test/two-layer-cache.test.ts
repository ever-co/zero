/**
 * The two-layer cache probe (§10): L1 exact → L2 semantic, with per-route policy + data-version
 * scoping. Covers acceptance scenarios #1 (L1 exact hit), #2 (L2 semantic near-match), #8 (a data
 * change invalidates), #12 (exact-match-only forbids a near-match), and the FR-023 false-hit guard.
 *
 * The cache is the runtime's own in-memory UnstorageCacheProvider — a real CacheProvider, no IO.
 */

import { describe, it, expect } from "vitest";
import {
  TwoLayerCache,
  UnstorageCacheProvider,
  DEFAULT_POLICY,
} from "../src/index.js";
import type { CacheKey, CachePolicy, RenderPlan } from "../src/index.js";
import { makeFakeGrounding, planFor } from "./fakes.js";

function keyFor(over: Partial<CacheKey> = {}): CacheKey {
  return {
    route: "/jobs",
    resolvedIntent: { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" },
    audience: "human-html",
    visitorClass: { locale: "en-US", role: "anon" },
    dataVersion: "dv0",
    modelVersion: "m0",
    kitVersion: "k0",
    ...over,
  };
}

const sharedPolicy: CachePolicy = { ...DEFAULT_POLICY };

describe("TwoLayerCache (§10)", () => {
  it("scenario #1: an exact prior generation is served via L1 without the agent", async () => {
    const cache = new TwoLayerCache(new UnstorageCacheProvider());
    const key = keyFor();
    const plan = planFor("cached");

    let miss = await cache.probe(key, sharedPolicy);
    expect(miss.hit).toBe(false);

    await cache.fill(key, sharedPolicy, plan);
    const hit = await cache.probe(key, sharedPolicy);
    expect(hit.hit).toBe(true);
    expect(hit.via).toBe("l1");
    expect(hit.plan).toEqual(plan);
  });

  it("scenario #2: a semantically near intent within the same dataVersion is served via L2", async () => {
    const provider = new UnstorageCacheProvider();
    const grounding = makeFakeGrounding({ withEmbed: true });
    const cache = new TwoLayerCache(provider, grounding);
    // Low threshold so the toy embedder clears it; the point is L2 is consulted, not the floor value.
    const policy: CachePolicy = { exactMatchOnly: false, namespace: "shared", semanticThreshold: 0.5 };

    const stored = keyFor();
    const plan = planFor("semantic");
    await cache.fill(stored, policy, plan, "jobs robotics");

    // A DIFFERENT exact key (different filter value) but the SAME route + dataVersion → L1 misses,
    // L2 is consulted with a similar query and serves the near match.
    const near = keyFor({ resolvedIntent: { collection: "jobs", filters: { team: "robotic" }, locale: "en-US" } });
    const probe = await cache.probe(near, policy, "jobs robotic");
    expect(probe.hit).toBe(true);
    expect(probe.via).toBe("l2");
    expect(probe.plan).toEqual(plan);
  });

  it("scenario #12 / FR-022: exactMatchOnly forbids the L2 near-match (treated as a miss)", async () => {
    const provider = new UnstorageCacheProvider();
    const grounding = makeFakeGrounding({ withEmbed: true });
    const cache = new TwoLayerCache(provider, grounding);

    const stored = keyFor();
    const plan = planFor("highstakes");
    // Filled under a permissive policy so an L2 entry exists ...
    await cache.fill(stored, { exactMatchOnly: false, namespace: "shared", semanticThreshold: 0.5 }, plan, "jobs robotics");

    // ... but probed under an exact-match-only policy: the near-match must NOT serve.
    const exactOnly: CachePolicy = { exactMatchOnly: true, namespace: "shared" };
    const near = keyFor({ resolvedIntent: { collection: "jobs", filters: { team: "robotic" }, locale: "en-US" } });
    const probe = await cache.probe(near, exactOnly, "jobs robotic");
    expect(probe.hit).toBe(false);
  });

  it("scenario #8 / FR-023: a semantic entry never serves once its dataVersion changes", async () => {
    const provider = new UnstorageCacheProvider();
    const grounding = makeFakeGrounding({ withEmbed: true });
    const cache = new TwoLayerCache(provider, grounding);
    const policy: CachePolicy = { exactMatchOnly: false, namespace: "shared", semanticThreshold: 0.5 };

    await cache.fill(keyFor({ dataVersion: "dv0" }), policy, planFor("old"), "jobs robotics");

    // Same intent text, but the data changed (dv1) → the L2 entry under dv0 must not be served.
    const probe = await cache.probe(keyFor({ dataVersion: "dv1" }), policy, "jobs robotics");
    expect(probe.hit).toBe(false);
  });

  it("without an embedder, L2 is skipped (a near intent is a miss)", async () => {
    const cache = new TwoLayerCache(new UnstorageCacheProvider()); // no grounding → no embed
    const policy: CachePolicy = { exactMatchOnly: false, namespace: "shared", semanticThreshold: 0.5 };
    await cache.fill(keyFor(), policy, planFor("x"), "jobs robotics");

    const near = keyFor({ resolvedIntent: { collection: "jobs", filters: { team: "design" }, locale: "en-US" } });
    const probe = await cache.probe(near, policy, "jobs design");
    expect(probe.hit).toBe(false);
  });

  it("tag-based invalidation drops the L1 entry for a changed data version (FR-017)", async () => {
    const provider = new UnstorageCacheProvider();
    const cache = new TwoLayerCache(provider);
    const key = keyFor({ dataVersion: "dvA" });
    await cache.fill(key, sharedPolicy, planFor("p") satisfies RenderPlan);

    expect((await cache.probe(key, sharedPolicy)).hit).toBe(true);
    const dropped = await provider.invalidateTags(["data:dvA"]);
    expect(dropped).toBeGreaterThanOrEqual(1);
    expect((await cache.probe(key, sharedPolicy)).hit).toBe(false);
  });
});
