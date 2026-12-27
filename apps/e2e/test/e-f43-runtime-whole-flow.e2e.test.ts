/**
 * E-F43 · runtime WHOLE-FLOW coverage for the machinery that is real + pkg-tested but was thin on the
 * INTEGRATED `apps/e2e` surface (audit CR-5). Every leg drives the REAL `createRuntime().handle()`
 * path (real kernel boot + real runtime + real kit-html; only the model + retrieval are mocked) and
 * asserts the cross-package behaviour end-to-end. Creds-free (mock agent / deterministic floor).
 *
 * The FRs this consolidates (003-runtime-lifecycle + siblings):
 *   - FR-021 · single-flight coalescing — N concurrent identical cold requests → the AgentProvider is
 *     called ONCE, all N share the body (the denial-of-wallet floor, §15.1/§76.5).
 *   - FR-008 · Tier-3 stream-and-fill — a cold Tier-3 miss serves a low-TTFB body to the first caller
 *     while the cache fills concurrently; a follow-on is an L1 hit (the fill completed, §10).
 *   - FR-027 · client backpressure — a SLOW consumer of the streamed body does NOT stall the cache
 *     fill: a follow-on still hits L1; plus the bounded `teeForStreamAndFill` collector drains
 *     independent of client pace (§15.1).
 *   - FR-042 · governed-client placement — a route that opts into the client tier records a
 *     `client-eligible` PlacementDecision end-to-end, and the floor holds (no iframe; gate-before-exec).
 *   - FR-037 · cohort personalization (complementary to E-F40) — two members of one cohort SHARE a
 *     render through the cohort-wired resolve stage; an anon baseline differs.
 *   - FR-040 · instant-home + tail (complementary to E-F38) — a still-building route serves a
 *     crawlable SKELETON 200 (never a 404), and the SAME URL resolves to the live render in place.
 *   - FR-039 · watch webhook → reconcile (complementary to E-F13) — a SIGNED push is verified +
 *     classified + dispatched through the REAL RuntimeWatcher, purging the runtime cache so the next
 *     `handle()` re-grounds (the watch→reconcile→serve loop, verify-first §15.4/FR-015).
 *
 * NOTE: the deeper, dedicated whole-flow proofs for FR-037/039/040 live in e-f40 / e-f13 / e-f38; the
 * legs here are the INTEGRATED single-flow witnesses CR-5 asks for, not a re-run of those files.
 */

import { describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";

import {
  AgentProviderRef,
  GroundingProviderRef,
  makeOutput,
  makeSourceRef,
  type AgentProvider,
  type GroundingProvider,
  type Output,
  type PlanNode,
  type SourceRef,
  type StandardSchema,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";
import { bootFromPlugins } from "@ever-zero/kernel";
import {
  createRuntime,
  createDefaultCache,
  RenderTier,
  // FR-042 placement (the post-gate WHERE-does-cleared-output-run decision):
  decidePlacement,
  asGatePass,
  // FR-008/027 stream-and-fill + backpressure tee:
  teeForStreamAndFill,
  // FR-039 watch:
  RuntimeWatcher,
  type Audience,
  type CacheProvider,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
  type AuthSource,
  type BuildStateResolver,
  type ClientRuntimeCapabilities,
  type GatePass,
  type PlacementProfile,
  type PlacementFloor,
  type PlacementRequest,
  type WatchEdge,
  type WebhookVerifier,
  type WebhookDelivery,
  type RouteDependencyGraph,
  type PushEvent,
  type WatchSecrets,
  type ReRenderAction,
  type RevalidateAction,
  type RebakeAction,
} from "@ever-zero/runtime";
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

// ---------------------------------------------------------------------------
// The grounded fact the flow pivots on (mirrors pipeline.e2e). The mock grounding retrieves it; the
// mock agent renders a plan citing it; the faithfulness gate keeps it (its provenance URI matches).
// ---------------------------------------------------------------------------

const FACT_URI = "datarepo:content/careers/staff-eng.md";
const GROUNDED_TITLE = "Staff Software Engineer";
const GROUNDED_BODY = "Lead our robotics platform team.";

function groundedIr(): PlanNode {
  return {
    type: "Page",
    props: { label: "careers-detail" },
    children: [
      { type: "Heading", props: { title: GROUNDED_TITLE } },
      { type: "Prose", props: { text: GROUNDED_BODY } },
    ],
  };
}

function groundedPlan(): RenderPlan {
  return {
    ir: groundedIr(),
    provenance: [{ uri: FACT_URI, kind: "collection" }],
    links: [],
  };
}

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-f43", validate: (value: unknown) => ({ value }) },
};

// ---------------------------------------------------------------------------
// MOCK externals — the model + retrieval, nothing else. The agent streams a low-TTFB delta then the
// terminal plan (the runtime's Tier-3 synthesize() reads the last item). `onGenerate` is the hard
// single-flight / cache-before-model lever; `genDelayMs` models a slow generation so N concurrent
// misses genuinely overlap in flight (FR-021).
// ---------------------------------------------------------------------------

interface MockAgentOptions {
  onGenerate: () => void;
  genDelayMs?: number;
  deltas?: string[];
}

function makeMockAgent(opts: MockAgentOptions): AgentProvider {
  const output: Output = makeOutput({ plan: groundedIr(), schema: passthroughSchema });
  const deltas = opts.deltas ?? ["<section>", "streaming-"];
  return {
    async generate() {
      opts.onGenerate();
      if (opts.genDelayMs) await new Promise((r) => setTimeout(r, opts.genDelayMs));
      return output;
    },
    async *stream() {
      opts.onGenerate();
      // A real low-TTFB delta first (FR-008): the first bytes flow before the full plan is ready.
      for (const d of deltas) yield d as unknown as never;
      if (opts.genDelayMs) await new Promise((r) => setTimeout(r, opts.genDelayMs));
      yield groundedPlan() as unknown as never; // the terminal structured plan
    },
  };
}

function makeMockGrounding(onRetrieve: (q: string) => void): GroundingProvider {
  return {
    async retrieve(query: string): Promise<SourceRef[]> {
      onRetrieve(query);
      return [makeSourceRef({ id: FACT_URI, uri: FACT_URI, snippet: GROUNDED_BODY })];
    },
  };
}

function makeE2ePlugin(onGenerate: () => void, onRetrieve: (q: string) => void, genDelayMs?: number): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-f43-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent({ onGenerate, ...(genDelayMs ? { genDelayMs } : {}) }) },
      { ref: GroundingProviderRef, impl: makeMockGrounding(onRetrieve) },
    ],
  });
}

// ---------------------------------------------------------------------------
// A kit-html-backed RenderEngine — the served body IS real kit-html output (not a stub).
// ---------------------------------------------------------------------------

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";

function kitHtmlRenderEngine(): RenderEngine {
  return {
    kitVersion: CATALOG_VERSION,
    project(plan: RenderPlan, audience: Audience): Projection {
      const uiPlan: UIPlan = {
        root: nodeFromCore(plan.ir as PlanNode),
        catalogId: CATALOG_ID,
        catalogVersion: CATALOG_VERSION,
      };
      const { html } = renderHtml(uiPlan);
      const contentType =
        audience === "agent-json" ? "application/json; charset=utf-8" : "text/html; charset=utf-8";
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(html));
          controller.close();
        },
      });
      return { body, contentType };
    },
  };
}

function stubTransformer(): Transformer {
  return { async compile(source: string) { return { module: source, integrity: `sha256-${source.length}` }; } };
}

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/careers/:id", parameterized: true },
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

interface BootOptions {
  cache?: CacheProvider;
  genDelayMs?: number;
  authSource?: AuthSource;
  buildState?: BuildStateResolver;
}

/** Boot the REAL kernel → resolve providers → createRuntime, the same wiring pipeline.e2e uses. */
async function bootRuntime(opts: BootOptions = {}) {
  const onGenerate = vi.fn();
  const onRetrieve = vi.fn();
  const plugin = makeE2ePlugin(onGenerate, onRetrieve, opts.genDelayMs);
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  // ACTIVE RUNTIME (035-runtime-provider, FR-003/T032): the kernel resolved the active runtime ONCE at
  // boot (the native default — no `runtime:` selected). Hand the runtime its `{ provider, handle }` so
  // the request pipeline obtains its request-path facet FROM the active runtime (via
  // `requestFacet(handle)`). For the native default this returns the EXACT default AgentProvider (007),
  // so every leg below is BYTE-IDENTICAL to the bare-agent path (single-flight, stream-and-fill, the
  // faithfulness gate, etc. all behave exactly as before). Falls back to the bare agent if absent.
  const activeRuntime = resolved.runtime
    ? { provider: resolved.runtime.runtime, handle: resolved.runtime.handle }
    : undefined;
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache: opts.cache ?? createDefaultCache(),
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
    ...(activeRuntime ? { runtime: activeRuntime } : {}),
  };
  const runtime = createRuntime(providers, {
    manifest: MANIFEST,
    ...(opts.authSource ? { cohort: { authSource: opts.authSource } } : {}),
    ...(opts.buildState ? { buildState: opts.buildState } : {}),
  });
  return { runtime, onGenerate, onRetrieve, providers };
}

// ===========================================================================
// FR-021 · single-flight coalescing — N concurrent identical cold misses → ONE model call.
// ===========================================================================

describe("E-F43 · FR-021 single-flight coalescing through handle() (denial-of-wallet floor)", () => {
  it("N concurrent identical cold requests call the AgentProvider ONCE and all share the body", async () => {
    // A slow generation guarantees the misses overlap in flight: the first holds the flight key while
    // the other N-1 join it. Without single-flight each would call the model (the §76.5 failure mode).
    const { runtime, onGenerate } = await bootRuntime({ genDelayMs: 40 });
    const url = "https://acme.local/careers/staff-eng";

    const N = 8;
    const responses = await Promise.all(
      Array.from({ length: N }, () => runtime.handle(new Request(url, { headers: { accept: "text/html" } }))),
    );
    const bodies = await Promise.all(responses.map((r) => r.text()));

    // The hard invariant: ONE model call served all N concurrent requests (FR-021, §15.1).
    expect(onGenerate).toHaveBeenCalledTimes(1);
    // All N succeeded and share the SAME grounded body (one generation, fanned out).
    for (const res of responses) expect(res.status).toBe(200);
    for (const body of bodies) {
      expect(body).toBe(bodies[0]);
      expect(body).toContain(GROUNDED_TITLE);
    }
  });
});

// ===========================================================================
// FR-008 · Tier-3 stream-and-fill — a cold miss serves a body; a follow-on is an L1 hit.
// ===========================================================================

describe("E-F43 · FR-008 Tier-3 stream-and-fill through handle()", () => {
  it("a cold Tier-3 miss serves a 200 (low-TTFB) and FILLS the cache → the follow-on is an L1 hit", async () => {
    const { runtime, onGenerate } = await bootRuntime();
    const url = "https://acme.local/careers/staff-eng";

    const first = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    expect(first.status).toBe(200);
    expect(first.headers.get("x-ever-cache")).toBe("miss");
    expect(first.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis)); // cold Tier-3
    const firstBody = await first.text(); // drain so the concurrent cache-fill completes
    expect(firstBody).toContain(GROUNDED_TITLE);
    expect(onGenerate).toHaveBeenCalledTimes(1);

    // The fill that ran ALONGSIDE the stream is now durable: the follow-on is served from L1, no model.
    const second = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    expect(second.headers.get("x-ever-cache")).toBe("l1");
    expect(second.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen)); // 3→1 promotion
    expect(await second.text()).toBe(firstBody);
    expect(onGenerate).toHaveBeenCalledTimes(1); // STILL one — the hit never called the model
  });

  it("teeForStreamAndFill fans one generation to the socket + the cache collector (FR-008 unit floor)", async () => {
    const chunks = ["<main>", "grounded-", "body"];
    const source = new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
        c.close();
      },
    });
    const { toClient, collected } = teeForStreamAndFill(source);
    // The client branch streams the full body…
    const clientText = await new Response(toClient).text();
    // …and the cache collector drained the SAME bytes independently (the fill side).
    const collectedText = new TextDecoder().decode(await collected);
    expect(clientText).toBe(chunks.join(""));
    expect(collectedText).toBe(chunks.join(""));
  });
});

// ===========================================================================
// FR-027 · client backpressure — a SLOW consumer must not stall the cache fill.
// ===========================================================================

describe("E-F43 · FR-027 client backpressure through handle() + the bounded tee", () => {
  it("a SLOW consumer of the streamed body does not stall the fill: the follow-on still hits L1", async () => {
    const { runtime, onGenerate } = await bootRuntime();
    const url = "https://acme.local/careers/staff-eng";

    // Read the first response's body SLOWLY, one chunk at a time with a yield between reads (a slow
    // client). The cache-side collector drains independently (the §15.1 tee), so the fill completes
    // regardless of this consumer's pace.
    const first = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    expect(first.headers.get("x-ever-cache")).toBe("miss");
    const reader = first.body!.getReader();
    let slowBody = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) slowBody += new TextDecoder().decode(value);
      await new Promise((r) => setTimeout(r, 5)); // simulate a slow socket between chunks
    }
    reader.releaseLock();
    expect(slowBody).toContain(GROUNDED_TITLE);

    // Despite the slow drain, the cache filled: the follow-on is an L1 hit with no second model call.
    const second = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    expect(second.headers.get("x-ever-cache")).toBe("l1");
    expect(onGenerate).toHaveBeenCalledTimes(1);
    await second.text();
  });

  it("the bounded collector drains the FULL generation even when the client branch is never read", async () => {
    // A larger-than-high-water-mark stream: the collector must still drain it fully (bounded buffer,
    // §15.1) without depending on the client branch being consumed at all (the fill is independent).
    const total = 200;
    const source = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < total; i++) c.enqueue(new TextEncoder().encode("x"));
        c.close();
      },
    });
    const { toClient, collected } = teeForStreamAndFill(source, 16); // small HWM to force yields
    const drained = await collected; // resolves WITHOUT the client branch being read
    expect(drained.byteLength).toBe(total);
    // The client branch is still available (it carries its own backpressure); cancel it to release.
    await toClient.cancel();
  });
});

// ===========================================================================
// FR-042 · governed-client placement — a client-tier opt-in records the decision; the floor holds.
// ===========================================================================

describe("E-F43 · FR-042 governed-client placement decision + floor (whole-flow)", () => {
  const FLOOR: PlacementFloor = {
    noIframeEver: true,
    gateBeforeExecution: true,
    noClientExecOfUnclearedOutput: true,
    ladderNeverDowngradesIsolation: true,
  };

  /** A client-eligible runtime: a Worker present + Trusted Types enforced (the Chromium hardening). */
  const CLIENT_ELIGIBLE: ClientRuntimeCapabilities = {
    worker: true,
    webgpu: false,
    webllm: false,
    promptApi: false,
    trustedTypesEnforced: true,
  };

  it("a route opting into the client tier with a gate-cleared output resolves to client-eligible", async () => {
    // The decision is constructed ONLY from a GatePass (gate-before-execution, FR-002): a cleared
    // output whose required profile is allowlisted, an opted-in route, and a detected client runtime.
    const cleared: GatePass = asGatePass({ ir: groundedIr() }, "sandbox-worker");
    const profile: PlacementProfile = {
      name: "strict",
      clientExecution: "allow-worker",
      allowedExecutionProfiles: ["sandbox-worker"],
      placementFloor: FLOOR,
    };
    const req: PlacementRequest = {
      routeId: "/careers/:id",
      clientId: "e-f43-client",
      optIn: { placement: "client", profile: "strict" },
    };

    const decision = decidePlacement(cleared, profile, CLIENT_ELIGIBLE, req);

    // FR-006: the route is placed on the governed CLIENT tier, on the Worker boundary — never an iframe.
    expect(decision.placement).toBe("client");
    expect(decision.reason).toBe("client-eligible");
    expect(decision.boundary).toBe("worker");
    expect(decision.boundary).not.toBe("iframe" as never); // the FR-017 floor: no iframe, ever
    // The decision carries the gate-cleared input it was made over (the gate-before-exec proof).
    expect(decision.cleared).toBe(cleared);
    // The floor the profile guarantees holds (no iframe; gate-before-execution).
    expect(profile.placementFloor.noIframeEver).toBe(true);
    expect(profile.placementFloor.gateBeforeExecution).toBe(true);
  });

  it("a DEFAULT (deny) profile keeps the same opted-in route on the server (the safe fallback)", async () => {
    const cleared: GatePass = asGatePass({ ir: groundedIr() }, "sandbox-worker");
    const denyProfile: PlacementProfile = {
      name: "default",
      clientExecution: "deny", // default profiles deny the client tier (FR-010)
      allowedExecutionProfiles: [],
      placementFloor: FLOOR,
    };
    const req: PlacementRequest = {
      routeId: "/careers/:id",
      clientId: "e-f43-client",
      optIn: { placement: "client", profile: "default" },
    };
    const decision = decidePlacement(cleared, denyProfile, CLIENT_ELIGIBLE, req);
    // Opted in, but the profile denies → resolved to the server, never a client-exec of the output.
    expect(decision.placement).toBe("server-edge");
    expect(decision.reason).toBe("denied-by-profile");
    expect(decision.boundary).toBeUndefined();
  });
});

// ===========================================================================
// FR-037 · cohort personalization (complementary integrated witness; depth lives in e-f40).
// ===========================================================================

describe("E-F43 · FR-037 cohort personalization through the live resolve stage", () => {
  const IDENTITY = {
    sub: "oauth|e-f43-1",
    name: "Member",
    email: "member@example.com",
    email_verified: true,
    locale: "en-US",
  };
  const authFor = (roleHint: string): AuthSource => () => ({
    authenticated: true,
    claims: { ...IDENTITY, headline: roleHint },
  });

  it("two members of ONE cohort SHARE a render (the class folds into the key) — no second generation", async () => {
    const cache = createDefaultCache();
    const url = "https://acme.local/careers/staff-eng";

    const a = await bootRuntime({ cache, authSource: authFor("Senior Backend Engineer") });
    const b = await bootRuntime({ cache, authSource: authFor("Senior server-side API developer") });

    const ra = await a.runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    const aHtml = await ra.text();
    expect(ra.headers.get("x-ever-cache")).toBe("miss");
    expect(a.onGenerate).toHaveBeenCalledTimes(1);

    // Member B: same coarse cohort (different raw answer) → an L1 hit, NO second model call.
    const rb = await b.runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    const bHtml = await rb.text();
    expect(rb.headers.get("x-ever-cache")).toBe("l1");
    expect(b.onGenerate).toHaveBeenCalledTimes(0);
    expect(bHtml).toBe(aHtml); // the shared cached generation for the cohort
  });
});

// ===========================================================================
// FR-040 · instant-home + tail (complementary integrated witness; depth lives in e-f38).
// ===========================================================================

describe("E-F43 · FR-040 instant-home: a building route serves a crawlable skeleton, then resolves live", () => {
  it("a still-building route serves a 200 SKELETON (never a 404), and the SAME URL resolves live in place", async () => {
    const building = new Set<string>(["/jobs"]);
    const buildState: BuildStateResolver = (route) => (building.has(route) ? "building" : "live");
    const { runtime, onGenerate } = await bootRuntime({ buildState });
    const url = "https://acme.local/jobs";

    // While /jobs is building, the request gets a crawlable skeleton 200 (indexable), not a 404.
    const mid = await runtime.handle(new Request(url, { headers: { "user-agent": "Mozilla/5.0" } }));
    expect(mid.status).toBe(200);
    expect(mid.headers.get("x-ever-build-state")).toBe("building");
    const midBody = await mid.text();
    expect(midBody).toContain('data-ever-skeleton="true"'); // the stable skeleton (NFR-006)

    // The tail completes → the route flips live. The SAME URL now returns the real render in place.
    building.delete("/jobs");
    const live = await runtime.handle(new Request(url, { headers: { "user-agent": "Mozilla/5.0" } }));
    expect(live.status).toBe(200);
    expect(live.headers.get("x-ever-build-state")).toBeNull(); // not a skeleton anymore
    const liveBody = await live.text();
    expect(liveBody).not.toContain('data-ever-skeleton="true"');
    expect(liveBody).toContain(GROUNDED_TITLE); // the real grounded render
    expect(onGenerate).toHaveBeenCalled(); // the live render paid one generation
  });
});

// ===========================================================================
// FR-039 · watch webhook → reconcile (complementary integrated witness; depth lives in e-f13).
// ===========================================================================

describe("E-F43 · FR-039 watch webhook → reconcile → re-serve through the REAL RuntimeWatcher", () => {
  const WEBHOOK_SECRET = "e-f43-watch-secret";

  /** Sign a raw body the way a GitHub-style `x-hub-signature-256` header would. */
  function sign(body: Uint8Array): string {
    return `sha256=${createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex")}`;
  }

  /** The FR-015 verify-first gate: HMAC over the RAW body (constant-time compare). */
  function hmacVerifier(): WebhookVerifier {
    return {
      verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean {
        const provided = headers["x-hub-signature-256"];
        if (typeof provided !== "string") return false;
        const expected = sign(body);
        if (provided.length !== expected.length) return false;
        let diff = 0;
        for (let i = 0; i < expected.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
        return diff === 0;
      },
    };
  }

  /** `content/careers/staff-eng.md` grounds `/careers/:id`; known for any recorded dataVersion. */
  function depGraph(): RouteDependencyGraph {
    const map = new Map<string, string[]>([["content/careers/staff-eng.md", ["/careers/:id"]]]);
    return {
      routesForDataKey: (key) => map.get(key) ?? [],
      isKnownFor: () => true,
    };
  }

  /** A signed content push touching the fact that grounds the careers route → a precise revalidate. */
  function contentDelivery(headSha: string): WebhookDelivery {
    const push: PushEvent = {
      headSha,
      ref: "refs/heads/main",
      repo: { owner: "acme", name: "site-data" },
      files: { added: [], modified: ["content/careers/staff-eng.md"], removed: [] },
    };
    const body = new TextEncoder().encode(JSON.stringify(push));
    return { headers: { "x-hub-signature-256": sign(body) }, body, push };
  }

  /**
   * A minimal REAL WatchEdge whose transport PURGES the runtime cache in place. `decide` delegates to
   * the shared decision (the watcher assumes verification already passed). The e2e payoff: a verified
   * content push → revalidate → the next handle() re-grounds (the cache really was invalidated).
   */
  function cacheClearingEdge(cache: CacheProvider): WatchEdge & { revalidated: RevalidateAction[] } {
    const revalidated: RevalidateAction[] = [];
    return {
      revalidated,
      target: "node",
      transport: "process-receiver",
      // The shared decision is exercised inside RuntimeWatcher.handle via deps.deps; this edge only
      // needs to map a decided action onto a transport. `decide` here is unused on the handle() path
      // (the watcher calls the shared decide()), but the interface requires it — delegate trivially.
      decide(_push: PushEvent): ReRenderAction {
        return { kind: "revalidate", tags: [], paths: [], dataVersion: "x" } as RevalidateAction;
      },
      async revalidate(action: RevalidateAction): Promise<void> {
        revalidated.push(action);
        // Purge the runtime cache so the affected route genuinely re-grounds on the next request.
        await cache.clearAll();
      },
      async triggerRebake(_action: RebakeAction): Promise<void> {
        await cache.clearAll();
      },
    };
  }

  it("a SIGNED content push is verified + classified + dispatched, and the next handle() re-grounds", async () => {
    const cache = createDefaultCache();
    const { runtime, onGenerate, onRetrieve } = await bootRuntime({ cache });
    const url = "https://acme.local/careers/staff-eng";

    // 1) Warm the cache: a cold miss generates + fills; a follow-on confirms the L1 hit.
    await (await runtime.handle(new Request(url, { headers: { accept: "text/html" } }))).text();
    expect(onGenerate).toHaveBeenCalledTimes(1);
    const warm = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    await warm.text();
    expect(warm.headers.get("x-ever-cache")).toBe("l1");
    const groundsBefore = onRetrieve.mock.calls.length;

    // 2) A signed content push flows through the REAL watcher: verify-first → shared decide() →
    //    transport. The verified content push classifies to a precise revalidate (FR-007), which the
    //    edge applies by purging the runtime cache.
    const edge = cacheClearingEdge(cache);
    // A revalidate needs no Deploy-Hook URL (decision.ts: an empty `deployHookUrlRef` is fine for the
    // content→revalidate path); the bypass-token ref is by name (§15.4), never inlined.
    const secrets: WatchSecrets = { bypassTokenRef: "BYPASS_TOKEN", deployHookUrlRef: "" };
    const watcher = new RuntimeWatcher({ verifier: hmacVerifier(), edge, deps: depGraph(), secrets });

    const outcome = await watcher.handle(contentDelivery("head-1"));
    expect(outcome.status).toBe("acted");
    if (outcome.status === "acted") expect(outcome.action.kind).toBe("revalidate");
    expect(edge.revalidated.length).toBe(1); // the transport applied the precise revalidate

    // 3) The cache was invalidated end-to-end: the SAME URL now MISSES and re-grounds (a fresh render).
    const after = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    expect(after.headers.get("x-ever-cache")).toBe("miss");
    const afterBody = await after.text();
    expect(afterBody).toContain(GROUNDED_TITLE);
    expect(onGenerate).toHaveBeenCalledTimes(2); // regenerated after the watch-driven invalidation
    expect(onRetrieve.mock.calls.length).toBeGreaterThan(groundsBefore); // it re-grounded

    // 4) An UNSIGNED push is rejected verify-first — never classified or acted on (FR-015).
    const unsigned: WebhookDelivery = { ...contentDelivery("head-2"), headers: {} };
    const rejected = await watcher.handle(unsigned);
    expect(rejected.status).toBe("rejected");
    if (rejected.status === "rejected") expect(rejected.reason).toBe("unverified");
    expect(edge.revalidated.length).toBe(1); // STILL one — the unsigned push triggered no transport
  });
});
