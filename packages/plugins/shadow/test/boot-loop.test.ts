/**
 * @ever-zero/shadow · test/boot-loop.test.ts — the T043 boot seam driven through the LIVE runtime branch.
 *
 * §24.6 / FR-002 / FR-004 / FR-017 / T043 / T045. Unlike `loop-e2e.test.ts` (which hand-wires all eight
 * blocks directly), this suite proves the SHIPPED boot seam: {@link bootShadowLoop} assembles the loop
 * from the origin + injected AgentProvider/RenderEngine (NFR-008/NFR-003), and its `shadow` output is
 * threaded into the RUNTIME's REAL shadow branch ({@link makeShadowHandle} — the exact function
 * `createRuntime` calls at runtime.ts:810). So the observe→render→score→cut-over loop runs end-to-end
 * through the booted plugin, not a bespoke test rig.
 *
 * It drives, against a REAL fake origin (loopback http server):
 *   1. boot → drive real GET traffic through the assembled proxy → observe (off hot path);
 *   2. learn → render → score one real cycle; assert /products clears the bar + FR-004 upstream calls
 *      are captured and associated (the endpoint→route graph → candidateTools, FR-008);
 *   3. thread `booted.shadow` into `makeShadowHandle`: a non-cut-over route is a BYTE-FAITHFUL origin
 *      pass-through (FR-002/AS-1), and after a real promote the route is served by the Ever Zero arm;
 *   4. promote through a real in-memory reviewable-commit `GitProvider`: assert the confirmed-FACTS
 *      commit (route config + kit schemas + bound data-source ref) lands in `.ever/`, and NEVER the
 *      corpus/render/code (T045/FR-017, NFR-002).
 *
 * Creds-free, deterministic, no model. The Agent + render engine are injected doubles (the only seams).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startFakeOrigin } from "./fixtures/fake-origin.mjs";
import { GET_MIX } from "./fixtures/drive-traffic.mjs";
import { bootShadowLoop } from "../src/boot.js";
import type { FactsCommitter } from "../src/cutover-controller.js";
import { makeShadowHandle, SHADOW_SERVED_BY_HEADER, SHADOW_ARM } from "@ever-zero/runtime";
import type { AgentProvider, Prompt, GenOpts, Output, Delta, RenderEngine } from "@ever-zero/core";
import { makeOutput } from "@ever-zero/core";
import type { ShadowDomain, CutoverBar, UpstreamCall } from "@ever-zero/core/shadow";
import type { CommitInput, CommitResult } from "@ever-zero/core/git";

const tenantId = "t1";
let origin: Awaited<ReturnType<typeof startFakeOrigin>>;
const shadowDomain: ShadowDomain = { url: "http://127.0.0.1:3000/__shadow", ownerOnly: true };
const bar: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };

beforeAll(async () => {
  origin = await startFakeOrigin();
});
afterAll(async () => {
  await origin.close();
});

/** An injected Agent proposing one kit schema + one upstream tool for /products (NFR-008). */
function agent(): AgentProvider {
  const out: Output = makeOutput({
    plan: {
      type: "shadow.proposals",
      props: {
        kitSchemas: [{ name: "ProductCard", schema: { fields: ["name", "price"] } }],
        tools: [{ endpoint: "https://api.internal/products", routePattern: "/products" }],
      },
    },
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

/** A RenderEngine double whose /products output mirrors the origin body so it clears the parity bar. */
function engine(originProductsBody: string): RenderEngine {
  return {
    render(ir: unknown): string {
      const node = ir as { routePattern?: string };
      if (node.routePattern === "/products") return originProductsBody;
      return `<shadow>${JSON.stringify(ir)}</shadow>`;
    },
  };
}

/** An in-memory reviewable-commit GitProvider (the structural facts-writer seam; NFR-008). */
function inMemoryFactsWriter(): FactsCommitter & { commits: CommitInput[] } {
  const commits: CommitInput[] = [];
  return {
    commits,
    async commit(input: CommitInput): Promise<CommitResult> {
      commits.push(input);
      return { sha: `sha_${commits.length}`, dataVersion: { ref: "refs/heads/main", hash: `h${commits.length}` } };
    },
  };
}

describe("bootShadowLoop → live runtime branch (T043) + confirmed-facts writer (T045)", () => {
  it("assembles the loop, drives it, serves through makeShadowHandle, and commits facts on cut-over", async () => {
    const originProductsBody = await (await fetch(`${origin.url}/products`)).text();
    const facts = inMemoryFactsWriter();

    // --- 1. BOOT the loop from the origin + injected deps (the SHIPPED seam, not a hand-wire) --------
    const booted = bootShadowLoop({
      origin: origin.url,
      tenantId,
      agent: agent(),
      engine: engine(originProductsBody),
      shadowDomain,
      bar,
      coldThreshold: 2,
      // FR-004: surface the SPA/back-end upstream call the /products exchange fanned out to, so it is
      // captured off the hot path and associated with the request it served.
      collectUpstream: (req: Request): UpstreamCall[] => {
        if (new URL(req.url).pathname !== "/products") return [];
        return [
          {
            id: "",
            tenantId,
            servesRequestId: "",
            endpoint: "https://api.internal/products",
            method: "GET",
            observable: true,
          },
        ];
      },
      factsWriter: facts,
      author: { name: "owner", email: "owner@acme.example" },
    });

    // The least-privilege grant is scoped to EXACTLY the origin host (R1/FR-015).
    expect(booted.capabilities.networkHosts).toEqual([new URL(origin.url).hostname]);
    expect(booted.capabilities.storage).toBe("unstorage");

    // --- 2. drive real GET traffic through the ASSEMBLED proxy (byte-faithful) → observe -------------
    for (const path of GET_MIX) {
      const served = await booted.shadow.proxy.handle(new Request(`http://proxy.local${path}`));
      expect(served.status).toBe(200);
    }
    // Let the fire-and-forget observer + upstream collector flush.
    await new Promise((r) => setTimeout(r, 80));
    const corpus = await booted.storage.getCorpus(tenantId);
    expect(corpus.pairCount).toBeGreaterThan(0);
    // FR-004: the upstream call was captured and ASSOCIATED with a served request.
    expect(corpus.upstreamCalls.length).toBeGreaterThan(0);
    const up = corpus.upstreamCalls.find((u) => u.endpoint === "https://api.internal/products");
    expect(up).toBeDefined();
    expect(up!.servesRequestId.length).toBeGreaterThan(0); // stamped to the pair it served

    // --- 3. learn → render → score one real cycle -------------------------------------------------
    const routes = await booted.learner.learn(corpus);
    for (const r of routes) await booted.storage.putRoute(r);
    const products = routes.find((r) => r.routePattern === "/products");
    expect(products).toBeDefined();
    // FR-008: the endpoint→route call graph produced a candidate tool for /products (fed by FR-004).
    expect(products!.candidateTools.map((t) => t.endpoint)).toContain("https://api.internal/products");

    const productsRender = await booted.renderer.render(products!);
    await booted.storage.putRender(productsRender);
    const productsScore = await booted.scorer.score({
      route: products!,
      render: productsRender,
      origin: booted.originSite,
    });
    expect(productsScore.contentParity).toBeGreaterThan(0.9);

    // --- 4a. serve a NON-cut-over route through the REAL runtime branch: byte-faithful origin --------
    // An Ever Zero-handle double that must NOT be reached for a non-cut-over route (it would be the wrong arm).
    const everHandle = async (_req: Request): Promise<Response> =>
      new Response("<ever>rendered by ever</ever>", { status: 200, headers: { "content-type": "text/html" } });
    const handle = makeShadowHandle(everHandle, booted.shadow);

    const proxied = await handle(new Request("http://front.local/products"));
    expect(proxied.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.proxy);
    // The served bytes are the ORIGIN's (FR-002/AS-1), not the Ever Zero render.
    expect(await proxied.text()).toBe(originProductsBody);

    // --- 4b. promote /products → confirmed-facts commit (T045) + Ever Zero arm now serves it -------------
    // Bind a real §35 data source first (FR-017 / R3), so the committed facts carry the bound ref.
    await booted.cutover.bindDataSource("/products", "datasource:catalog@main");
    const cutover = await booted.cutover.promote("/products", "owner@acme.example");
    expect(cutover.originFallback).toBe(true);
    expect(cutover.reversible).toBe(true);

    // The confirmed-FACTS commit landed through the reviewable-commit GitProvider (T045/FR-017).
    expect(facts.commits.length).toBe(1);
    const commit = facts.commits[0]!;
    expect(commit.files.length).toBe(1);
    const factFile = commit.files[0]!;
    expect(factFile.path).toBe(".ever/shadow/routes/products.json");
    expect("bytes" in factFile).toBe(true);
    const factJson = JSON.parse(new TextDecoder().decode((factFile as { bytes: Uint8Array }).bytes));
    // Facts ONLY: route config + kit schemas + bound data-source ref. NEVER corpus/render/code.
    expect(factJson.routePattern).toBe("/products");
    expect(factJson.kind).toBe("read");
    expect(factJson.kitSchemas).toEqual([{ name: "ProductCard", schema: { fields: ["name", "price"] } }]);
    expect(factJson.boundDataSourceRef).toBe("datasource:catalog@main");
    expect(factJson.output).toBeUndefined(); // no render
    expect(factJson.body).toBeUndefined(); // no corpus body
    expect(JSON.stringify(factJson)).not.toContain("Aeron Chair"); // no origin/corpus content
    expect(commit.message).toContain("cut over /products");

    // The promoted route is now in the proxy's live cut-over set, so the runtime branch serves it via
    // the Ever Zero arm (origin retained as fallback). `makeShadowHandle` reads `cutoverRoutes()` per request.
    const everServed = await handle(new Request("http://front.local/products"));
    expect(everServed.headers.get(SHADOW_SERVED_BY_HEADER)).toBe(SHADOW_ARM.cutover);
    expect(await everServed.text()).toBe("<ever>rendered by ever</ever>");
  });

  it("refuses a below-bar route and a mutation, and writes NO facts for a refusal (FR-013)", async () => {
    const originProductsBody = await (await fetch(`${origin.url}/products`)).text();
    const facts = inMemoryFactsWriter();
    const booted = bootShadowLoop({
      origin: origin.url,
      tenantId: "t2",
      agent: agent(),
      engine: engine(originProductsBody),
      shadowDomain,
      bar,
      coldThreshold: 1,
      factsWriter: facts,
    });

    // Drive GETs + inject one mutation for classification (never replayed).
    for (const path of GET_MIX) await booted.shadow.proxy.handle(new Request(`http://proxy.local${path}`));
    await booted.observer.capture({
      req: new Request("http://proxy.local/cart", { method: "POST" }),
      res: new Response('{"added":true}', { status: 201, headers: { "content-type": "application/json" } }),
      upstream: [],
      visitorClass: { id: "anon", authenticated: false, tenantId: "t2" },
    });
    await new Promise((r) => setTimeout(r, 60));

    const corpus = await booted.storage.getCorpus("t2");
    const routes = await booted.learner.learn(corpus);
    for (const r of routes) await booted.storage.putRoute(r);
    const cart = routes.find((r) => r.routePattern === "/cart");
    expect(cart?.kind).toBe("mutation");
    expect(cart?.state).toBe("excluded");

    // /search never cleared the bar (no render/score) and /cart is a mutation — both refused, no commit.
    await expect(booted.cutover.promote("/search", "owner@acme.example")).rejects.toThrow();
    await expect(booted.cutover.promote("/cart", "owner@acme.example")).rejects.toThrow();
    expect(facts.commits.length).toBe(0);
  });
});
