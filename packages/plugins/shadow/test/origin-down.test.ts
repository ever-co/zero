/**
 * @ever-zero/shadow · test/origin-down.test.ts — T023 (TDD red-first; R4, NFR-006).
 *
 * After a route is cut over, stopping the origin and hitting that route MUST NOT hard-error:
 * `CutoverController.onOriginUnavailable()` serves the LAST-GOOD render (R4 default), and the route
 * stays addressable at the same URL (NFR-006). The R4 fallback is an open `[NEEDS CLARIFICATION:
 * origin-down fallback]` (spec Clarification 3) — encoded as the documented default here.
 *
 * RED until T039 lands (`createCutoverController` throws).
 */

import { describe, it, expect } from "vitest";
import { createCutoverController } from "../src/cutover-controller.js";
import { createShadowStorage } from "../src/storage.js";
import type { LearnedRoute, ShadowRender, CutoverBar, ParityScore } from "@ever-zero/core/shadow";

const tenantId = "t1";
const bar: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };

const route: LearnedRoute = {
  routePattern: "/products",
  tenantId,
  kind: "read",
  state: "eligible",
  extractedData: {},
  candidateKitSchemas: [],
  candidateTools: [],
  visitorClasses: [{ id: "anon", authenticated: false, tenantId }],
};

const lastGood: ShadowRender = {
  routePattern: "/products",
  tenantId,
  output: "<shadow>last good products render</shadow>",
  intent: "/products",
  dataVersion: "v1",
  seed: "s1",
};

const score: ParityScore = { routePattern: "/products", tenantId, contentParity: 0.96, latencyVsOrigin: 0.4, scoredAt: "2026-06-16T00:00:00.000Z" };

describe("CutoverController.onOriginUnavailable (R4 — serve last-good render)", () => {
  it("serves the last-good render (not a hard error) when the origin is down", async () => {
    const storage = createShadowStorage({ tenantId });
    await storage.putRoute(route);
    await storage.appendParity(score);
    await storage.putRender(lastGood);
    const ctl = createCutoverController({ storage, tenantId, bar });
    await ctl.promote("/products", "owner@acme.example");

    // Origin is now down — the route must still answer (R4 default: last-good render).
    const res = await ctl.onOriginUnavailable("/products");
    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBeLessThan(500); // NOT a hard 5xx error
    const body = await res.text();
    expect(body).toContain("last good products render");
  });

  it("keeps the route addressable at the same URL (NFR-006)", async () => {
    const storage = createShadowStorage({ tenantId });
    await storage.putRoute(route);
    await storage.appendParity(score);
    await storage.putRender(lastGood);
    const ctl = createCutoverController({ storage, tenantId, bar });
    const cutover = await ctl.promote("/products", "owner@acme.example");
    // The cut-over preserves the origin URL space — the route pattern is unchanged.
    expect(cutover.routePattern).toBe("/products");
  });
});
