/**
 * @ever-zero/shadow · test/shadow-renderer.test.ts — T016 (TDD red-first; FR-009, NFR-003, NFR-005).
 *
 * `ShadowRenderer.render(route)` produces a `ShadowRender` through the standard DETERMINISTIC render
 * path (injected `RenderEngine` token, json-render IR): the same `(intent, dataVersion, seed)` yields
 * BYTE-IDENTICAL output (NFR-003). The render is published only on the owner-only `ShadowDomain`, and
 * an ORDINARY-visitor request to that domain is DENIED (FR-009, NFR-005).
 *
 * The RenderEngine is INJECTED (deterministic test double) — the renderer never imports json-render
 * directly. RED until T037 lands (`createShadowRenderer` throws).
 */

import { describe, it, expect } from "vitest";
import { createShadowRenderer } from "../src/shadow-renderer.js";
import type { RenderEngine } from "@ever-zero/core";
import type { LearnedRoute, ShadowDomain } from "@ever-zero/core/shadow";

const tenantId = "t1";
const shadowDomain: ShadowDomain = { url: "http://127.0.0.1:3000/__shadow", ownerOnly: true };

/** A deterministic RenderEngine double: lowers the IR to a stable string by JSON-serializing it.
 *  Same IR in ⇒ same string out (the determinism the parity scorer depends on). */
function deterministicEngine(): RenderEngine {
  return {
    render(ir: unknown): string {
      return `<shadow>${JSON.stringify(ir)}</shadow>`;
    },
  };
}

const route: LearnedRoute = {
  routePattern: "/products",
  tenantId,
  kind: "read",
  state: "shadowing",
  extractedData: { products: [{ id: "1", name: "Aeron" }] },
  candidateKitSchemas: [{ name: "ProductCard", schema: {} }],
  candidateTools: [],
  visitorClasses: [{ id: "anon", authenticated: false, tenantId }],
};

describe("ShadowRenderer.render (NFR-003 determinism)", () => {
  it("renders a learned route through the injected RenderEngine into a ShadowRender", async () => {
    const renderer = createShadowRenderer({ engine: deterministicEngine(), shadowDomain, tenantId });
    const render = await renderer.render(route);
    expect(render.routePattern).toBe("/products");
    expect(render.tenantId).toBe(tenantId);
    expect(typeof render.output).toBe("string");
    expect(render.output.length).toBeGreaterThan(0);
    // The render carries the determinism key (intent, dataVersion, seed).
    expect(render.intent).toBeDefined();
    expect(render.dataVersion).toBeDefined();
    expect(render.seed).toBeDefined();
  });

  it("is byte-identical across runs for the same (intent, dataVersion, seed)", async () => {
    const renderer = createShadowRenderer({ engine: deterministicEngine(), shadowDomain, tenantId });
    const a = await renderer.render(route);
    const b = await renderer.render(route);
    expect(a.intent).toBe(b.intent);
    expect(a.dataVersion).toBe(b.dataVersion);
    expect(a.seed).toBe(b.seed);
    expect(a.output).toBe(b.output);
  });
});

describe("owner-only shadow domain (FR-009/NFR-005)", () => {
  it("denies an ordinary-visitor request to the shadow domain", () => {
    const renderer = createShadowRenderer({ engine: deterministicEngine(), shadowDomain, tenantId });
    // An ordinary visitor (no owner credential) must be denied access to the shadow domain.
    const anon = new Request(`${shadowDomain.url}/products`);
    expect(renderer.isVisitorAllowed(anon)).toBe(false);
  });

  it("allows the owner (owner marker present)", () => {
    const renderer = createShadowRenderer({ engine: deterministicEngine(), shadowDomain, tenantId });
    const owner = new Request(`${shadowDomain.url}/products`, { headers: { "x-ever-owner": "true" } });
    expect(renderer.isVisitorAllowed(owner)).toBe(true);
  });
});
