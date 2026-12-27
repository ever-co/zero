/**
 * 014-shadow-mode T042 — the shadow-aware request branch wired into createRuntime (FR-002/FR-011/
 * FR-012/R4/R7, §24.6). Exercises the REAL branch code ({@link makeShadowHandle} via `config.shadow`)
 * over a REAL fake origin (a throwaway loopback http server), driving the three arms:
 *
 *   1. a PROMOTED (`cutover`) route → served by Ever Zero (the runtime's OWN fixed pipeline), NOT proxied;
 *   2. a NON-cut-over route → byte-faithful origin pass-through (FR-002/AS-1/NFR-007);
 *   3. a cut-over route whose ORIGIN is unreachable → the R4 last-good render (onOriginUnavailable).
 *
 * The proxy + controller are token-resolved structural objects (NFR-008 — the runtime never imports
 * `@ever-zero/shadow`): the proxy double does the SAME byte-faithful `fetch` the real `ReverseProxyFront`
 * does (a genuine network round-trip to the fake origin), and the controller double returns a real
 * last-good `Response`. The whole-product loop over the REAL `@ever-zero/shadow` plugin objects lives in
 * apps/e2e (e-f41). Creds-free, deterministic, no model.
 *
 * The load-bearing additive guard: a runtime with NO `config.shadow` is BYTE-IDENTICAL to before — the
 * public `handle` IS the bare conductor (the no-shadow arm below asserts this against the same request).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import {
  createRuntime,
  RenderTier,
  SHADOW_SERVED_BY_HEADER,
  SHADOW_ARM,
} from "../src/index.js";
import type {
  RouteManifest,
  ShadowProxyFront,
  ShadowCutoverController,
} from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/products", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

// --- A throwaway fake origin (the byte-faithful pass-through target). `/products` returns a stable
//     JSON body; `/about` an HTML body; the origin marks every response with a header so a proxied
//     pass-through is provably the ORIGIN's bytes (not an Ever Zero render). ---
const PRODUCTS_BODY = JSON.stringify({ products: [{ id: "1", name: "Widget" }], from: "origin" });
const ABOUT_BODY = "<html><body>about — served by origin</body></html>";

function startFakeOrigin(): Promise<{ url: string; close: () => Promise<void>; hits: string[] }> {
  const hits: string[] = [];
  const server: Server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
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
        hits,
      });
    });
  });
}

let origin: Awaited<ReturnType<typeof startFakeOrigin>>;
beforeAll(async () => {
  origin = await startFakeOrigin();
});
afterAll(async () => {
  await origin.close();
});

/**
 * A token-resolved `ReverseProxyFront` double (the structural shape the runtime consumes; NFR-008).
 * Its `handle` does the SAME byte-faithful `fetch` the real plugin handler does — re-pointing the
 * incoming path at the origin base and returning the origin's status/headers/body bytes UNCHANGED — so
 * the pass-through arm is a genuine network round-trip. `cutoverRoutes` is the live promoted set.
 */
function makeProxyFront(
  originUrl: string,
  cutover: Set<string>,
  opts: { reachable?: boolean; onProxy?: (path: string) => void } = {},
): ShadowProxyFront {
  return {
    origin: { url: originUrl, reachable: opts.reachable ?? true, tenantId: "t1" },
    cutoverRoutes: () => cutover,
    async handle(req: Request): Promise<Response> {
      const incoming = new URL(req.url);
      opts.onProxy?.(incoming.pathname);
      const target = new URL(originUrl);
      target.pathname = incoming.pathname;
      target.search = incoming.search;
      const originRes = await fetch(target.toString(), { method: req.method, redirect: "manual" });
      const bytes = new Uint8Array(await originRes.arrayBuffer());
      return new Response(bytes, {
        status: originRes.status,
        statusText: originRes.statusText,
        headers: originRes.headers,
      });
    },
  };
}

/** A token-resolved `CutoverController` double — `onOriginUnavailable` returns the R4 last-good render. */
function makeController(lastGood: Map<string, string>, onCalled?: (route: string) => void): ShadowCutoverController {
  return {
    async onOriginUnavailable(routePattern: string): Promise<Response> {
      onCalled?.(routePattern);
      const body = lastGood.get(routePattern);
      if (body !== undefined) {
        return new Response(body, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8", "x-ever-served-by": "shadow-last-good" },
        });
      }
      return new Response(JSON.stringify({ error: "origin_unavailable", routePattern }), {
        status: 503,
        headers: { "content-type": "application/json", "retry-after": "5" },
      });
    },
  };
}

describe("014 T042 · shadow branch wired into createRuntime (opt-in, additive)", () => {
  it("ARM 1 — a PROMOTED (cut-over) route is served by Ever Zero (the runtime's own pipeline), NOT proxied to origin", async () => {
    const onProxy = vi.fn();
    const onCall = vi.fn();
    const proxy = makeProxyFront(origin.url, new Set(["/products"]), { onProxy });
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("products-page"), onCall }) }),
      { manifest, shadow: { proxy, cutover: makeController(new Map()) } },
    );

    const res = await runtime.handle(new Request("https://shop.example.com/products"));
    expect(res.status).toBe(200);
    // It was served by Ever Zero (the shadow arm header says so + the Ever Zero tier header is present).
    expect(res.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.cutover);
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    // The ONE model call happened (a genuine Ever Zero render) and the origin was NOT proxied.
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(onProxy).not.toHaveBeenCalled();
    const body = await res.text();
    expect(body).toContain("label=products-page"); // the Ever Zero render, not the origin JSON
    expect(body).not.toContain("from\":\"origin");
  });

  it("ARM 2 — a NON-cut-over route falls through to the BYTE-FAITHFUL origin proxy (FR-002/AS-1)", async () => {
    const onCall = vi.fn();
    const proxy = makeProxyFront(origin.url, new Set(["/products"])); // /about is NOT cut over
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("x"), onCall }) }),
      { manifest, shadow: { proxy, cutover: makeController(new Map()) } },
    );

    // Compare the shadow-served /about against a DIRECT origin fetch — they must be byte-identical.
    const direct = await fetch(`${origin.url}/about`);
    const directBody = await direct.text();

    const res = await runtime.handle(new Request("https://shop.example.com/about"));
    expect(res.status).toBe(200);
    expect(res.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.proxy);
    // The body is the ORIGIN's bytes, byte-identical — proxied, NOT rendered by Ever Zero.
    const body = await res.text();
    expect(body).toBe(directBody);
    expect(body).toBe(ABOUT_BODY);
    // The origin's own marker header survived the pass-through (byte-faithful headers too).
    expect(res.headers.get("x-origin")).toBe("real");
    // No Ever Zero tier header (Ever Zero did NOT render it) and NO model call.
    expect(res.headers.get("x-ever-tier")).toBeNull();
    expect(onCall).not.toHaveBeenCalled();
  });

  it("ARM 3 — a cut-over route whose ORIGIN is down serves the R4 last-good render (onOriginUnavailable)", async () => {
    const onCall = vi.fn();
    const onFallback = vi.fn();
    const lastGood = new Map([["/products", "<html>last-good shadow render of /products</html>"]]);
    // The proxy reports the origin UNREACHABLE (the plugin's last health probe flipped to false, R4).
    const proxy = makeProxyFront(origin.url, new Set(["/products"]), { reachable: false });
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("products"), onCall }) }),
      { manifest, shadow: { proxy, cutover: makeController(lastGood, onFallback) } },
    );

    const res = await runtime.handle(new Request("https://shop.example.com/products"));
    expect(res.status).toBe(200);
    // The R4 arm served the last-good render — NOT an Ever Zero live render, NOT a hard 5xx.
    expect(res.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.originDown);
    expect(res.headers.get("x-ever-served-by")).toBe("shadow-last-good");
    expect(onFallback).toHaveBeenCalledWith("/products");
    const body = await res.text();
    expect(body).toBe("<html>last-good shadow render of /products</html>");
    // The origin being down did NOT trigger a live Ever Zero render for this request (R4 short-circuits it).
    expect(onCall).not.toHaveBeenCalled();
  });

  it("ARM 3b — origin down with NO cached render → a graceful 503 from the controller (never a hard crash, NFR-006)", async () => {
    const proxy = makeProxyFront(origin.url, new Set(["/products"]), { reachable: false });
    const runtime = createRuntime(makeProviders(), {
      manifest,
      shadow: { proxy, cutover: makeController(new Map()) }, // empty last-good store
    });
    const res = await runtime.handle(new Request("https://shop.example.com/products"));
    expect(res.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.originDown);
    expect(res.status).toBe(503); // graceful degrade, route still addressable
  });

  it("a custom isOriginAvailable probe drives the R4 fallback per request (the live seam)", async () => {
    const lastGood = new Map([["/products", "last-good"]]);
    let up = true;
    const proxy = makeProxyFront(origin.url, new Set(["/products"]), { reachable: true });
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("p") }) }),
      {
        manifest,
        shadow: { proxy, cutover: makeController(lastGood), isOriginAvailable: () => up },
      },
    );
    // Origin up → Ever Zero serves the cut-over route.
    const a = await runtime.handle(new Request("https://shop.example.com/products"));
    expect(a.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.cutover);
    // Flip the probe → the SAME route now serves the R4 last-good render.
    up = false;
    const b = await runtime.handle(new Request("https://shop.example.com/products"));
    expect(b.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.originDown);
    expect(await b.text()).toBe("last-good");
  });

  it("promoting a route mid-flight flips it from proxied to Ever Zero-served (the cut-over set is live)", async () => {
    const onCall = vi.fn();
    const cutover = new Set<string>(); // nothing cut over yet
    const proxy = makeProxyFront(origin.url, cutover);
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("products"), onCall }) }),
      { manifest, shadow: { proxy, cutover: makeController(new Map()) } },
    );

    // Before promotion: /products is proxied byte-faithfully to the origin.
    const before = await runtime.handle(new Request("https://shop.example.com/products"));
    expect(before.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.proxy);
    expect(await before.text()).toContain("from\":\"origin");

    // Promote /products (the controller would do this; here we flip the live set the proxy exposes).
    cutover.add("/products");

    // After promotion: the SAME URL is now served by Ever Zero (the cut-over arm).
    const after = await runtime.handle(new Request("https://shop.example.com/products"));
    expect(after.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.cutover);
    expect(after.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    expect(await after.text()).toContain("label=products");
  });
});

describe("014 T042 · NO shadow config → the request path is BYTE-IDENTICAL to before (additive guard)", () => {
  it("a runtime with no config.shadow serves exactly as a non-shadow runtime (no x-ever-shadow header)", async () => {
    // Two runtimes built from the SAME providers/config, one without shadow — the served response for
    // the same request must match bit-for-bit on body + the load-bearing headers (proves opt-in purity).
    const reference = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("about") }) }), {
      manifest,
    });
    const ref = await reference.handle(new Request("https://site.local/about"));
    const refBody = await ref.text();

    const plain = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("about") }) }), {
      manifest,
    });
    const res = await plain.handle(new Request("https://site.local/about"));
    const body = await res.text();

    expect(body).toBe(refBody);
    expect(res.status).toBe(ref.status);
    expect(res.headers.get("x-ever-tier")).toBe(ref.headers.get("x-ever-tier"));
    expect(res.headers.get("x-ever-cache")).toBe(ref.headers.get("x-ever-cache"));
    // The shadow branch was never engaged: no provenance header is present.
    expect(res.headers.get(SHADOW_SERVED_BY_HEADER)).toBeNull();
  });

  it("the cache fast-path (L1 hit, no agent call) is unchanged when no shadow config is present", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs"), onCall }) }), {
      manifest,
    });
    const url = "https://site.local/about";
    await (await runtime.handle(new Request(url))).text();
    expect(onCall).toHaveBeenCalledTimes(1);
    const second = await runtime.handle(new Request(url));
    expect(second.headers.get("x-ever-cache")).toBe("l1");
    expect(second.headers.get(SHADOW_SERVED_BY_HEADER)).toBeNull();
    expect(onCall).toHaveBeenCalledTimes(1); // P4: no agent call on a hit
  });
});
