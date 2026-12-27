/**
 * @ever-zero/shadow · test/cutover-controller.test.ts — T018 (TDD red-first; FR-011/012/013, NFR-004/006).
 *
 * `isEligible` is true only when the latest `ParityScore` meets the `CutoverBar` AND (if
 * `requireBoundDataSource`) `boundDataSourceRef` is set (R2/R3). `promote()` requires eligibility,
 * retains the origin as fallback (`originFallback:true`), preserves the origin URL (NFR-006), and
 * REFUSES a below-bar route (`/search`) and a mutation (`/cart`). `demote()` reverses a cut-over back
 * to origin (NFR-004).
 *
 * RED until T039 lands (`createCutoverController` throws).
 */

import { describe, it, expect } from "vitest";
import { createCutoverController } from "../src/cutover-controller.js";
import { createShadowStorage } from "../src/storage.js";
import type { LearnedRoute, CutoverBar, ParityScore } from "@ever-zero/core/shadow";

const tenantId = "t1";
const bar: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };

function route(routePattern: string, over: Partial<LearnedRoute> = {}): LearnedRoute {
  return {
    routePattern,
    tenantId,
    kind: "read",
    state: "eligible",
    extractedData: {},
    candidateKitSchemas: [],
    candidateTools: [],
    visitorClasses: [{ id: "anon", authenticated: false, tenantId }],
    ...over,
  };
}

function score(routePattern: string, contentParity: number): ParityScore {
  return { routePattern, tenantId, contentParity, latencyVsOrigin: 0.4, scoredAt: "2026-06-16T00:00:00.000Z" };
}

describe("CutoverController.isEligible (R2/R3)", () => {
  const ctl = createCutoverController({ storage: createShadowStorage({ tenantId }), tenantId, bar });

  it("is true when the latest score meets the bar", () => {
    expect(ctl.isEligible(route("/products"), score("/products", 0.96), bar)).toBe(true);
  });
  it("is false when the latest score is below the bar", () => {
    expect(ctl.isEligible(route("/search"), score("/search", 0.71), bar)).toBe(false);
  });
  it("is false for a mutation route regardless of score (FR-013)", () => {
    const mutation = route("/cart", { kind: "mutation", state: "excluded" });
    expect(ctl.isEligible(mutation, score("/cart", 1.0), bar)).toBe(false);
  });
  it("honors requireBoundDataSource (R3): unbound data route is NOT eligible", () => {
    const strict: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: true };
    expect(ctl.isEligible(route("/products"), score("/products", 0.96), strict)).toBe(false);
    const bound = route("/products", { boundDataSourceRef: "ds:products" });
    expect(ctl.isEligible(bound, score("/products", 0.96), strict)).toBe(true);
  });
});

describe("CutoverController.promote (FR-011/FR-012/NFR-006)", () => {
  it("promotes an eligible route, retaining origin fallback + preserving the URL", async () => {
    const storage = createShadowStorage({ tenantId });
    await storage.putRoute(route("/products"));
    await storage.appendParity(score("/products", 0.96));
    const ctl = createCutoverController({ storage, tenantId, bar });

    const cutover = await ctl.promote("/products", "owner@acme.example");
    expect(cutover.routePattern).toBe("/products");
    expect(cutover.originFallback).toBe(true);
    expect(cutover.reversible).toBe(true);
    expect(cutover.promotedBy).toBe("owner@acme.example");
    expect(cutover.tenantId).toBe(tenantId);

    // The route is now in cutover state.
    const routes = await storage.getRoutes(tenantId);
    expect(routes.find((r) => r.routePattern === "/products")!.state).toBe("cutover");
  });

  it("REFUSES a below-bar route (/search)", async () => {
    const storage = createShadowStorage({ tenantId });
    await storage.putRoute(route("/search"));
    await storage.appendParity(score("/search", 0.71));
    const ctl = createCutoverController({ storage, tenantId, bar });
    await expect(ctl.promote("/search", "owner@acme.example")).rejects.toThrow(/bar|eligib/i);
  });

  it("REFUSES a mutation route (/cart)", async () => {
    const storage = createShadowStorage({ tenantId });
    await storage.putRoute(route("/cart", { kind: "mutation", state: "excluded" }));
    const ctl = createCutoverController({ storage, tenantId, bar });
    await expect(ctl.promote("/cart", "owner@acme.example")).rejects.toThrow(/mutation|eligib/i);
  });
});

describe("CutoverController.demote (NFR-004)", () => {
  it("reverses a cut-over back to the origin", async () => {
    const storage = createShadowStorage({ tenantId });
    await storage.putRoute(route("/products"));
    await storage.appendParity(score("/products", 0.96));
    const ctl = createCutoverController({ storage, tenantId, bar });
    await ctl.promote("/products", "owner@acme.example");

    await ctl.demote("/products");
    const routes = await storage.getRoutes(tenantId);
    expect(routes.find((r) => r.routePattern === "/products")!.state).not.toBe("cutover");
  });
});
