/**
 * E-F42cd · CACHE-FIRST + DETERMINISM + TIER LADDER — a TOP-DOWN, promise-level conformance journey
 * (J-cachedet). This is NOT unit coverage: it boots the REAL runtime over a tiny data repo and drives
 * the ACTUAL `bootFromPlugins → createRuntime → runtime.handle(Request)` request path end-to-end,
 * asserting two named Constitution principles EXPLICITLY:
 *
 *   • Principle 3 — Probabilistic Planning, DETERMINISTIC Output. "For a fixed `(intent, data-version,
 *     seed)` the projected output MUST be reproducible and pinnable as a golden snapshot." The seed is
 *     itself DERIVED deterministically from `(route, intent, audience)` (resolve.ts `deriveSeed`), so a
 *     real user/agent that fetches the same URL twice gets BYTE-IDENTICAL bytes — even after the cache
 *     is purged and the route is RE-GROUNDED + RE-SYNTHESIZED from scratch (determinism is a property
 *     of projection, not of cache reuse).
 *
 *   • Principle 4 — CACHE-FIRST: Inference Is the Exception. "The fixed request pipeline MUST consult
 *     the cache and the cheap, deterministic tiers BEFORE any large model is touched. Most requests
 *     MUST be served without inference at all… render tiers (static, cached, template-fill, synthesis)
 *     … are first-class from day one." Asserted three ways through the SAME real `handle()`:
 *       (a) CACHE-FIRST — the AgentProvider seam is instrumented; on a cache HIT it is called ZERO
 *           times (the cheap L1 tier answers; the model never runs).
 *       (b) TIER LADDER, cheapest-first — a genuinely NOVEL route escalates UP to Tier-3 Synthesis (a
 *           model call), while a route PREBAKED at `warm()` is served from the cache (a Tier-0/1 cache
 *           OUTCOME) on its first live request WITHOUT any synthesis. The order of operations is the
 *           promise: cache (Tier-0 prebake / Tier-1 cached) is consulted before generate (Tier-2
 *           template / Tier-3 synthesis).
 *       (c) NO PREMATURE ESCALATION — a warmed route, and any subsequent cache hit, never touches the
 *           model; only the novel miss pays for inference.
 *
 * Every leg drives the REAL pipeline: the kernel boots the fixture plugin (the AgentProvider +
 * GroundingProvider tokens), the resolved providers feed `createRuntime`, and the served body IS real
 * `@ever-zero/kit-html` output (not a stub). Only the model + retrieval are mocked — and the model mock is
 * the LEVER: its call counter is the cache-first / no-premature-escalation probe. Creds-free, offline,
 * deterministic (EVER_AGENT_OFFLINE=1, CI=1). No network, no DB, no real model.
 *
 * Grounding read first: .specify/memory/constitution.md (P3 §39-46, P4 §53-63); the request pipeline
 * (packages/runtime/src/handle.ts — "the cache is consulted BEFORE any large model… no AgentProvider
 * call occurs on a hit"); the tier ladder (tiers/{tier0-prebake,tier1-cached,select}.ts,
 * pipeline/{cache-probe,generate}.ts); `warm()` (runtime.ts) which prebakes through the same handle();
 * and the established CLI-drive / in-process boot patterns in e-f43 / e-f27 / e-f14.
 */

import { describe, expect, it, vi } from "vitest";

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
  type Audience,
  type CacheProvider,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
  type GenerationTrace,
} from "@ever-zero/runtime";
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

// ---------------------------------------------------------------------------
// The tiny "data repo of facts" the journey pivots on. The mock grounding retrieves it; the mock agent
// renders a plan citing it; the faithfulness gate keeps it (its provenance URI matches). DETERMINISTIC
// by construction — the same plan every generation, so any non-determinism in the SERVED bytes can only
// come from the runtime/projection layer (which is exactly what P3 forbids).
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
  return { ir: groundedIr(), provenance: [{ uri: FACT_URI, kind: "collection" }], links: [] };
}

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-f42cd", validate: (value: unknown) => ({ value }) },
};

// ---------------------------------------------------------------------------
// MOCK externals — ONLY the model + retrieval. The model's `onGenerate` counter is the load-bearing
// probe for Principle 4: it MUST be 0 on a cache hit and MUST NOT fire for a route served from the
// prebake. The agent always emits the SAME grounded plan (deterministic generation), so byte-identity
// of the served output is a property of the runtime, not of a coincidentally-stable model.
// ---------------------------------------------------------------------------

function makeMockAgent(onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: groundedIr(), schema: passthroughSchema });
  return {
    async generate() {
      onGenerate();
      return output;
    },
    async *stream() {
      onGenerate();
      yield "<section>" as unknown as never; // a low-TTFB delta (the Tier-3 stream)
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

function fixturePlugin(onGenerate: () => void, onRetrieve: (q: string) => void): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-f42cd-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: makeMockGrounding(onRetrieve) },
    ],
  });
}

// ---------------------------------------------------------------------------
// A kit-html-backed RenderEngine — the served body IS real `@ever-zero/kit-html` output (deterministic
// projection of one IR), so the byte-identity assertion is over REAL projected HTML, not a stub string.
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
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

const MANIFEST: RouteManifest = {
  version: "data-v1", // the data-version the cache key folds in (Listing 3, §10)
  routes: [
    { pattern: "/careers/:id", parameterized: true },
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
    { pattern: "/team", parameterized: false },
  ],
};

interface BootResult {
  runtime: ReturnType<typeof createRuntime>;
  onGenerate: ReturnType<typeof vi.fn>;
  onRetrieve: ReturnType<typeof vi.fn>;
  providers: ResolvedProviders;
}

/**
 * Boot the REAL kernel → resolve providers → createRuntime — the SAME wiring pipeline.e2e/e-f43 use.
 * The active runtime is threaded in when the kernel resolved one (the native default), so the request
 * path obtains its agent facet FROM the active runtime exactly as in production.
 */
async function bootRuntime(cache?: CacheProvider): Promise<BootResult> {
  const onGenerate = vi.fn();
  const onRetrieve = vi.fn();
  const plugin = fixturePlugin(onGenerate, onRetrieve);
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  const activeRuntime = resolved.runtime
    ? { provider: resolved.runtime.runtime, handle: resolved.runtime.handle }
    : undefined;
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache: cache ?? createDefaultCache(),
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
    ...(activeRuntime ? { runtime: activeRuntime } : {}),
  };
  const runtime = createRuntime(providers, { manifest: MANIFEST });
  return { runtime, onGenerate, onRetrieve, providers };
}

const req = (url: string): Request => new Request(url, { headers: { accept: "text/html" } });

// ===========================================================================
// ACT 1 · PRINCIPLE 3 — DETERMINISTIC OUTPUT (§39-46, NFR-002).
// The same route requested twice with the same (intent, data-version, seed) yields BYTE-IDENTICAL
// output — AND that holds even when the second render is a FRESH miss (cache purged), proving the
// determinism is a property of the PROJECTION layer, not of cache reuse.
// ===========================================================================

describe("E-F42cd · ACT 1 · P3 deterministic output: same (intent, data-version, seed) → byte-identical", () => {
  it("the SAME url served twice is byte-identical — on the cache HIT (the cheap-path repro)", async () => {
    const { runtime } = await bootRuntime();
    const url = "https://acme.local/careers/staff-eng";

    const first = await runtime.handle(req(url));
    const firstBytes = new Uint8Array(await first.arrayBuffer());
    const second = await runtime.handle(req(url));
    const secondBytes = new Uint8Array(await second.arrayBuffer());

    // BYTE-IDENTICAL — not merely "contains the title": every byte matches (a golden snapshot would pin).
    expect(secondBytes.length).toBe(firstBytes.length);
    expect(Buffer.from(secondBytes).equals(Buffer.from(firstBytes))).toBe(true);
    // and the body is the REAL grounded kit-html render.
    expect(new TextDecoder().decode(firstBytes)).toContain(GROUNDED_TITLE);
    // The second was the cheap path (a cache hit), so it shares the bytes for free.
    expect(second.headers.get("x-ever-cache")).toBe("l1");
  });

  it("the SAME (intent, data-version, seed) reproduces byte-identically across a FRESH re-synthesis (P3 ≠ cache reuse)", async () => {
    // Determinism at projection (P3) means: even with NOTHING cached, the same triple re-grounds +
    // re-synthesizes to the SAME bytes. We prove it by PURGING the cache between two cold misses — both
    // pay a full generation, yet the bytes are identical. (If projection were probabilistic this fails.)
    const { runtime, providers, onGenerate } = await bootRuntime();
    const url = "https://acme.local/careers/staff-eng";

    const a = await runtime.handle(req(url));
    expect(a.headers.get("x-ever-cache")).toBe("miss"); // cold
    const aBytes = new Uint8Array(await a.arrayBuffer());
    expect(onGenerate).toHaveBeenCalledTimes(1);

    // Purge EVERYTHING — the next request is a genuine cold miss again (re-ground + re-synthesize).
    await providers.cache!.clearAll();

    const b = await runtime.handle(req(url));
    expect(b.headers.get("x-ever-cache")).toBe("miss"); // a second genuine cold miss
    const bBytes = new Uint8Array(await b.arrayBuffer());
    expect(onGenerate).toHaveBeenCalledTimes(2); // it really re-synthesized (paid a second generation)

    // The two independent fresh renders are BYTE-IDENTICAL — determinism recovered at projection (P3).
    expect(Buffer.from(bBytes).equals(Buffer.from(aBytes))).toBe(true);
  });

  it("the seed is DERIVED deterministically from (route, intent, audience) and is stamped on EVERY persisted trace (NFR-002)", async () => {
    // P3's "fixed seed" is not a per-request random: resolve.ts derives it from (route, intent,
    // audience), so the SAME url always pins the SAME seed. We witness it on the §15.2 GenerationTrace
    // the persist stage writes for EVERY response (hit OR miss) — the `trace:written` hook carries the
    // exact `seed` field the replay contract (NFR-002, P3) pins a golden snapshot by.
    const { runtime } = await bootRuntime();
    const traces: GenerationTrace[] = [];
    runtime.hooks.hook("trace:written", (trace: GenerationTrace) => {
      traces.push(trace);
    });
    const staffUrl = "https://acme.local/careers/staff-eng";

    await (await runtime.handle(req(staffUrl))).text(); // cold miss — trace written
    await (await runtime.handle(req(staffUrl))).text(); // cache hit — a trace is STILL written

    // Two serves of the same triple (one miss, one hit) → the SAME pinned seed both times. The seed is
    // a property of the request, not of whether the model ran — golden-replay stable across the cache.
    const staffSeeds = traces.map((t) => t.seed);
    expect(staffSeeds.length).toBe(2);
    expect(staffSeeds[1]).toBe(staffSeeds[0]);
    expect(Number.isInteger(staffSeeds[0])).toBe(true);
    expect(staffSeeds[0]!).toBeGreaterThanOrEqual(0); // a non-negative 32-bit seed (deriveSeed contract)

    // A DIFFERENT route (a different (route, intent, audience) triple) derives a DIFFERENT seed — the
    // seed genuinely keys per-request identity, so it cannot collapse two distinct routes onto one render.
    traces.length = 0;
    await (await runtime.handle(req("https://acme.local/about"))).text();
    expect(traces.length).toBe(1);
    expect(traces[0]!.seed).not.toBe(staffSeeds[0]);
  });
});

// ===========================================================================
// ACT 2 · PRINCIPLE 4 — CACHE-FIRST: INFERENCE IS THE EXCEPTION (§53-63).
// Instrument the AgentProvider seam; on the cache-hit request assert NO model call occurs. The cheap
// L1 tier answers; the model — the expensive tier — is the EXCEPTION, never touched on a hit.
// ===========================================================================

describe("E-F42cd · ACT 2 · P4 cache-first: NO model call on a cache hit (inference is the exception)", () => {
  it("a cold miss pays ONE generation; the cache-hit follow-on calls the AgentProvider ZERO additional times", async () => {
    const { runtime, onGenerate, onRetrieve } = await bootRuntime();
    const url = "https://acme.local/careers/staff-eng";

    // Request 1 — the EXCEPTION: a cold miss reaches the model exactly once (the single inference).
    const first = await runtime.handle(req(url));
    expect(first.headers.get("x-ever-cache")).toBe("miss");
    expect(first.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis)); // escalated to Tier-3
    await first.text(); // drain so the stream-and-fill cache write completes
    expect(onGenerate).toHaveBeenCalledTimes(1);

    // Request 2 — the RULE: a cache hit answers from the cheap L1 tier. The model is NOT called. THIS is
    // the load-bearing Principle 4 assertion — the cache is consulted BEFORE any large model, and on a
    // hit the conductor short-circuits generate entirely (handle.ts: "no AgentProvider call on a hit").
    const second = await runtime.handle(req(url));
    expect(second.headers.get("x-ever-cache")).toBe("l1"); // served from the cache, not the model
    expect(second.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen)); // the 3→1 promotion
    await second.text();
    expect(onGenerate).toHaveBeenCalledTimes(1); // STILL one — the hit never touched the model (P4)

    // AS-BUILT NOTE on the order of operations (handle.ts): the cheap, DETERMINISTIC `ground` stage
    // runs BEFORE the cache stage — it computes the request-scoped data-version that is itself a cache
    // KEY field (Listing 3, §10). So grounding/retrieval is part of the "cheap deterministic tiers"
    // consulted before inference, and it MAY run on a hit; what Principle 4 forbids on a hit is the
    // expensive MODEL call, which the `onGenerate` assertion above proves never happens. We pin the real
    // ordering rather than over-claim that retrieval is skipped:
    expect(onRetrieve.mock.calls.length).toBeGreaterThanOrEqual(1); // ground ran (it keys the cache)
    expect(onGenerate).toHaveBeenCalledTimes(1); // the model — the exception — ran exactly once, ever
  });

  it("a burst of repeat requests after the first miss serves them ALL from cache — exactly ONE model call total", async () => {
    // "Most requests MUST be served without inference at all" (P4). Ten repeat fetches of one hot route:
    // one cold miss pays inference, the other nine are cache hits — 1 model call for 10 requests.
    const { runtime, onGenerate } = await bootRuntime();
    const url = "https://acme.local/careers/staff-eng";

    await (await runtime.handle(req(url))).text(); // cold miss → 1 generation
    let hits = 0;
    for (let i = 0; i < 9; i++) {
      const r = await runtime.handle(req(url));
      if (r.headers.get("x-ever-cache") === "l1") hits++;
      await r.text();
    }
    expect(hits).toBe(9); // every repeat was a cache hit
    expect(onGenerate).toHaveBeenCalledTimes(1); // inference is the EXCEPTION: 1 call for 10 requests
  });
});

// ===========================================================================
// ACT 3 · PRINCIPLE 4 — THE TIER LADDER, CONSULTED CHEAPEST-FIRST (§53-63, §8 Table 3).
// A route PREBAKED at warm() (a Tier-0/1 cache OUTCOME) is served WITHOUT synthesis on its first live
// request, while a genuinely-NOVEL route escalates UP to Tier-3 synthesis. The order is the promise:
// cache (Tier-0 prebake / Tier-1 cached) BEFORE generate (Tier-2 template / Tier-3 synthesis).
// ===========================================================================

describe("E-F42cd · ACT 3 · P4 tier ladder: prebaked served cheap (no synthesis); novel escalates to Tier-3", () => {
  /**
   * A COMMITTED `.ever/traffic/` artifact (NOT a live DB) ranking /jobs hottest, serialized to the
   * exact strict on-disk JSON shape (`StrictTrafficArtifactSchema`: `version`/`generatedAt`/`routes`
   * with each row carrying `route`/`requestCount`/`lastSeen`/`tierHits`/`generationCostMs`). Passed to
   * `warm({ source: { contents } })` so the prebaker ranks the head from a real committed artifact — the
   * §8.1 "warm from the committed artifact, never a DB" path.
   */
  function committedTrafficJson(): string {
    return JSON.stringify({
      version: "1",
      generatedAt: "2026-01-01T00:00:00.000Z",
      routes: [
        {
          route: "/jobs",
          requestCount: 100,
          lastSeen: "2026-01-01T12:00:00.000Z",
          tierHits: { 3: 100 },
          generationCostMs: 1200,
          prebakeCandidate: true,
        },
        {
          route: "/team",
          requestCount: 40,
          lastSeen: "2026-01-01T11:00:00.000Z",
          tierHits: { 3: 40 },
          generationCostMs: 900,
          prebakeCandidate: false,
        },
      ],
    });
  }

  it("warm() prebakes the demand head through the SAME handle(); the prebaked route is then served from CACHE with NO live synthesis", async () => {
    const { runtime, onGenerate } = await bootRuntime();

    // 1) WARM — the prebaker reads the COMMITTED artifact + COMMITTED data and bakes the head by running
    //    each target through the SAME handle() (its synthetic build requests render for real). This is
    //    the Tier-0 "bake the head at warm" path (§8.1) — it MUST NOT reach a DB (it reads the artifact).
    const warm = await runtime.warm(MANIFEST, { source: { contents: committedTrafficJson() } });
    expect(warm.prebaked).toBeGreaterThan(0); // at least /jobs was baked
    expect(warm.source).toBe("committed-file");
    const generationsAtWarm = onGenerate.mock.calls.length; // the bake paid the synthesis ONCE, at warm
    expect(generationsAtWarm).toBeGreaterThan(0);

    // 2) FIRST LIVE request to the prebaked /jobs — served from the CACHE (a Tier-0/1 cache OUTCOME),
    //    NOT from a live synthesis. The model is NOT called for this request: the cheapest tier answered.
    const jobs = await runtime.handle(req("https://acme.local/jobs"));
    expect(jobs.headers.get("x-ever-cache")).toBe("l1"); // a cache hit on the FIRST live request
    await jobs.text();
    // No ADDITIONAL generation beyond the warm-time bake — the live request paid ZERO inference (P4).
    expect(onGenerate).toHaveBeenCalledTimes(generationsAtWarm);

    // AS-BUILT NOTE (pinned honestly, not faked): a prebaked entry is served via the canonical
    // probe→serve mapping (tier1-cached.ts `serveCached`), which reports `x-ever-tier: CachedGen`
    // (Tier-1) — NOT `Prebaked` (Tier-0). The Constitution P4 promise ("served without inference, from
    // the cheap tier") IS met (no live model call; a cache outcome answered); the header simply does not
    // distinguish a warm-baked entry from any other cached generation. We pin the real behaviour:
    expect(jobs.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen));
    expect(jobs.headers.get("x-ever-tier")).not.toBe(String(RenderTier.Synthesis)); // never a live Tier-3
  });

  it("a genuinely-NOVEL route (never prebaked, never seen) ESCALATES up the ladder to Tier-3 synthesis", async () => {
    // The ladder's other end: an unseen route has no Tier-0 prebake and no Tier-1 cache entry and no
    // Tier-2 distilled template → `selectTier` returns Synthesis (the "novel" reason), so generate makes
    // the ONE model call. Escalation is EARNED (the cheap tiers genuinely missed), never premature.
    const { runtime, onGenerate } = await bootRuntime();

    const novel = await runtime.handle(req("https://acme.local/careers/principal-eng"));
    expect(novel.headers.get("x-ever-cache")).toBe("miss"); // the cheap tiers all missed
    expect(novel.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis)); // escalated to Tier-3
    await novel.text();
    expect(onGenerate).toHaveBeenCalledTimes(1); // the novel miss paid exactly one synthesis
  });

  it("CHEAPEST-FIRST ORDER + NO PREMATURE ESCALATION: warm the head, then the prebaked route never escalates while the novel one does", async () => {
    // The whole-ladder witness in ONE boot over ONE shared cache: warm /jobs + /team (cheap tiers
    // pre-filled), then drive BOTH a prebaked route and a novel route and assert the model is reached
    // ONLY for the novel one — proving tiers are consulted cheapest-first and escalation is earned.
    const { runtime, onGenerate } = await bootRuntime();

    await runtime.warm(MANIFEST, { source: { contents: committedTrafficJson() } });
    const afterWarm = onGenerate.mock.calls.length;

    // Prebaked /jobs and /team — both cache outcomes, zero further inference (the cheap tier answered).
    const jobs = await runtime.handle(req("https://acme.local/jobs"));
    const team = await runtime.handle(req("https://acme.local/team"));
    expect(jobs.headers.get("x-ever-cache")).toBe("l1");
    expect(team.headers.get("x-ever-cache")).toBe("l1");
    await Promise.all([jobs.text(), team.text()]);
    expect(onGenerate).toHaveBeenCalledTimes(afterWarm); // NO premature escalation for warmed routes

    // A novel /about (NOT in the demand head, so NOT prebaked) is the ONLY one that escalates to Tier-3.
    const about = await runtime.handle(req("https://acme.local/about"));
    expect(about.headers.get("x-ever-cache")).toBe("miss");
    expect(about.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    await about.text();
    expect(onGenerate).toHaveBeenCalledTimes(afterWarm + 1); // exactly ONE escalation, for the novel route

    // And /about, once served, is itself promoted into the cheap tier — a second fetch is an L1 hit,
    // closing the ladder loop (3→1): the freshly-synthesized route now answers from cache, no model.
    const aboutAgain = await runtime.handle(req("https://acme.local/about"));
    expect(aboutAgain.headers.get("x-ever-cache")).toBe("l1");
    expect(aboutAgain.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen));
    await aboutAgain.text();
    expect(onGenerate).toHaveBeenCalledTimes(afterWarm + 1); // still one — the promotion serves it free
  });
});
