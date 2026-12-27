/**
 * @ever-zero/shadow — coverage closure.
 *
 * Drives previously-uncovered REAL guard/error paths to genuine observable behavior:
 *   - every `create*` factory's load-bearing argument validation (empty tenantId / missing injected
 *     dep) throws a TypeError (FR-015/NFR-003/NFR-008) — the constructor guards;
 *   - `declaredCapabilities` rejects a malformed / host-less origin (loud config error, R1);
 *   - the shadow storage refuses a cross-tenant pair write (FR-015 isolation).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startFakeOrigin } from "./fixtures/fake-origin.mjs";

import {
  createCutoverController,
  createLearner,
  createObserver,
  createParityScorer,
  createPrivacyGate,
  createProxyHandler,
  createShadowRenderer,
  createShadowStorage,
  declaredCapabilities,
} from "../src/index.js";
import type { CutoverBar, LearnedRoute } from "@ever-zero/core/shadow";

// A minimal valid injected dep for the factories that require one.
const agent = { generate: async () => ({ plan: { type: "x", props: {} } }) } as never;
const engine = { render: () => "<html></html>" } as never;

describe("shadow create* factories — empty tenantId throws a TypeError (FR-015)", () => {
  it("each tenantId-scoped factory refuses an empty tenantId", () => {
    expect(() => createCutoverController({ tenantId: "" } as never)).toThrow(/tenantId/);
    expect(() => createLearner({ tenantId: "", agent } as never)).toThrow(/tenantId/);
    expect(() => createParityScorer({ tenantId: "" } as never)).toThrow(/tenantId/);
    expect(() => createPrivacyGate({ tenantId: "" } as never)).toThrow(/tenantId/);
    expect(() => createShadowRenderer({ tenantId: "", engine } as never)).toThrow(/tenantId/);
    expect(() => createShadowStorage({ tenantId: "" } as never)).toThrow(/tenantId/);
  });
});

describe("shadow create* factories — a missing injected dependency throws a TypeError", () => {
  it("createLearner requires an injected AgentProvider", () => {
    expect(() => createLearner({ tenantId: "t1", agent: null } as never)).toThrow(/AgentProvider/);
  });
  it("createShadowRenderer requires an injected RenderEngine", () => {
    expect(() => createShadowRenderer({ tenantId: "t1", engine: null } as never)).toThrow(
      /RenderEngine/,
    );
  });
});

describe("declaredCapabilities — a malformed / host-less origin is a loud config error (R1)", () => {
  it("throws for a non-URL origin", () => {
    expect(() => declaredCapabilities({ origin: "not a url" })).toThrow(/absolute origin URL/);
  });
  it("throws for a URL with no host (e.g. a file: URL)", () => {
    expect(() => declaredCapabilities({ origin: "file:///nohost" })).toThrow(/no host/);
  });
  it("returns the bare host as the sole network grant for a valid origin", () => {
    const caps = declaredCapabilities({ origin: "https://acme.example:8443/base" });
    expect(caps.networkHosts).toEqual(["acme.example"]);
  });
});

describe("shadow storage — refuses a cross-tenant pair write (FR-015 isolation)", () => {
  it("throws when persisting a pair whose tenantId differs from the store handle's tenant", async () => {
    const store = createShadowStorage({ tenantId: "tenant-a" });
    await expect(
      store.putPair({ id: "p1", tenantId: "tenant-b" } as never),
    ).rejects.toThrow(/tenant isolation|refusing to persist/);
  });
});

describe("shadow proxy-handler — a failing renderCutover falls through to the retained origin", () => {
  let origin: Awaited<ReturnType<typeof startFakeOrigin>>;
  beforeAll(async () => {
    origin = await startFakeOrigin();
  });
  afterAll(async () => {
    await origin.close();
  });

  it("when renderCutover THROWS, the cut-over route degrades to the origin pass-through (FR-011/12)", async () => {
    const proxy = createProxyHandler({
      origin: { id: "o1", url: origin.url, tenantId: "t1", reachable: true },
      cutoverRoutes: ["/products"],
      // The Ever Zero render for the cut-over route fails → the proxy must NOT 5xx; it falls through to the
      // retained origin (the try/catch arm), serving the origin's bytes instead.
      renderCutover: () => {
        throw new Error("ever render exploded");
      },
    } as never);
    const served = await proxy.handle(new Request(`${origin.url}/products`));
    expect(served.status).toBe(200);
    // The body came from the origin (the fall-through), not the (throwing) Ever Zero renderer.
    expect(served.headers.get("x-origin-fixture")).toBe("fake-origin");
  });
});

describe("shadow observer — a non-json/non-html response is captured as bodyKind 'other'", () => {
  it("classifies a text/plain response as the 'other' body kind (the fallthrough arm)", async () => {
    const tenantId = "t-obs";
    const storage = createShadowStorage({ tenantId });
    const gate = createPrivacyGate({ tenantId });
    const observer = createObserver({ gate, storage, tenantId } as never);
    await observer.capture({
      req: new Request("http://proxy.local/robots.txt"),
      res: new Response("User-agent: *", { status: 200, headers: { "content-type": "text/plain" } }),
      upstream: [],
      visitorClass: { id: "anon", authenticated: false, tenantId },
    } as never);
    const corpus = await storage.getCorpus(tenantId);
    expect(corpus.pairs[0]!.response.bodyKind).toBe("other");
  });
});

describe("shadow cutover-controller — promote-unknown throw + origin-down 503 fallback", () => {
  const tenantId = "t-cut";
  const bar: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };

  it("promote throws for a route that is not in the catalog (eligibility unverifiable)", async () => {
    const ctl = createCutoverController({ storage: createShadowStorage({ tenantId }), tenantId, bar });
    await expect(ctl.promote("/never-learned", "owner@acme")).rejects.toThrow(/unknown route/);
  });

  it("onOriginUnavailable returns a 503 when there is no cached last-good render", async () => {
    const ctl = createCutoverController({ storage: createShadowStorage({ tenantId }), tenantId, bar });
    const res = await ctl.onOriginUnavailable("/no-cache");
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("5");
  });
});

describe("shadow learner — parseBody keeps a non-JSON upstream body as a raw string", () => {
  it("learns from a captured pair whose response body is NOT JSON (parseBody catch arm)", async () => {
    const tenantId = "t-learn";
    const storage = createShadowStorage({ tenantId });
    const gate = createPrivacyGate({ tenantId });
    const observer = createObserver({ gate, storage, tenantId } as never);
    // Capture a NON-JSON (html) body so the learner's parseBody falls into the `catch → return body` arm.
    await observer.capture({
      req: new Request("http://proxy.local/page"),
      res: new Response("<html>not json</html>", { status: 200, headers: { "content-type": "text/html" } }),
      upstream: [],
      visitorClass: { id: "anon", authenticated: false, tenantId },
    } as never);
    const agentStub = {
      generate: async () => ({
        plan: { type: "Page", props: {} },
        candidateKitSchemas: [],
        candidateTools: [],
      }),
    };
    const learner = createLearner({ tenantId, agent: agentStub } as never);
    const corpus = await storage.getCorpus(tenantId);
    const routes = await learner.learn(corpus);
    expect(Array.isArray(routes)).toBe(true);
  });
});

describe("shadow renderer — a string-returning engine's output is used verbatim", () => {
  it("uses the engine's string render result directly (the typeof out === 'string' arm)", async () => {
    const tenantId = "t-rend";
    const renderer = createShadowRenderer({
      tenantId,
      engine: { render: () => "<main>rendered</main>" },
    } as never);
    const learned: LearnedRoute = {
      routePattern: "/x",
      tenantId,
      kind: "read",
      state: "eligible",
      extractedData: {},
      candidateKitSchemas: [{ component: "Page", props: {} }] as never,
      candidateTools: [],
      visitorClasses: [{ id: "anon", authenticated: false, tenantId }],
    } as never;
    const out = await renderer.render(learned);
    expect(out.output).toContain("rendered");
  });

  it("coerces a NON-string engine result via String() (the String(out) arm)", async () => {
    const tenantId = "t-rend2";
    // An engine returning a NON-string, NON-null value → lower() falls to `String(out)`.
    const renderer = createShadowRenderer({
      tenantId,
      engine: { render: () => ({ toString: () => "object-render" }) },
    } as never);
    const learned: LearnedRoute = {
      routePattern: "/y",
      tenantId,
      kind: "read",
      state: "eligible",
      extractedData: {},
      candidateKitSchemas: [],
      candidateTools: [],
      visitorClasses: [{ id: "anon", authenticated: false, tenantId }],
    } as never;
    const out = await renderer.render(learned);
    expect(out.output).toBe("object-render");
  });
});
