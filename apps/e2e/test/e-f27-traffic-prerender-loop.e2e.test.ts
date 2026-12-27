/**
 * E-F27 · WHOLE-PRODUCT e2e: the traffic-aware pre-rendering (TPR) LOOP — driven over the REAL
 * `@ever-zero/runtime` request pipeline + the REAL `@ever-zero/traffic-prerender` package against a real on-disk
 * `.ever/traffic/` artifact. Feature 012-traffic-prerender (§8.1, §45, §76.6).
 *
 * The `0 traffic rollup` / `0 build` / `0 deploy` CLI verbs are a thin SURFACE over this loop; their
 * oclif/Ink shells pull vendors (`@oclif/core`, `ink`) NOT in this app's dependency tree, so — exactly
 * as the sibling e2e files (e-f11, e-f26) drive the REAL runtime building blocks rather than the oclif
 * shell — this flow drives the SAME real machinery the verbs consume: the runtime's `handle` /
 * `rollupTraffic` / `warm`, and `@ever-zero/traffic-prerender`'s `FsTrafficStore` / `selectPrebakeTargets*` /
 * `diffHeads`. The CLI commands are a one-to-one wrapper over these (unit-tested in `ever-zero-cli`).
 *
 * The whole loop NOTHING else drives end-to-end:
 *   serve (skewed demand) → rollup-commit (dated diffable artifact under .ever/traffic/) → warm/prebake
 *   (the ranked head → Tier-0 L1 hits) → tail (on-demand + cache-on-first-hit) → promote/demote across
 *   cycles (+ the diffHeads reviewer events) → reproducible (same repo → same key, no DB) → revert
 *   (restore the prior latest.json → prior head). Scenarios 1–9.
 *
 * CREDS-FREE, deterministic, no model: a real kernel boot resolving a MOCK AgentProvider + a real
 * kit-html RenderEngine (the served body IS genuine kit-html), a real in-memory cache, and a real
 * `.ever/traffic/` artifact on local disk in a tmp dir. Zero credentials (Principle 4/8).
 *
 * GATED LIVE leg (FR-013, scenario 10): when `CF_ZONE_ANALYTICS_TOKEN` (+ `CF_ZONE_ID`) is present the
 * real `cloudflareTrafficIngest.ingest` runs against the live Cloudflare GraphQL API and its normalised
 * rows merge into the committed artifact identically; absent the creds, the *.workers.dev / no-token
 * fallback is asserted to return `[]` (the creds-free default keeps prebake working).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

// --- Real @ever-zero/runtime: the fixed pipeline conductor ---
import {
  createRuntime,
  createDefaultCache,
  type Audience,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Runtime,
  type Transformer,
} from "@ever-zero/runtime";

// --- Real @ever-zero/kit-html: lower the catalog-agnostic IR to inert HTML ---
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

// --- The SUBJECT: the real @ever-zero/traffic-prerender wiring/policy layer ---
import {
  FsTrafficStore,
  selectPrebakeTargets,
  selectPrebakeTargetsWithPolicy,
  diffHeads,
  assertCommittedOnly,
  WarmReachedDbError,
  normalizeHostAnalytics,
} from "@ever-zero/traffic-prerender";

import { hasCred } from "./live-creds.js";

const HOST = "https://site.local";
const MANIFEST: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/hot", parameterized: false },
    { pattern: "/warm", parameterized: false },
    { pattern: "/tail", parameterized: false },
    { pattern: "/viral", parameterized: false },
  ],
};

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-tpr", validate: (value: unknown) => ({ value }) },
};

/** A catalog-agnostic core IR carrying a stable label (a real kit-html page). */
function pageIr(label: string): PlanNode {
  return {
    type: "Page",
    props: { label },
    children: [{ type: "Prose", props: { text: `content for ${label}` } }],
  };
}

/** A MOCK AgentProvider returning a canned grounded plan (no model, no network). */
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

/** A MOCK GroundingProvider over one fact (no vector DB / data repo). */
function makeMockGrounding(): GroundingProvider {
  return {
    async retrieve(): Promise<SourceRef[]> {
      return [makeSourceRef({ id: "datarepo:facts/fact-1.md", uri: "datarepo:facts/fact-1.md", snippet: "f" })];
    },
  };
}

/** A real kit-html RenderEngine — the served body IS genuine kit-html output. */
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
    name: "@ever-zero/e2e-tpr-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent() },
      { ref: GroundingProviderRef, impl: makeMockGrounding() },
    ],
  });
}

/** Real kernel boot → resolve providers ONCE → assemble the runtime (the real product wiring). */
async function bootRuntime(): Promise<Runtime> {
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
  return createRuntime(providers, { manifest: MANIFEST });
}

let everDir: string;
let runtime: Runtime;
let store: FsTrafficStore;

async function serve(route: string): Promise<Response> {
  const res = await runtime.handle(new Request(`${HOST}${route}`));
  await res.text().catch(() => {});
  return res;
}

beforeEach(async () => {
  everDir = await fs.mkdtemp(join(tmpdir(), "ever-e2e-tpr-"));
  runtime = await bootRuntime();
  store = new FsTrafficStore({ everDir });
});
afterEach(async () => {
  await fs.rm(everDir, { recursive: true, force: true });
});

describe("E-F27 · TPR whole loop (serve → rollup-commit → warm → tail → promote → reproducible → revert)", () => {
  it("records demand, commits a diffable summary, prebakes the head, serves the tail on demand (sc. 1-4)", async () => {
    // 1. SERVE — skew demand to /hot, then /warm; never /tail (FR-001, sc.1).
    for (let i = 0; i < 5; i++) await serve("/hot");
    for (let i = 0; i < 2; i++) await serve("/warm");

    // 2. ROLLUP + COMMIT — the dated diffable artifact under .ever/traffic/ (FR-002/003/004, sc.2).
    const artifact = await runtime.rollupTraffic();
    const { path } = await store.writeSummary(artifact);
    await expect(fs.stat(path)).resolves.toBeDefined();
    const committed = (await store.readLatest())!;
    expect(committed.routes.find((r) => r.route === "/hot")!.requestCount).toBe(5);
    expect(committed.routes.find((r) => r.route === "/tail")).toBeUndefined();

    // 3. WARM — the committed ranking → Tier-0 (FR-005/006, sc.3). /hot is an L1 hit on next handle.
    const head = selectPrebakeTargets(committed, MANIFEST);
    expect(head.map((t) => t.route)).toContain("/hot");
    expect(head.map((t) => t.route)).not.toContain("/tail");
    const warm = await runtime.warm(MANIFEST);
    expect(warm.prebaked).toBeGreaterThan(0);
    const hotAfter = await runtime.handle(new Request(`${HOST}/hot`));
    await hotAfter.text().catch(() => {});
    expect(hotAfter.headers.get("x-ever-cache")).toBe("l1");

    // 4. TAIL — /tail was not prebaked: first hit miss (generated), second L1 (FR-007, sc.4).
    const tail1 = await runtime.handle(new Request(`${HOST}/tail`));
    await tail1.text().catch(() => {});
    expect(tail1.headers.get("x-ever-cache")).toBe("miss");
    const tail2 = await runtime.handle(new Request(`${HOST}/tail`));
    await tail2.text().catch(() => {});
    expect(tail2.headers.get("x-ever-cache")).toBe("l1");
  });

  it("promotes a newly-viral route + demotes the cold one across cycles, with diffHeads events (sc. 5/6)", async () => {
    // Cycle 1: /hot dominates → head top-1 is /hot.
    for (let i = 0; i < 10; i++) await serve("/hot");
    await serve("/viral");
    const c1 = await runtime.rollupTraffic();
    await store.writeSummary(c1, new Date("2026-06-15T00:00:00.000Z"));
    const head1 = selectPrebakeTargets(c1, MANIFEST, 1);
    expect(head1.map((t) => t.route)).toEqual(["/hot"]);

    // Cycle 2: a fresh runtime where /viral goes viral and /hot is quiet (demand shifted).
    runtime = await bootRuntime();
    for (let i = 0; i < 20; i++) await serve("/viral");
    await serve("/hot");
    const c2 = await runtime.rollupTraffic();
    await store.writeSummary(c2, new Date("2026-06-16T00:00:00.000Z"));
    const head2 = selectPrebakeTargets(c2, MANIFEST, 1);
    expect(head2.map((t) => t.route)).toEqual(["/viral"]);

    // The cross-cycle reviewer diff: /viral promoted, /hot demoted (FR-008/NFR-008, sc.5/6).
    const events = diffHeads(head1, head2, { manifestRoutes: MANIFEST.routes.map((r) => r.pattern) });
    expect(events).toContainEqual({ route: "/viral", kind: "promote", toRank: 0, reason: "demand-rose" });
    expect(events).toContainEqual({ route: "/hot", kind: "demote", fromRank: 0, reason: "demand-fell" });

    // The dated history shows the shift release-over-release (sc.9).
    const history = await store.listSummaries();
    expect(history).toHaveLength(2);
    expect(history[0]).toContain("2026-06-15");
    expect(history[1]).toContain("2026-06-16");
  });

  it("is reproducible from the committed repo alone and never reaches a DB (sc. 7/8)", async () => {
    for (let i = 0; i < 4; i++) await serve("/hot");
    for (let i = 0; i < 3; i++) await serve("/warm");
    const committed = await (async () => {
      await store.writeSummary(await runtime.rollupTraffic());
      return (await store.readLatest())!;
    })();

    // Same committed artifact → identical key + head twice, AND across a different manifest (sc.7).
    const a = selectPrebakeTargetsWithPolicy(committed, MANIFEST, undefined, "data@frozen");
    const b = selectPrebakeTargetsWithPolicy(committed, MANIFEST, undefined, "data@frozen");
    expect(b.reproducibleKey).toBe(a.reproducibleKey);
    const manifest2: RouteManifest = { version: "2", routes: [...MANIFEST.routes].reverse() };
    const c = selectPrebakeTargetsWithPolicy(committed, manifest2, undefined, "data@frozen");
    expect(c.reproducibleKey).toBe(a.reproducibleKey);

    // No-DB guard (sc.8): a committed file path passes; a DB URL fails loud.
    expect(() => assertCommittedOnly(`file://${store.latestPath}`)).not.toThrow();
    expect(() => assertCommittedOnly("db://prod")).toThrow(WarmReachedDbError);
  });

  it("reverts an unwanted prebake set by restoring the prior latest.json (sc. 9)", async () => {
    for (let i = 0; i < 6; i++) await serve("/hot");
    await store.writeSummary(await runtime.rollupTraffic(), new Date("2026-06-15T00:00:00.000Z"));
    const priorGood = await fs.readFile(store.latestPath, "utf8");
    const goodHead = (await store.readLatest())!.routes.map((r) => r.route).sort();

    // A BAD rollup overwrites latest.json with a different, unwanted head.
    runtime = await bootRuntime();
    for (let i = 0; i < 8; i++) await serve("/tail");
    await store.writeSummary(await runtime.rollupTraffic(), new Date("2026-06-16T00:00:00.000Z"));
    expect((await store.readLatest())!.routes.map((r) => r.route).sort()).not.toEqual(goodHead);

    // REVERT (simulating `git revert` of the traffic commit): restore the prior latest.json bytes.
    await fs.writeFile(store.latestPath, priorGood, "utf8");
    expect((await store.readLatest())!.routes.map((r) => r.route).sort()).toEqual(goodHead);
  });
});

describe("E-F27 · host-analytics ingest (FR-013, scenario 10)", () => {
  it("creds-free: the *.workers.dev / no-token fallback returns [] (prebake keeps working)", async () => {
    // Import the CF adapter lazily (devDependency) so the creds-free path needs no live API.
    const { cloudflareTrafficIngest, isWorkersDevDomain } = await import("@ever-zero/deploy-cloudflare");

    // *.workers.dev → zone analytics unavailable → no enrichment rows (the committed log is authority).
    expect(isWorkersDevDomain("myapp.workers.dev")).toBe(true);
    const workersDevCtx = { env: "myapp.workers.dev", secrets: { resolve: async () => "tok" } } as never;
    expect(await cloudflareTrafficIngest.ingest(workersDevCtx)).toEqual([]);

    // Custom domain but NO token granted → also falls back to [] (graceful, never fails the deploy).
    const noTokenCtx = {
      env: "example.com",
      secrets: { resolve: async () => { throw new Error("no token"); } },
    } as never;
    expect(await cloudflareTrafficIngest.ingest(noTokenCtx)).toEqual([]);

    // And [] enrichment rows merged into a committed artifact leave the ranking unchanged (FR-013).
    const committed = { version: "1", generatedAt: "2026-06-16T00:00:00.000Z", routes: [
      { route: "/hot", requestCount: 9, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
    ] };
    expect(normalizeHostAnalytics([], committed)).toEqual(committed);
  });

  it.skipIf(!hasCred("CF_ZONE_ANALYTICS_TOKEN") || !hasCred("CF_ZONE_ID"))(
    "LIVE: real CF zone-analytics rows normalise + merge into the committed artifact",
    async () => {
      const { cloudflareTrafficIngest } = await import("@ever-zero/deploy-cloudflare");
      // A real custom-domain deploy context: the adapter authenticates by name + queries the live API.
      const ctx = {
        env: "example.com",
        secrets: { resolve: async (name: string) => process.env[name] ?? "" },
      } as never;
      const rows = await cloudflareTrafficIngest.ingest(ctx);
      expect(Array.isArray(rows)).toBe(true);

      // Whatever the live API returns, merging it into a committed artifact is a valid artifact whose
      // ranking the prebaker can read identically regardless of source (FR-013/NFR-005).
      const committed = { version: "1", generatedAt: "2026-06-16T00:00:00.000Z", routes: [
        { route: "/", requestCount: 1, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
      ] };
      const merged = normalizeHostAnalytics(rows as never, committed);
      expect(merged.routes.length).toBeGreaterThanOrEqual(1);
      // Routes stay stable/diffable (ascending) after the merge.
      expect(merged.routes.map((r) => r.route)).toEqual([...merged.routes.map((r) => r.route)].sort());
    },
  );
});
