/**
 * E-F41 · WHOLE-PRODUCT e2e: the 014-shadow-mode RUNTIME CUT-OVER PATH (T042) end-to-end — front a
 * real fake origin → a non-cut-over route is byte-faithfully PROXIED → promote a parity-cleared route →
 * the SAME URL is now SERVED BY EVER ZERO with the origin retained as fallback → kill the origin → the
 * cut-over route serves the R4 last-good render → demote → the route returns to the origin.
 *
 * §24.6 / FR-002 / FR-011 / FR-012 / R4 / R7. The per-verb CLI surfaces (e-f26) and the runtime branch
 * unit (packages/runtime/test/shadow-branch.test.ts) are covered elsewhere; what NOTHING drives
 * end-to-end is the WHOLE serving loop through the REAL `@ever-zero/runtime` `createRuntime({ shadow })`
 * request path wired to the REAL `@ever-zero/shadow` `ReverseProxyFront` + `CutoverController` against a real
 * origin — the literal "served by Ever Zero with origin fallback" claim. This closes that gap.
 *
 * REAL, token-resolved style (NFR-008): the proxy + controller are the REAL `@ever-zero/shadow`
 * `createProxyHandler` / `createCutoverController` over a shared in-memory unstorage store, threaded
 * into `createRuntime`'s `config.shadow` exactly as the kernel boot would. The Ever Zero render of a
 * cut-over route runs through the runtime's OWN fixed pipeline (a deterministic in-test
 * AgentProvider + RenderEngine + the runtime's REAL two-layer cache — `createDefaultCache`). The
 * pass-through arm is a genuine HTTP round-trip to a loopback origin. CREDS-FREE, no model, no network
 * beyond the loopback origin (Principle 4/8).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";

// --- The SUBJECT: the REAL @ever-zero/shadow proxy front + cut-over controller + store ---
import {
  createShadowStorage,
  createProxyHandler,
  createCutoverController,
  createShadowRenderer,
} from "@ever-zero/shadow";

// --- The REAL runtime: createRuntime + its shadow branch + the real two-layer cache ---
import {
  createRuntime,
  createDefaultCache,
  RenderTier,
  SHADOW_SERVED_BY_HEADER,
  SHADOW_ARM,
  type Audience,
  type GroundingProvider,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
} from "@ever-zero/runtime";

import { makeOutput, type AgentProvider, type Output, type StandardSchema } from "@ever-zero/core";
import type { CutoverBar, LearnedRoute, OriginSite, ShadowDomain, RenderEngine as ShadowEngine } from "@ever-zero/core/shadow";

const TENANT = "t1";
const BAR: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };
const SHADOW_DOMAIN: ShadowDomain = { url: "https://shop-shadow.ever.internal", ownerOnly: true };

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/products", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

// --- A throwaway fake origin. `/products` + `/about` carry an `x-origin: real` marker so a proxied
//     pass-through is provably the ORIGIN's bytes. The origin can be STOPPED mid-test (R4). ---
const PRODUCTS_BODY = JSON.stringify({ products: [{ id: "1", name: "Widget" }], served_by: "origin" });
const ABOUT_BODY = "<html><body>about — origin</body></html>";

function startFakeOrigin(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/products") {
      res.writeHead(200, { "content-type": "application/json", "x-origin": "real" });
      res.end(PRODUCTS_BODY);
      return;
    }
    if (req.method === "GET" && url.pathname === "/about") {
      res.writeHead(200, { "content-type": "text/html", "x-origin": "real" });
      res.end(ABOUT_BODY);
      return;
    }
    res.writeHead(404, { "content-type": "application/json", "x-origin": "real" });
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

// --- A deterministic ResolvedProviders bundle for the runtime's OWN Ever Zero render of a cut-over route.
//     Everything but a real model is real (the runtime pipeline + the REAL two-layer cache). The agent
//     emits a recognizable Ever Zero render so a cut-over serve is provably NOT the origin body. ---
const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-f41", validate: (value: unknown) => ({ value }) },
};

function everPlan(label: string): RenderPlan {
  return {
    ir: { type: "Page", props: { label } },
    provenance: [{ uri: "datarepo:facts/products.md", kind: "collection" }],
    links: [],
  };
}

function makeAgent(onCall: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: everPlan("products-ever"), schema: passthroughSchema });
  return {
    async generate() {
      onCall();
      return output;
    },
    async *stream() {
      onCall();
      yield "<section>" as unknown as never;
      yield everPlan("products-ever") as unknown as never;
    },
  };
}

/** A RenderEngine that lowers the Ever Zero plan to a recognizable HTML body (so a cut-over serve is provable). */
function everRenderEngine(): RenderEngine {
  return {
    kitVersion: "1.0.0",
    project(plan: RenderPlan, audience: Audience): Projection {
      const label = (plan.ir as { props?: { label?: string } })?.props?.label ?? "page";
      const html = `<html data-ever="true"><body>ever-render label=${label} audience=${audience}</body></html>`;
      return {
        body: new Response(html).body as ReadableStream<Uint8Array>,
        contentType: "text/html; charset=utf-8",
      };
    },
  };
}

const grounding: GroundingProvider = { async retrieve() { return []; } };
const transformer: Transformer = {
  async compile() {
    return { module: {}, integrity: "sha256-e2e" };
  },
};

function makeProviders(onCall: () => void): ResolvedProviders {
  return {
    agent: makeAgent(onCall),
    grounding,
    cache: createDefaultCache(),
    render: everRenderEngine(),
    transformer,
  };
}

/** The shadow RenderEngine double (NFR-003) used to publish the last-good render for the R4 fallback. */
function shadowEngine(): ShadowEngine {
  return { render: (ir: unknown) => `<html>shadow-last-good ${JSON.stringify(ir)}</html>` };
}

let origin: Awaited<ReturnType<typeof startFakeOrigin>>;
let originSite: OriginSite;

beforeAll(async () => {
  origin = await startFakeOrigin();
  originSite = { id: "o1", url: origin.url, tenantId: TENANT, reachable: true };
});
afterAll(async () => {
  // The origin is intentionally stopped DURING the test (R4); close() again is a benign no-op if so.
  await origin.close().catch(() => {});
});

describe("E-F41 · shadow cut-over served through the REAL runtime branch (front → promote → R4 → demote)", () => {
  it(
    "proxies a non-cut-over route, serves a promoted route via Ever Zero with origin fallback, R4 on origin-down, then demote restores origin",
    async () => {
      // === Shared @ever-zero/shadow store + the learned route catalog (what the observe/learn loop builds) ===
      const storage = createShadowStorage({ tenantId: TENANT });
      // A learned, eligible `/products` read route + a passing parity score (cleared the 0.9 bar).
      const productsRoute: LearnedRoute = {
        routePattern: "/products",
        tenantId: TENANT,
        kind: "read",
        state: "eligible",
        extractedData: { products: [{ id: "1", name: "Widget" }] },
        candidateKitSchemas: [],
        candidateTools: [],
        visitorClasses: [{ id: "anon", authenticated: false, tenantId: TENANT }],
      };
      await storage.putRoute(productsRoute);
      await storage.appendParity({
        routePattern: "/products",
        tenantId: TENANT,
        contentParity: 0.96,
        latencyVsOrigin: 0.4,
        scoredAt: "2026-06-16T00:00:00.000Z",
      });
      // Publish a last-good shadow render so the R4 origin-down fallback has something to serve.
      const renderer = createShadowRenderer({ engine: shadowEngine(), shadowDomain: SHADOW_DOMAIN, tenantId: TENANT });
      await storage.putRender(await renderer.render(productsRoute));

      // === The REAL @ever-zero/shadow proxy front + cut-over controller (token-resolved style) ===
      // A mutable origin-reachability flag the proxy/controller share with the runtime branch (R4 input).
      const originSiteLive: OriginSite = { ...originSite, reachable: true };
      const cutoverSet = new Set<string>(); // nothing cut over yet
      const proxy = createProxyHandler({ origin: originSiteLive, cutoverRoutes: cutoverSet });
      const controller = createCutoverController({ storage, tenantId: TENANT, bar: BAR });

      // === The REAL runtime, with the shadow branch wired (T042, config.shadow) ===
      const onCall = vi.fn();
      let originUp = true;
      const runtime = createRuntime(makeProviders(onCall), {
        manifest,
        shadow: {
          // The proxy exposes the LIVE cut-over set; the runtime keys cut-over on the path.
          proxy: {
            origin: originSiteLive,
            handle: (req) => proxy.handle(req),
            cutoverRoutes: () => cutoverSet,
          },
          cutover: { onOriginUnavailable: (route) => controller.onOriginUnavailable(route) },
          // The live origin-reachability probe drives the R4 arm for a cut-over route.
          isOriginAvailable: () => originUp,
        },
      });

      // === 1) BEFORE promotion: /products is PROXIED byte-faithfully to the origin (FR-002/AS-1) ===
      const directProducts = await (await fetch(`${origin.url}/products`)).text();
      const proxied = await runtime.handle(new Request("https://shop.example.com/products"));
      expect(proxied.status).toBe(200);
      expect(proxied.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.proxy);
      expect(proxied.headers.get("x-origin")).toBe("real"); // origin's marker survived
      expect(await proxied.text()).toBe(directProducts); // byte-identical origin bytes
      expect(onCall).not.toHaveBeenCalled(); // Ever Zero did NOT render it
      // /about (never learned/promoted) is likewise proxied.
      const aboutProxied = await runtime.handle(new Request("https://shop.example.com/about"));
      expect(aboutProxied.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.proxy);
      expect(await aboutProxied.text()).toBe(ABOUT_BODY);

      // === 2) PROMOTE the parity-cleared /products via the REAL CutoverController (0 shadow promote) ===
      const cutover = await controller.promote("/products", "owner@acme.example");
      expect(cutover.routePattern).toBe("/products");
      expect(cutover.originFallback).toBe(true); // origin retained as fallback (FR-012)
      expect(cutover.reversible).toBe(true);
      // Reflect the promotion in the proxy's live cut-over set (what the runtime branch routes on). In
      // the full plugin boot the controller + proxy share this set; here we keep them in lock-step.
      cutoverSet.add("/products");
      expect((await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/products")!.state).toBe("cutover");

      // === 3) AFTER promotion: the SAME URL is now SERVED BY EVER ZERO (origin retained as fallback) ===
      const served = await runtime.handle(new Request("https://shop.example.com/products"));
      expect(served.status).toBe(200);
      expect(served.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.cutover);
      expect(served.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis)); // a real Ever Zero render
      const servedBody = await served.text();
      expect(servedBody).toContain("data-ever=\"true\"");
      expect(servedBody).toContain("label=products-ever");
      expect(servedBody).not.toContain("served_by\":\"origin"); // NOT the origin body
      expect(onCall).toHaveBeenCalledTimes(1); // the ONE Ever Zero render on the cut-over serve

      // === 4) ORIGIN DOWN: the cut-over route serves the R4 last-good render (onOriginUnavailable) ===
      originUp = false; // the health probe flips (the origin fallback is itself unreachable, R4)
      await origin.close(); // genuinely stop the origin so a proxy attempt could not succeed
      const callsBefore = onCall.mock.calls.length;
      const r4 = await runtime.handle(new Request("https://shop.example.com/products"));
      expect(r4.status).toBe(200); // NOT a hard 5xx — the route stays answerable (NFR-006)
      expect(r4.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.originDown);
      expect(r4.headers.get("x-ever-served-by")).toBe("shadow-last-good"); // the controller's provenance
      expect(await r4.text()).toContain("shadow-last-good");
      // R4 short-circuited a live Ever Zero render for this request (it served the cached last-good).
      expect(onCall.mock.calls.length).toBe(callsBefore);

      // === 5) DEMOTE: the route returns to being served by the origin (NFR-004) ===
      await controller.demote("/products");
      cutoverSet.delete("/products"); // mirror the demotion into the proxy's live set
      const afterDemote = (await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/products")!;
      // It returns to `eligible` (it still cleared the bar) so it can be re-promoted without re-earning parity.
      expect(afterDemote.state).toBe("eligible");
      expect(afterDemote.state).not.toBe("cutover");

      // Bring the origin back up + the probe back on — a non-cut-over /products is proxied again, proving
      // the demote fully restored the origin pass-through (the loop is reversible end to end).
      originUp = true;
      const origin2 = await startFakeOrigin();
      try {
        const proxy2 = createProxyHandler({
          origin: { id: "o2", url: origin2.url, tenantId: TENANT, reachable: true },
          cutoverRoutes: cutoverSet,
        });
        const runtime2 = createRuntime(makeProviders(vi.fn()), {
          manifest,
          shadow: {
            proxy: {
              origin: { id: "o2", url: origin2.url, tenantId: TENANT, reachable: true } as never,
              handle: (req) => proxy2.handle(req),
              cutoverRoutes: () => cutoverSet,
            },
            cutover: { onOriginUnavailable: (route) => controller.onOriginUnavailable(route) },
          },
        });
        const restored = await runtime2.handle(new Request("https://shop.example.com/products"));
        expect(restored.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.proxy); // back on the origin
        expect(restored.headers.get("x-origin")).toBe("real");
        expect(await restored.text()).toContain("served_by\":\"origin");
      } finally {
        await origin2.close();
      }
    },
    60_000,
  );
});
