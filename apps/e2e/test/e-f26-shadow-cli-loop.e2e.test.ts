/**
 * E-F26 · WHOLE-PRODUCT e2e: the `0 shadow` CLI LOOP — front a live origin → progress → promote-gated
 * → demote — driven over the REAL @ever-zero/shadow runtime building blocks against a REAL fake origin.
 *
 * Feature 014-shadow-mode, §24.6 / §71.3. The `0 shadow` family is a thin CLI SURFACE over the
 * @ever-zero/shadow plugin: `0 shadow <url>` fronts a live origin and learns an Ever Zero copy from its traffic,
 * `0 shadow progress` reports the learned routes + per-route parity/latency + mutation exclusions
 * (FR-018), `0 shadow promote <route>` cuts a parity-PASSING route over with the origin as fallback
 * (refusing a below-bar route, FR-011/FR-013), and `0 shadow demote <route>` reverses it (NFR-004).
 *
 * The per-verb COMMAND surfaces (the oclif/Ink shells + their seams) are unit-tested in `ever-zero-cli`
 * (test/commands/shadow-{progress,demote,promote}.test.ts). What NOTHING drives end-to-end is the WHOLE
 * loop a `0 shadow` operator walks across separate phases against a real origin: observe real traffic →
 * learn (incl. `/cart` as a mutation excluded from cut-over) → shadow-render the reads → score parity
 * (so `/products` clears the bar and `/search` does not) → the `0 shadow progress` report → the gated
 * `0 shadow promote` (one route cut over, one refused below-bar, one excluded mutation) → `0 shadow
 * demote` reversing the cut-over. This closes that gap.
 *
 * Import note (mirrors the sibling e2e files, e.g. e-f11): the `0 shadow` verbs' oclif/Ink shell pulls
 * vendors (`@oclif/core`, `ink`) NOT in this app's dependency tree, so — exactly as e-f11 drives the
 * REAL `@ever-zero/runtime` promotion machinery rather than the oclif shell — we drive the SAME REAL
 * @ever-zero/shadow building blocks the `0 shadow` commands consume (`createShadowStorage`/`createLearner`/
 * `createShadowRenderer`/`createParityScorer`/`createCutoverController`), reproducing each verb's exact
 * data path + result semantics. The CLI commands are a one-to-one wrapper over these (the commands'
 * `loadProgressData`/`resolveGate`/`resolveDeps` seams hand back precisely these handles).
 *
 * CREDS-FREE, deterministic, no model: a real loopback http origin; a deterministic injected
 * AgentProvider (NFR-008) + RenderEngine (NFR-003); the corpus + parity series persist through an
 * in-memory unstorage driver (never the data repo — NFR-002). Zero credentials (Principle 4/8).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";

import {
  createShadowStorage,
  createLearner,
  createShadowRenderer,
  createParityScorer,
  createCutoverController,
} from "@ever-zero/shadow";
import type { AgentProvider, Prompt, GenOpts, Output, Delta, RenderEngine } from "@ever-zero/core";
import { makeOutput } from "@ever-zero/core";
import type {
  OriginSite,
  ShadowDomain,
  CutoverBar,
  RequestResponsePair,
  LearningCorpus,
  VisitorClassRef,
} from "@ever-zero/core/shadow";

const TENANT = "t1";
const BAR: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };
const SHADOW_DOMAIN: ShadowDomain = { url: "https://shop-shadow.ever.internal", ownerOnly: true };

// --- A throwaway fake origin: GET /products, GET /product/:id, GET /search?q=, POST /cart (mutation) ---
// Mirrors packages/plugins/shadow/test/fixtures/fake-origin.mjs (the quickstart §0 origin), kept
// self-contained so this app pulls only node + @ever-zero/shadow.
const PRODUCTS_BODY = JSON.stringify({
  products: [
    { id: "1", name: "Widget", price: 9.99 },
    { id: "2", name: "Gadget", price: 19.99 },
  ],
});

function startFakeOrigin(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/products") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(PRODUCTS_BODY);
      return;
    }
    if (req.method === "GET" && url.pathname.startsWith("/product/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: url.pathname.slice("/product/".length), name: "Widget", price: 9.99 }));
      return;
    }
    if (req.method === "GET" && url.pathname === "/search") {
      // A deliberately NOISY (query-dependent) body so a generic shadow render can't match it → low parity.
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ q: url.searchParams.get("q"), results: [], ts: Math.random() }));
      return;
    }
    if (req.method === "POST" && url.pathname === "/cart") {
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ added: true }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

let origin: Awaited<ReturnType<typeof startFakeOrigin>>;
let originSite: OriginSite;

beforeAll(async () => {
  origin = await startFakeOrigin();
  originSite = { id: "o1", url: origin.url, tenantId: TENANT, reachable: true };
});
afterAll(async () => {
  await origin.close();
});

/** A deterministic AgentProvider (NFR-008): proposes one repeated kit-schema, no tools. No model. */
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

/** A RenderEngine double (NFR-003) whose `/products` output mirrors the origin body (so it clears the
 *  bar) while every other route gets a generic body (so noisy `/search` does not). */
function engine(productsBody: string): RenderEngine {
  return {
    render(ir: unknown): string {
      const node = ir as { routePattern?: string };
      if (node.routePattern === "/products") return productsBody;
      return `<shadow>${JSON.stringify(ir)}</shadow>`;
    },
  };
}

const anon: VisitorClassRef = { id: "anon", authenticated: false, tenantId: TENANT };

/** Build one PII-stripped corpus pair from a real origin fetch (the privacy gate is exercised in its
 *  own plugin tests; here the observed bodies are already public/anonymous). */
async function observe(
  routePattern: string,
  method: string,
  fetchUrl: string,
  nonce = "0",
): Promise<RequestResponsePair> {
  const res = await fetch(fetchUrl, { method });
  const body = await res.text();
  const bodyKind = (res.headers.get("content-type") ?? "").includes("json") ? "json" : "other";
  return {
    // The id is the corpus key — a distinct nonce makes a repeat hit a SEPARATE observation (not an
    // overwrite), so two `/products` GETs accumulate as two pairs in the corpus.
    id: `${method}:${routePattern}:${nonce}`,
    tenantId: TENANT,
    routePattern,
    request: { url: fetchUrl, params: {}, headers: {}, method, visitorClass: anon },
    response: { status: res.status, bodyKind, body },
    upstreamCallIds: [],
    observedAt: new Date().toISOString(),
    piiStripped: true,
  };
}

describe("E-F26 · `0 shadow` CLI loop (front → progress → promote-gated → demote) over a real origin", () => {
  it(
    "observes real traffic → learns (cart excluded) → scores → progress → gated promote → demote",
    async () => {
      const storage = createShadowStorage({ tenantId: TENANT });

      // === `0 shadow <url>` — front the live origin + learn an Ever Zero copy from its real GET traffic ===
      // Drive GET-only traffic (the transparent-proxy hot path is byte-faithful; learning is off it) and
      // record one POST /cart so the learner sees the mutation candidate (recorded for classification
      // ONLY, never replayed — FR-013).
      const pairs: RequestResponsePair[] = [];
      pairs.push(await observe("/products", "GET", `${origin.url}/products`, "a"));
      pairs.push(await observe("/products", "GET", `${origin.url}/products`, "b")); // a second hit → warm
      pairs.push(await observe("/product/:id", "GET", `${origin.url}/product/1`));
      pairs.push(await observe("/search", "GET", `${origin.url}/search?q=widget`));
      pairs.push(await observe("/cart", "POST", `${origin.url}/cart`));
      for (const p of pairs) await storage.putPair(p);

      const corpus: LearningCorpus = await storage.getCorpus(TENANT);
      expect(corpus.pairCount).toBe(5);

      // Learn the routes (FR-005..FR-008) via the injected AgentProvider (no model). `/cart` is
      // default-denied to a mutation and forced to `excluded` — never replayed/promoted (FR-013).
      const learner = createLearner({ agent: agent(), tenantId: TENANT, coldThreshold: 1 });
      const routes = await learner.learn(corpus);
      for (const r of routes) await storage.putRoute(r);

      const byPattern = new Map(routes.map((r) => [r.routePattern, r]));
      expect([...byPattern.keys()].sort()).toEqual(["/cart", "/product/:id", "/products", "/search"]);
      expect(byPattern.get("/cart")!.kind).toBe("mutation");
      expect(byPattern.get("/cart")!.state).toBe("excluded");
      expect(byPattern.get("/products")!.kind).toBe("read");

      // === shadow-render the reads + score parity (the loop's continuous eval) ===
      const productsBody = await (await fetch(`${origin.url}/products`)).text();
      const renderer = createShadowRenderer({ engine: engine(productsBody), shadowDomain: SHADOW_DOMAIN, tenantId: TENANT });
      const scorer = createParityScorer({ storage, tenantId: TENANT });

      // /products: the render mirrors the origin → clears the 0.9 bar.
      const productsRoute = byPattern.get("/products")!;
      const productsRender = await renderer.render(productsRoute);
      await storage.putRender(productsRender);
      const productsScore = await scorer.score({ route: productsRoute, render: productsRender, origin: originSite });
      expect(productsScore.contentParity).toBeGreaterThan(0.9);

      // /search: a generic render against a noisy origin → below the bar.
      const searchRoute = byPattern.get("/search")!;
      const searchRender = await renderer.render(searchRoute);
      const searchScore = await scorer.score({ route: searchRoute, render: searchRender, origin: originSite });
      expect(searchScore.contentParity).toBeLessThan(0.9);

      // A mutation route is NEVER scored (no replay — FR-013): the scorer refuses it.
      await expect(
        scorer.score({ route: byPattern.get("/cart")!, render: productsRender, origin: originSite }),
      ).rejects.toThrow(/mutation|FR-013/i);

      // === `0 shadow progress` — the report the console prints (FR-018) ===
      // This is exactly what the command's `oneShot` assembles from the store: learned routes (kind/state),
      // the latest per-route parity, and the mutation exclusions.
      const catalog = (await storage.getRoutes(TENANT)).sort((a, b) =>
        a.routePattern < b.routePattern ? -1 : 1,
      );
      const progress = {
        learnedRoutes: catalog.map((r) => ({ routePattern: r.routePattern, kind: r.kind, state: r.state })),
        mutationRoutes: catalog.filter((r) => r.kind === "mutation" || r.kind === "unknown").map((r) => r.routePattern),
        latestParity: Object.fromEntries(
          await Promise.all(
            catalog.map(async (r) => {
              const series = await storage.getParitySeries(TENANT, r.routePattern);
              return [r.routePattern, series.at(-1)?.contentParity ?? null] as const;
            }),
          ),
        ),
      };
      // The mutation exclusion is reported (line 4968 "/cart — mutation, never replayed").
      expect(progress.mutationRoutes).toEqual(["/cart"]);
      // /products + /search carry a latest parity; /cart carries none (never scored).
      expect(progress.latestParity["/products"]).toBeGreaterThan(0.9);
      expect(progress.latestParity["/search"]).toBeLessThan(0.9);
      expect(progress.latestParity["/cart"]).toBeNull();

      // === `0 shadow promote <route...>` — the eligibility-GATED cut-over (T044a) ===
      // The CLI gate excludes mutations FIRST (isMutationRoute), then requires CutoverController.isEligible
      // (parity bar met) before recording a cut-over; a below-bar route is REFUSED. We drive the same
      // controller the command's `resolveGate` hands back.
      const controller = createCutoverController({ storage, tenantId: TENANT, bar: BAR });

      // /products clears the bar → cut over, origin retained as fallback, URL preserved (FR-012/NFR-006).
      const cutover = await controller.promote("/products", "owner@acme.example");
      expect(cutover.routePattern).toBe("/products");
      expect(cutover.originFallback).toBe(true);
      expect(cutover.reversible).toBe(true);
      expect((await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/products")!.state).toBe("cutover");

      // /search is below the bar → REFUSED (the gate surfaces this as `refused`, never a cut-over).
      await expect(controller.promote("/search", "owner@acme.example")).rejects.toThrow(/bar|eligib/i);
      expect((await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/search")!.state).not.toBe("cutover");

      // /cart is a mutation → refused outright (FR-013), independent of any score.
      await expect(controller.promote("/cart", "owner@acme.example")).rejects.toThrow(/mutation|eligib/i);

      // === `0 shadow demote <route>` — reverse the cut-over back to the origin (NFR-004) ===
      await controller.demote("/products");
      const afterDemote = (await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/products")!;
      // It returns to `eligible` (it still cleared the bar) so it can be re-promoted without re-earning parity.
      expect(afterDemote.state).toBe("eligible");
      expect(afterDemote.state).not.toBe("cutover");

      // The route is re-promotable after the demote (the loop is fully reversible).
      const reCutover = await controller.promote("/products", "owner@acme.example");
      expect(reCutover.originFallback).toBe(true);
      expect((await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/products")!.state).toBe("cutover");
    },
    60_000,
  );
});
