/**
 * @ever-zero/shadow · test/storage.test.ts — T020 (TDD red-first; NFR-002, FR-015).
 *
 * The corpus, parity time-series, and route catalog persist through an INJECTED unstorage driver
 * (memory in test) and NEVER the data repo; corpora are scoped per tenant and MUST NOT be merged
 * across tenants. The store accepts an injected unstorage `Storage` so the same code runs on
 * memory/FS/Redis/CF-KV (plan "Storage").
 *
 * RED until T032 lands (`createShadowStorage` throws).
 */

import { describe, it, expect } from "vitest";
import { createStorage as createMemoryDriver } from "unstorage";
import memoryDriver from "unstorage/drivers/memory";
import { createShadowStorage } from "../src/storage.js";
import type { RequestResponsePair, ParityScore, LearnedRoute } from "@ever-zero/core/shadow";

function pair(tenantId: string, routePattern: string): RequestResponsePair {
  return {
    id: `${tenantId}:${routePattern}`,
    tenantId,
    routePattern,
    request: {
      url: `http://127.0.0.1:8787${routePattern}`,
      params: {},
      headers: {},
      method: "GET",
      visitorClass: { id: "anon", authenticated: false, tenantId },
    },
    response: { status: 200, bodyKind: "json", body: "{}" },
    upstreamCallIds: [],
    observedAt: "2026-06-16T00:00:00.000Z",
    piiStripped: true,
  };
}

describe("ShadowStorage (unstorage-backed; NFR-002)", () => {
  it("persists + reads back a corpus through an injected memory driver", async () => {
    const driver = createMemoryDriver({ driver: memoryDriver() });
    const storage = createShadowStorage({ tenantId: "t1", driver });
    await storage.putPair(pair("t1", "/products"));
    const corpus = await storage.getCorpus("t1");
    expect(corpus.pairCount).toBe(1);
    expect(corpus.pairs[0]!.routePattern).toBe("/products");
  });

  it("appends + reads a parity time-series", async () => {
    const storage = createShadowStorage({ tenantId: "t1" });
    const s: ParityScore = { routePattern: "/products", tenantId: "t1", contentParity: 0.9, latencyVsOrigin: 0.4, scoredAt: "2026-06-16T00:00:00.000Z" };
    await storage.appendParity(s);
    await storage.appendParity({ ...s, contentParity: 0.95, scoredAt: "2026-06-16T00:01:00.000Z" });
    const series = await storage.getParitySeries("t1", "/products");
    expect(series.length).toBe(2);
  });

  it("stores + lists the route catalog", async () => {
    const storage = createShadowStorage({ tenantId: "t1" });
    const route: LearnedRoute = {
      routePattern: "/products",
      tenantId: "t1",
      kind: "read",
      state: "eligible",
      extractedData: {},
      candidateKitSchemas: [],
      candidateTools: [],
      visitorClasses: [],
    };
    await storage.putRoute(route);
    const routes = await storage.getRoutes("t1");
    expect(routes.map((r) => r.routePattern)).toContain("/products");
  });

  it("scopes per tenant — tenant A's corpus is NEVER merged into tenant B (FR-015)", async () => {
    // One shared driver, two tenants: keys MUST be tenant-prefixed so there is no cross-tenant join.
    const driver = createMemoryDriver({ driver: memoryDriver() });
    const a = createShadowStorage({ tenantId: "tenantA", driver });
    const b = createShadowStorage({ tenantId: "tenantB", driver });
    await a.putPair(pair("tenantA", "/secret-a"));
    const corpusB = await b.getCorpus("tenantB");
    expect(corpusB.pairCount).toBe(0);
    expect(corpusB.pairs.find((p) => p.routePattern === "/secret-a")).toBeUndefined();
  });

  it("exposes NO data-repo writer (never writes the data repo; NFR-002)", () => {
    const storage = createShadowStorage({ tenantId: "t1" });
    // The storage surface is runtime-only: there is no method that writes the .ever/ data repo.
    expect((storage as Record<string, unknown>).writeDataRepo).toBeUndefined();
    expect((storage as Record<string, unknown>).commitToRepo).toBeUndefined();
  });
});
