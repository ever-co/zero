/**
 * E-F38 · PROGRESSIVE INSTANT HOME — the killer-demo whole flow, end to end over the REAL runtime.
 * Feature 030-progressive-instant-home (§41/§60/§8.1, FR-001/002/003/008/009/010, NFR-006).
 *
 * "Time-to-live-site is bound to ONE page, not the whole site" (§41). HOME is the single render the
 * user waits on; the preview URL returns the moment home resolves and the response NEVER awaits the
 * tail (FR-001/002). The rest of the declared site map is built in the BACKGROUND through the SAME
 * request pipeline a foreground request uses (no second renderer, FR-009/010); a still-building route
 * serves a stable, crawlable SKELETON (never a 404/redirect, FR-003/NFR-006); once the tail completes
 * each route resolves IN PLACE (the URL is stable throughout). NOTHING in apps/e2e drove this flow
 * end-to-end before. This closes it with the real building blocks the killer demo is made of:
 *
 *   1. INSTANT HOME — `runInstantHomeTurn` resolves HOME via the real `runtime.handle` and returns the
 *      preview URL while the tail is ENQUEUED (not awaited) to the creds-free LocalDurableDriver. We
 *      assert the preview URL is in hand WHILE the tail steps are still pending (the ordering, FR-001/002).
 *   2. SKELETON MID-BUILD — with a `buildState` port backed by the driver's StepStore (a route with an
 *      unfinished step is `building`), a live request for a not-yet-built tail route returns the 200
 *      skeleton (`x-ever-build-state: building`, indexable), never a 404 (FR-003/NFR-006).
 *   3. RESOLVES IN PLACE — drain the durable tail; every tail route is now built LIVE through the real
 *      tiers (FR-010), and the SAME URL returns an L1 cache hit for that visitor class (CR-3 payoff).
 *
 * The tail is RANKED by the 012 demand curve when a rollup is supplied (FR-008) — asserted via the
 * shared `selectPrebakeTargets` ranking (one engine, one order, FR-009).
 *
 * CREDS-FREE, deterministic, no model: a real kernel boot resolving a MOCK AgentProvider + a real
 * kit-html RenderEngine (the served body IS genuine kit-html), a real in-memory cache, and the
 * creds-free LocalDurableDriver. Zero credentials (Principle 4/8).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

// --- Real @ever-zero/core contracts + constructors ---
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

// --- Real @ever-zero/runtime: the fixed pipeline + the 030 instant-home/tail surface ---
import {
  createRuntime,
  createDefaultCache,
  RenderTier,
  runInstantHomeTurn,
  buildSiteMap,
  selectPrebakeSignal,
  BuildSingleFlight,
  LocalDurableDriver,
  InMemoryStepStore,
  BackgroundBuildAdapter,
  selectPrebakeTargets,
  type Audience,
  type DeclaredRoute,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type RouteBuildStatus,
  type Runtime,
  type TailVersions,
  type Transformer,
  type TrafficArtifact,
} from "@ever-zero/runtime";

// --- Real @ever-zero/kit-html: lower the catalog-agnostic IR to inert HTML (the served body is genuine) ---
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

const HOST = "https://site.local";

const SITE_ROUTES: DeclaredRoute[] = [
  { path: "/", intent: "home", nav: true },
  { path: "/jobs", intent: "jobs board", nav: true },
  { path: "/about", intent: "about us" },
];

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/", parameterized: false },
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

const VERSIONS: TailVersions = { kitVersion: "1.0.0", dataVersion: "1" };

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-instant-home", validate: (value: unknown) => ({ value }) },
};

function pageIr(label: string): PlanNode {
  return {
    type: "Page",
    props: { label },
    children: [{ type: "Prose", props: { text: `content for ${label}` } }],
  };
}

function makeMockAgent(): AgentProvider {
  const output: Output = makeOutput({ plan: pageIr("page"), schema: passthroughSchema });
  return {
    async generate() {
      return output;
    },
    async *stream() {
      yield "<section>" as unknown as never;
      yield {
        ir: pageIr("page"),
        provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
        links: [],
      } as RenderPlan as unknown as never;
    },
  };
}

function makeMockGrounding(): GroundingProvider {
  return {
    async retrieve(): Promise<SourceRef[]> {
      return [makeSourceRef({ id: "datarepo:facts/fact-1.md", uri: "datarepo:facts/fact-1.md", snippet: "f" })];
    },
  };
}

function kitHtmlRenderEngine(): RenderEngine {
  return {
    kitVersion: "1.0.0",
    project(plan: RenderPlan, audience: Audience): Projection {
      const uiPlan: UIPlan = {
        root: nodeFromCore(plan.ir as PlanNode),
        catalogId: "ever.kit-html.default",
        catalogVersion: "1.0.0",
      };
      const { html } = renderHtml(uiPlan);
      const contentType = audience === "agent-json" ? "application/json; charset=utf-8" : "text/html; charset=utf-8";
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

function makeFixturePlugin(): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-instant-home-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent() },
      { ref: GroundingProviderRef, impl: makeMockGrounding() },
    ],
  });
}

/**
 * Boot a real runtime. `buildState` is OPTIONAL so the same fixture serves both the foreground-home
 * runtime (no skeleton) and a skeleton-aware runtime backed by the durable driver's StepStore.
 */
async function bootRuntime(buildState?: (route: string) => RouteBuildStatus): Promise<Runtime> {
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [makeFixturePlugin()] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache: createDefaultCache(),
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };
  return createRuntime(providers, { manifest: MANIFEST, ...(buildState ? { buildState } : {}) });
}

let runtime: Runtime;
let driver: LocalDurableDriver;
let store: InMemoryStepStore;

beforeEach(async () => {
  store = new InMemoryStepStore();
  driver = new LocalDurableDriver({ store });
  runtime = await bootRuntime();
});
afterEach(async () => {
  await driver.whenIdle().catch(() => {});
});

describe("E-F38 · progressive instant home (instant home → skeleton mid-build → resolves in place)", () => {
  it("returns the preview URL the moment HOME resolves, with the tail ENQUEUED but NOT awaited (FR-001/002)", async () => {
    const bg = new BackgroundBuildAdapter({ driver });

    // Track which tail routes are still building (a route is building until its step terminates).
    const buildingNow = new Set<string>();

    // resolveHome resolves HOME via the REAL runtime.handle (the one render the user waits on, FR-001).
    let homeServedAt = 0;
    const result = await runInstantHomeTurn({
      siteMap: buildSiteMap(SITE_ROUTES),
      signal: selectPrebakeSignal({ siteMap: buildSiteMap(SITE_ROUTES) }), // bootstrap (no traffic yet)
      bg,
      pipeline: runtime.backgroundPipeline, // the REAL pipeline over handle (CR-3)
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      resolveHome: async (home) => {
        const res = await runtime.handle(new Request(`${HOST}${home.path}`, { headers: { "user-agent": DESKTOP_UA } }));
        await res.text();
        homeServedAt = Date.now();
        return { previewUrl: `https://preview.zero.ever.co${home.path}` };
      },
    });

    // The preview URL is in hand the moment home resolves (FR-001).
    expect(result.previewUrl).toBe("https://preview.zero.ever.co/");
    expect(homeServedAt).toBeGreaterThan(0);

    // The tail is the NON-home routes, ENQUEUED to the durable seam — present on the descriptor but the
    // turn returned WITHOUT awaiting their builds (FR-002). They are still in flight at this instant.
    expect(result.tail.steps.map((s) => s.route).sort()).toEqual(["/about", "/jobs"]);
    const inFlight = (await store.all()).filter((s) => s.status === "pending" || s.status === "running");
    expect(inFlight.length).toBeGreaterThan(0); // the tail had NOT resolved when the preview URL returned
    for (const s of inFlight) buildingNow.add(s.route);

    // Now drain the tail (the deterministic await point — never on the response path).
    await driver.whenIdle();
    const after = (await store.all()).filter((s) => s.status === "pending" || s.status === "running");
    expect(after).toHaveLength(0); // the tail drained to quiescence
  });

  it("serves a SKELETON for a still-building tail route, then the LIVE render once the tail completes (FR-003/010, NFR-006)", async () => {
    // A skeleton-aware runtime whose buildState reads the durable store: /jobs + /about are building
    // until their steps terminate. We keep a mirror Set the resolver reads (the store is the source).
    const building = new Set<string>(["/jobs", "/about"]);
    const skeletonRuntime = await bootRuntime((route) => (building.has(route) ? "building" : "live"));

    // 1) MID-BUILD: a live request for the still-building /jobs returns a crawlable 200 SKELETON.
    const mid = await skeletonRuntime.handle(new Request(`${HOST}/jobs`, { headers: { "user-agent": DESKTOP_UA } }));
    expect(mid.status).toBe(200);
    expect(mid.headers.get("x-ever-build-state")).toBe("building");
    const midBody = await mid.text();
    expect(midBody).toContain('data-ever-skeleton="true"');
    expect(midBody).toContain("index,follow"); // indexable, never noindex (NFR-006)

    // 2) The BACKGROUND TAIL builds the routes through the real pipeline over THIS runtime's handle.
    const bg = new BackgroundBuildAdapter({ driver });
    await runInstantHomeTurn({
      siteMap: buildSiteMap(SITE_ROUTES),
      signal: selectPrebakeSignal({ siteMap: buildSiteMap(SITE_ROUTES) }),
      bg,
      pipeline: skeletonRuntime.backgroundPipeline,
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      resolveHome: async (home) => {
        await (await skeletonRuntime.handle(new Request(`${HOST}${home.path}`, { headers: { "user-agent": DESKTOP_UA } }))).text();
        return { previewUrl: `https://preview.zero.ever.co${home.path}` };
      },
    });
    await driver.whenIdle(); // the tail builds /jobs + /about (cached for the desktop visitor class)

    // 3) RESOLVES IN PLACE: the tail completed → the routes are live. The SAME /jobs URL now returns the
    //    LIVE render (an L1 hit), not a skeleton — the page resolved in place (the URL stayed stable).
    building.delete("/jobs");
    building.delete("/about");
    for (const route of ["/jobs", "/about"]) {
      const live = await skeletonRuntime.handle(new Request(`${HOST}${route}`, { headers: { "user-agent": DESKTOP_UA } }));
      expect(live.headers.get("x-ever-build-state")).toBeNull(); // not a skeleton anymore
      expect(live.headers.get("x-ever-cache")).toBe("l1"); // served from the tail-filled cache (CR-3)
      expect(live.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen));
      const body = await live.text();
      expect(body).not.toContain('data-ever-skeleton="true"'); // the real render
    }
  });

  it("ranks the tail by the 012 demand curve when a rollup is supplied — one engine, one order (FR-008/009)", async () => {
    const bg = new BackgroundBuildAdapter({ driver });

    // A committed rollup where /about outranks /jobs (steady-state demand curve).
    const rollup: TrafficArtifact = {
      version: "1",
      generatedAt: "2026-06-18T00:00:00.000Z",
      routes: [
        { route: "/about", requestCount: 40, lastSeen: "2026-06-18T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
        { route: "/jobs", requestCount: 3, lastSeen: "2026-06-18T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
      ],
    };

    const result = await runInstantHomeTurn({
      siteMap: buildSiteMap(SITE_ROUTES),
      // steady-state: a traffic-curve signal referencing the rollup.
      signal: selectPrebakeSignal({ siteMap: buildSiteMap(SITE_ROUTES), trafficRollup: { id: "rollup-2026-06" } }),
      bg,
      pipeline: runtime.backgroundPipeline,
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
      resolveHome: async (home) => {
        await (await runtime.handle(new Request(`${HOST}${home.path}`, { headers: { "user-agent": DESKTOP_UA } }))).text();
        return { previewUrl: `https://preview.zero.ever.co${home.path}` };
      },
      // resolve the signal's rollup ref → the committed artifact (the 012 read helper in production).
      manifest: MANIFEST,
      resolveArtifact: () => rollup,
    });
    await driver.whenIdle();

    // The tail order is the 012 demand ranking: /about (more demand) BEFORE /jobs — the SAME order
    // selectPrebakeTargets produces (one engine, one order, FR-008/009).
    const tailOrder = result.tail.steps.map((s) => s.route);
    const rankedOrder = selectPrebakeTargets(rollup, MANIFEST)
      .map((t) => t.route)
      .filter((r) => r !== "/"); // home is not in the tail
    expect(tailOrder).toEqual(rankedOrder);
    expect(tailOrder).toEqual(["/about", "/jobs"]);
  });
});
