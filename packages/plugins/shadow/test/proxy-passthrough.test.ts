/**
 * @ever-zero/shadow · test/proxy-passthrough.test.ts — T011 (TDD red-first; FR-002, AS-1, NFR-007, R7).
 *
 * The transparent-proxy guarantee: drive `ReverseProxyFront.handle(req)` against the fake origin and
 * assert that, for a NON-cut-over route, the served `Response` body is BYTE-IDENTICAL to the direct
 * origin response, and the marker header passes through unchanged. Also assert observation does NOT
 * alter or delay the served response — capture runs off the hot path (R7): a capture hook that
 * THROWS (or blocks) must not corrupt or stall the byte-faithful response.
 *
 * RED until T034 lands the real proxy handler (`createProxyHandler` currently throws).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startFakeOrigin } from "./fixtures/fake-origin.mjs";
import { createProxyHandler } from "../src/proxy-handler.js";

let origin: Awaited<ReturnType<typeof startFakeOrigin>>;

beforeAll(async () => {
  origin = await startFakeOrigin();
});
afterAll(async () => {
  await origin.close();
});

/** Read a Response body as raw bytes so the comparison is byte-exact, not string-normalized. */
async function bytes(res: Response): Promise<Uint8Array> {
  return new Uint8Array(await res.arrayBuffer());
}

describe("ReverseProxyFront.handle — byte-faithful pass-through (FR-002/AS-1)", () => {
  it("serves a body byte-identical to the direct origin response for a non-cut-over route", async () => {
    const proxy = createProxyHandler({ origin: { id: "o1", url: origin.url, tenantId: "t1", reachable: true } });

    const direct = await fetch(`${origin.url}/products`);
    const directBytes = await bytes(direct);

    const served = await proxy.handle(new Request(`http://proxy.local/products`));
    const servedBytes = await bytes(served);

    expect(served.status).toBe(direct.status);
    expect(Array.from(servedBytes)).toEqual(Array.from(directBytes));
    // The origin marker header is passed through unchanged (byte-faithful headers, AS-1).
    expect(served.headers.get("x-origin-fixture")).toBe("fake-origin");
  });

  it("passes a /product/:id detail route through unchanged", async () => {
    const proxy = createProxyHandler({ origin: { id: "o1", url: origin.url, tenantId: "t1", reachable: true } });
    const direct = await fetch(`${origin.url}/product/2`);
    const served = await proxy.handle(new Request(`http://proxy.local/product/2`));
    expect(Array.from(await bytes(served))).toEqual(Array.from(await bytes(direct)));
  });

  it("a non-cut-over route is NOT in cutoverRoutes()", async () => {
    const proxy = createProxyHandler({ origin: { id: "o1", url: origin.url, tenantId: "t1", reachable: true } });
    expect(proxy.cutoverRoutes().has("/products")).toBe(false);
  });

  it("observation is off the hot path: a THROWING capture hook does not corrupt the response (R7)", async () => {
    let captureCalled = false;
    const proxy = createProxyHandler({
      origin: { id: "o1", url: origin.url, tenantId: "t1", reachable: true },
      // The observer seam is best-effort; if it throws, the visitor still gets the faithful body.
      observe: () => {
        captureCalled = true;
        throw new Error("capture exploded — must not reach the visitor");
      },
    });

    const direct = await fetch(`${origin.url}/products`);
    const served = await proxy.handle(new Request(`http://proxy.local/products`));

    expect(served.status).toBe(200);
    expect(Array.from(await bytes(served))).toEqual(Array.from(await bytes(direct)));
    expect(captureCalled).toBe(true);
  });
});
