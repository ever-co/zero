/**
 * @ever-zero/shadow · test/loop-e2e.test.ts — T022 (TDD red-first; the whole five-step loop).
 *
 * End-to-end against the fake origin, exercising the full loop (quickstart §1–6; FR-002→FR-014):
 *   1. start shadow (proxy fronts the origin) → 2. drive GET-only traffic → observe (off hot path)
 *   → 3. learn routes (incl. `/cart` as mutation-excluded) → 4. shadow-render reads → 5. score parity
 *   → 6. promote a cleared route (origin-as-fallback) and REFUSE `/search` (below bar) + `/cart`
 *   (mutation).
 *
 * Uses the REAL code paths: a real fake-origin http server, the real proxy/observer/storage, a
 * deterministic injected AgentProvider (NFR-008) and RenderEngine (NFR-003). Creds-free. RED until
 * all of T032–T039 land.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startFakeOrigin } from "./fixtures/fake-origin.mjs";
import { GET_MIX } from "./fixtures/drive-traffic.mjs";
import { createProxyHandler } from "../src/proxy-handler.js";
import { createObserver } from "../src/observer.js";
import { createPrivacyGate } from "../src/privacy-gate.js";
import { createShadowStorage } from "../src/storage.js";
import { createLearner } from "../src/learner.js";
import { createShadowRenderer } from "../src/shadow-renderer.js";
import { createParityScorer } from "../src/parity-scorer.js";
import { createCutoverController } from "../src/cutover-controller.js";
import type { AgentProvider, Prompt, GenOpts, Output, Delta, RenderEngine } from "@ever-zero/core";
import { makeOutput } from "@ever-zero/core";
import type { OriginSite, ShadowDomain, CutoverBar } from "@ever-zero/core/shadow";

const tenantId = "t1";
let origin: Awaited<ReturnType<typeof startFakeOrigin>>;
let originSite: OriginSite;
const shadowDomain: ShadowDomain = { url: "http://127.0.0.1:3000/__shadow", ownerOnly: true };
const bar: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };

beforeAll(async () => {
  origin = await startFakeOrigin();
  originSite = { id: "o1", url: origin.url, tenantId, reachable: true };
});
afterAll(async () => {
  await origin.close();
});

function agent(): AgentProvider {
  const out: Output = makeOutput({
    plan: { type: "shadow.proposals", props: { kitSchemas: [{ name: "ProductCard", schema: {} }], tools: [] } },
    schema: { "~standard": { version: 1, vendor: "mock", validate: (v: unknown) => ({ value: v }) } } as never,
  });
  return {
    async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
      return out;
    },
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      yield { kind: "final", output: out };
    },
  };
}

/** A RenderEngine double whose output mirrors the origin /products body so /products clears the bar
 *  but /search (noisy) does not. */
function engine(originProductsBody: string): RenderEngine {
  return {
    render(ir: unknown): string {
      const node = ir as { routePattern?: string };
      if (node.routePattern === "/products") return originProductsBody;
      return `<shadow>${JSON.stringify(ir)}</shadow>`;
    },
  };
}

describe("whole-loop e2e (T022)", () => {
  it("runs proxy→observe→learn→render→score→promote and refuses below-bar + mutation", async () => {
    // --- 1. start shadow: the proxy fronts the origin, capturing off the hot path into storage ---
    const storage = createShadowStorage({ tenantId });
    const gate = createPrivacyGate({ tenantId });
    const observer = createObserver({ gate, storage, tenantId });
    const proxy = createProxyHandler({
      origin: originSite,
      observe: (input) => {
        // best-effort, off the hot path — fire and forget
        void observer.capture(input);
      },
    });

    // --- 2. drive GET-only traffic through the proxy (byte-faithful) ---
    for (const path of GET_MIX) {
      const served = await proxy.handle(new Request(`http://proxy.local${path}`));
      expect(served.status).toBe(200);
    }
    // The mutation is recorded for classification ONLY (never replayed): inject one /cart pair via
    // a direct observe so the learner sees it as a mutation candidate.
    await observer.capture({
      req: new Request("http://proxy.local/cart", { method: "POST" }),
      res: new Response('{"added":true}', { status: 201, headers: { "content-type": "application/json" } }),
      upstream: [],
      visitorClass: { id: "anon", authenticated: false, tenantId },
    });

    // give the fire-and-forget captures a tick to flush
    await new Promise((r) => setTimeout(r, 50));
    const corpus = await storage.getCorpus(tenantId);
    expect(corpus.pairCount).toBeGreaterThan(0);

    // --- 3. learn routes (incl. /cart as mutation-excluded) ---
    const learner = createLearner({ agent: agent(), tenantId, coldThreshold: 2 });
    const routes = await learner.learn(corpus);
    const patterns = routes.map((r) => r.routePattern);
    expect(patterns).toContain("/products");
    const cart = routes.find((r) => r.routePattern === "/cart");
    expect(cart?.kind).toBe("mutation");
    expect(cart?.state).toBe("excluded");
    for (const r of routes) await storage.putRoute(r);

    // --- 4. shadow-render the read routes ---
    const originProductsBody = await (await fetch(`${origin.url}/products`)).text();
    const renderer = createShadowRenderer({ engine: engine(originProductsBody), shadowDomain, tenantId });
    const products = routes.find((r) => r.routePattern === "/products")!;
    const productsRender = await renderer.render(products);
    await storage.putRender(productsRender);

    // --- 5. score parity (products high, search low; cart never scored) ---
    const scorer = createParityScorer({ storage, tenantId });
    const productsScore = await scorer.score({ route: products, render: productsRender, origin: originSite });
    expect(productsScore.contentParity).toBeGreaterThan(0.9);

    const search = routes.find((r) => r.routePattern === "/search");
    if (search) {
      const searchRender = await renderer.render(search);
      const searchScore = await scorer.score({ route: search, render: searchRender, origin: originSite });
      expect(searchScore.contentParity).toBeLessThan(0.9);
    }

    // --- 6. promote the cleared route, refuse below-bar + mutation ---
    const ctl = createCutoverController({ storage, tenantId, bar });
    const cutover = await ctl.promote("/products", "owner@acme.example");
    expect(cutover.originFallback).toBe(true);
    expect(cutover.reversible).toBe(true);

    await expect(ctl.promote("/search", "owner@acme.example")).rejects.toThrow();
    await expect(ctl.promote("/cart", "owner@acme.example")).rejects.toThrow();

    // The promoted route is now served by Ever Zero (in cutover state); origin retained as fallback.
    const finalRoutes = await storage.getRoutes(tenantId);
    expect(finalRoutes.find((r) => r.routePattern === "/products")!.state).toBe("cutover");
  });
});
