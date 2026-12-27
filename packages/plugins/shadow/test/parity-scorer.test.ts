/**
 * @ever-zero/shadow · test/parity-scorer.test.ts — T017 (TDD red-first; FR-010, FR-018, FR-013).
 *
 * `ParityScorer.score()` diffs a shadow render against the live origin response for the same route
 * and returns a `ParityScore` with `contentParity` in [0,1] plus `latencyVsOrigin` (FR-010). Scoring
 * is a TIME-SERIES, not one-shot — a second score after more traffic APPENDS to per-route history
 * (FR-010, FR-018). A MUTATION route is NEVER scored (no replay, no `ParityScore`; FR-013).
 *
 * The origin fetch is injected (deterministic) so the leg is creds-free + offline. RED until T038
 * lands (`createParityScorer` throws).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startFakeOrigin } from "./fixtures/fake-origin.mjs";
import { createParityScorer } from "../src/parity-scorer.js";
import { createShadowStorage } from "../src/storage.js";
import type { LearnedRoute, ShadowRender, OriginSite } from "@ever-zero/core/shadow";

const tenantId = "t1";
let origin: Awaited<ReturnType<typeof startFakeOrigin>>;
let originSite: OriginSite;

beforeAll(async () => {
  origin = await startFakeOrigin();
  originSite = { id: "o1", url: origin.url, tenantId, reachable: true };
});
afterAll(async () => {
  await origin.close();
});

function readRoute(routePattern: string): LearnedRoute {
  return {
    routePattern,
    tenantId,
    kind: "read",
    state: "shadowing",
    extractedData: {},
    candidateKitSchemas: [],
    candidateTools: [],
    visitorClasses: [{ id: "anon", authenticated: false, tenantId }],
  };
}

function render(routePattern: string, output: string): ShadowRender {
  return { routePattern, tenantId, output, intent: routePattern, dataVersion: "v1", seed: "s1" };
}

describe("ParityScorer.score (FR-010)", () => {
  it("returns a ParityScore with contentParity in [0,1] and a latencyVsOrigin", async () => {
    const storage = createShadowStorage({ tenantId });
    const scorer = createParityScorer({ storage, tenantId });
    // A render close to the origin /products body scores high.
    const originBody = await (await fetch(`${origin.url}/products`)).text();
    const score = await scorer.score({ route: readRoute("/products"), render: render("/products", originBody), origin: originSite });
    expect(score.contentParity).toBeGreaterThanOrEqual(0);
    expect(score.contentParity).toBeLessThanOrEqual(1);
    expect(score.contentParity).toBeGreaterThan(0.9); // near-identical render
    expect(score.latencyVsOrigin).toBeGreaterThanOrEqual(0);
    expect(score.routePattern).toBe("/products");
  });

  it("a divergent render (noisy /search) scores LOW (below a typical bar)", async () => {
    const storage = createShadowStorage({ tenantId });
    const scorer = createParityScorer({ storage, tenantId });
    const score = await scorer.score({
      route: readRoute("/search"),
      render: render("/search", "<shadow>totally different guess</shadow>"),
      origin: originSite,
    });
    expect(score.contentParity).toBeLessThan(0.9);
  });

  it("is a time-series: a second score APPENDS to per-route history (FR-010/FR-018)", async () => {
    const storage = createShadowStorage({ tenantId });
    const scorer = createParityScorer({ storage, tenantId });
    await scorer.score({ route: readRoute("/products"), render: render("/products", "a"), origin: originSite });
    await scorer.score({ route: readRoute("/products"), render: render("/products", "b"), origin: originSite });
    const series = await storage.getParitySeries(tenantId, "/products");
    expect(series.length).toBe(2);
  });
});

describe("mutation routes are never scored (FR-013)", () => {
  it("throws/refuses to score a mutation route — no replay, no ParityScore", async () => {
    const storage = createShadowStorage({ tenantId });
    const scorer = createParityScorer({ storage, tenantId });
    const mutation: LearnedRoute = { ...readRoute("/cart"), kind: "mutation", state: "excluded" };
    await expect(
      scorer.score({ route: mutation, render: render("/cart", "x"), origin: originSite }),
    ).rejects.toThrow();
    // Nothing was appended for the mutation route.
    const series = await storage.getParitySeries(tenantId, "/cart");
    expect(series.length).toBe(0);
  });
});
