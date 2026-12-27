/**
 * The REAL background-tail RenderPipeline over Runtime.handle (030-progressive-instant-home,
 * §41/§60, FR-009/010/011/012/014, NFR-001/002, CR-3).
 *
 * Before this, the ONLY RenderPipeline implementations in the repo were FAKES in test files — nothing
 * built a tail through the real request tiers, so the "same machinery as a foreground request" claim
 * (FR-010) was type-level only. This suite proves the bridge end-to-end against a REAL `createRuntime`:
 *
 *   - `outcomeFromSignals` (pure) maps a served response → a BuildOutcome (live | fell-back) with the
 *     right precedence (error/non-200 → fallback; Tier-3 heal-budget exhaustion → tier2-template;
 *     else live at the served tier);
 *   - `runtime.backgroundPipeline` drives each route through the EXACT request pipeline; an enqueued
 *     tail over the creds-free LocalDurableDriver builds every route, and a subsequent live `handle()`
 *     of each tail route is an L1 cache hit with NO further agent call (built exactly once — FR-010/014);
 *   - a route whose generation cannot be made safe falls back to `{ state: 'fell-back' }`, not broken
 *     code, without poisoning the rest of the tail (FR-011).
 *
 * Creds-free: the in-process runtime fakes + the LocalDurableDriver (no model, no host, no secret).
 */

import { describe, it, expect, vi } from "vitest";
import {
  createRuntime,
  RenderTier,
  enqueueTail,
  buildSiteMap,
  bootstrapSignal,
  BuildSingleFlight,
  LocalDurableDriver,
  BackgroundBuildAdapter,
  outcomeFromSignals,
  createRuntimePipeline,
  buildKeyFor,
  makeBuildStep,
} from "../src/index.js";
import type {
  RouteManifest,
  DeclaredRoute,
  BuildOutcome,
  RenderResponseSignals,
  StepObserver,
} from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/", parameterized: false },
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

const ROUTES: DeclaredRoute[] = [
  { path: "/", intent: "home", nav: true },
  { path: "/jobs", intent: "jobs board", nav: true },
  { path: "/about", intent: "about us" },
];

const VERSIONS = { kitVersion: "kit-1", dataVersion: "1" };

// A real desktop UA — shares the prebake UA's coarse visitor-class bucket (the tail builds behind the
// prebake UA), so a desktop visitor's live request hits the tail-filled cache (the §10 key parity).
const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

describe("outcomeFromSignals — pure response → BuildOutcome mapping (030 FR-010/011)", () => {
  const sig = (over: Partial<RenderResponseSignals>): RenderResponseSignals => ({
    status: 200,
    cache: "miss",
    tier: 3,
    heal: null,
    error: null,
    ...over,
  });

  it("a 200 maps to { state: 'live', tier } at the served tier", () => {
    expect(outcomeFromSignals(sig({ tier: 0, cache: "l1" }))).toEqual({ state: "live", tier: 0 });
    expect(outcomeFromSignals(sig({ tier: 2, cache: "miss" }))).toEqual({ state: "live", tier: 2 });
    expect(outcomeFromSignals(sig({ tier: 3 }))).toEqual({ state: "live", tier: 3 });
  });

  it("a Tier-3 heal-budget exhaustion maps to a tier2-template fallback (FR-011)", () => {
    expect(outcomeFromSignals(sig({ heal: "fallback" }))).toEqual({
      state: "fell-back",
      via: "tier2-template",
      reason: "budget",
    });
  });

  it("a healed/first-pass response is still live (only 'fallback' is a fell-back)", () => {
    expect(outcomeFromSignals(sig({ heal: "healed", tier: 3 }))).toEqual({ state: "live", tier: 3 });
    expect(outcomeFromSignals(sig({ heal: "first-pass", tier: 3 }))).toEqual({ state: "live", tier: 3 });
  });

  it("a non-200 / typed error maps to a skeleton fallback, never live (FR-011)", () => {
    expect(outcomeFromSignals(sig({ status: 500, error: "invariant-violation" }))).toEqual({
      state: "fell-back",
      via: "skeleton",
      reason: "ungrounded",
    });
    expect(outcomeFromSignals(sig({ status: 502, error: "validation-failed" }))).toEqual({
      state: "fell-back",
      via: "skeleton",
      reason: "ungrounded",
    });
  });

  it("an absent/garbage tier on a 200 defaults to Tier-3 (still live, never broken)", () => {
    expect(outcomeFromSignals(sig({ tier: null }))).toEqual({ state: "live", tier: RenderTier.Synthesis });
  });
});

describe("runtime.backgroundPipeline — a single render builds through the real tiers (FR-009/010)", () => {
  it("is exposed on the runtime and renders a route to a live BuildOutcome via handle()", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("tail"), onCall }) }), {
      manifest,
    });
    expect(runtime.backgroundPipeline).toBeDefined();

    const outcome = await runtime.backgroundPipeline.render({
      route: "/jobs",
      intent: "jobs board",
      key: buildKeyFor("/jobs", VERSIONS.kitVersion, VERSIONS.dataVersion),
    });
    expect(outcome.state).toBe("live"); // built through the real pipeline (a cold miss → Tier-3)
    if (outcome.state === "live") expect(outcome.tier).toBe(RenderTier.Synthesis);
    expect(onCall).toHaveBeenCalledTimes(1); // exactly one model call for the build
  });

  it("an unsafe generation falls back to { state: 'fell-back' } — not broken code (FR-011)", async () => {
    // An agent that streams a delta but never a structured plan → the conductor returns a typed 500.
    const runtime = createRuntime(
      makeProviders({
        agent: {
          async generate() {
            return undefined as never;
          },
          async *stream() {
            yield "only-a-delta" as never; // no { ir } terminal → fail-closed (FR-009)
          },
        },
      }),
      { manifest },
    );
    const outcome = await runtime.backgroundPipeline.render({
      route: "/jobs",
      intent: "jobs board",
      key: buildKeyFor("/jobs", VERSIONS.kitVersion, VERSIONS.dataVersion),
    });
    expect(outcome.state).toBe("fell-back");
    if (outcome.state === "fell-back") {
      expect(outcome.via).toBe("skeleton");
      expect(outcome.reason).toBe("ungrounded");
    }
  });
});

describe("the tail builds every route through the real pipeline → L1 on the next live request (FR-010/014)", () => {
  it("enqueues the non-home routes, drains the durable driver, and each is built exactly once", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("tail"), onCall }) }), {
      manifest,
    });

    // The creds-free local durable driver (real resume semantics); observe each step's outcome.
    const outcomes = new Map<string, BuildOutcome>();
    const observer: StepObserver = {
      onComplete: (step, outcome) => outcomes.set(step.route, outcome),
    };
    const driver = new LocalDurableDriver({ observer });
    const bg = new BackgroundBuildAdapter({ driver });

    // Enqueue the tail (/jobs, /about) through the REAL backgroundPipeline — the same-machinery bridge.
    const tail = await enqueueTail({
      siteMap: buildSiteMap(ROUTES),
      signal: bootstrapSignal(buildSiteMap(ROUTES)),
      bg,
      pipeline: runtime.backgroundPipeline,
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
    });
    expect(tail.steps.map((s) => s.route).sort()).toEqual(["/about", "/jobs"]);

    // Drain the durable tail to quiescence (the deterministic await point — a graceful-shutdown drain).
    await driver.whenIdle();

    // Every tail route built LIVE through the real tiers (a cold Tier-3 miss, served + cached).
    expect(outcomes.get("/jobs")).toEqual({ state: "live", tier: RenderTier.Synthesis });
    expect(outcomes.get("/about")).toEqual({ state: "live", tier: RenderTier.Synthesis });
    // One model call per tail route (built exactly once — FR-010/014).
    expect(onCall).toHaveBeenCalledTimes(2);

    const callsAfterTail = onCall.mock.calls.length;

    // A subsequent LIVE request for each tail route is an L1 hit served WITHOUT the agent — the tail
    // pre-filled the cache for the (desktop) visitor class it built behind (FR-010, the payoff).
    for (const route of ["/jobs", "/about"]) {
      const live = await runtime.handle(
        new Request(`https://site.local${route}`, { headers: { "user-agent": DESKTOP_UA } }),
      );
      expect(live.headers.get("x-ever-cache")).toBe("l1");
      expect(live.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen)); // 3→1 promotion
      await live.text();
    }
    // The live hits made NO further model call — the builds were reused, not redone (FR-014).
    expect(onCall.mock.calls.length).toBe(callsAfterTail);
  });

  it("a route whose build falls back does NOT poison the rest of the tail (FR-011)", async () => {
    // The agent fails to produce a plan for EVERY route → each build falls back; the tail still drains.
    const runtime = createRuntime(
      makeProviders({
        agent: {
          async generate() {
            return undefined as never;
          },
          async *stream() {
            yield "delta" as never;
          },
        },
      }),
      { manifest },
    );
    const outcomes: BuildOutcome[] = [];
    const driver = new LocalDurableDriver({
      observer: { onComplete: (_s, o) => outcomes.push(o) },
    });
    const bg = new BackgroundBuildAdapter({ driver });

    await enqueueTail({
      siteMap: buildSiteMap(ROUTES),
      signal: bootstrapSignal(buildSiteMap(ROUTES)),
      bg,
      pipeline: runtime.backgroundPipeline,
      singleFlight: new BuildSingleFlight(),
      versions: VERSIONS,
    });
    await driver.whenIdle();

    // Both tail routes completed with a fell-back outcome (the build returned it; nothing threw, so the
    // driver recorded a clean completion per step — the tail drained without poisoning the rest, FR-011).
    expect(outcomes).toHaveLength(2);
    expect(outcomes.every((o) => o.state === "fell-back")).toBe(true);
  });
});

describe("shared single-flight across the serve path AND the tail — no double build (030 FR-015, CR-9)", () => {
  // A real desktop visitor shares the prebake/tail UA's coarse §10 visitor-class bucket, so a tail
  // build and a concurrent live request for the same route resolve to the SAME generate-stage cache
  // key. Because CR-3 routes the tail through `handle`, both share the runtime's own generate
  // SingleFlight — so a race de-dups to exactly ONE model generation (FR-015), never a double build.

  /** A fake agent that BLOCKS in stream() until released — so the two requests overlap deterministically. */
  function gatedAgent(onCall: () => void): {
    agent: ReturnType<typeof makeFakeAgent>;
    release: () => void;
    started: Promise<void>;
  } {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let markStarted!: () => void;
    const started = new Promise<void>((r) => (markStarted = r));
    const base = makeFakeAgent({ plan: planFor("race"), onCall });
    const origStream = base.stream.bind(base);
    const agent = {
      ...base,
      async *stream(...a: Parameters<typeof origStream>) {
        markStarted();
        await gate; // hold the generation open so a concurrent request joins the single-flight
        yield* origStream(...a);
      },
    } as ReturnType<typeof makeFakeAgent>;
    return { agent, release, started };
  }

  it("a live request and the tail build for the SAME route invoke generate exactly once (FR-015)", async () => {
    const onCall = vi.fn();
    const { agent, release, started } = gatedAgent(onCall);
    const runtime = createRuntime(makeProviders({ agent }), { manifest });

    // Fire the live request (desktop visitor) AND the tail build for /jobs concurrently. The tail
    // renders through runtime.backgroundPipeline → handle, sharing the generate SingleFlight with the
    // live request on the same §10 key.
    const livePromise = runtime.handle(
      new Request("https://site.local/jobs", { headers: { "user-agent": DESKTOP_UA } }),
    );
    const tailPromise = runtime.backgroundPipeline.render({
      route: "/jobs",
      intent: "jobs board",
      key: buildKeyFor("/jobs", "kit-1", manifest.version),
    });

    // Once the first generation is in flight, release the gate so both settle from the ONE generation.
    await started;
    release();

    const [live, tail] = await Promise.all([livePromise, tailPromise]);
    await live.text();

    // FR-015: exactly ONE model generation served BOTH the live request and the tail build.
    expect(onCall).toHaveBeenCalledTimes(1);
    // Both observers saw the same successful outcome (a live Tier-3 render, then cached).
    expect(live.status).toBe(200);
    expect(tail.state).toBe("live");
    if (tail.state === "live") expect(tail.tier).toBe(RenderTier.Synthesis);

    // And the build is now cached: a subsequent desktop request is an L1 hit with NO further call.
    const callsBefore = onCall.mock.calls.length;
    const again = await runtime.handle(
      new Request("https://site.local/jobs", { headers: { "user-agent": DESKTOP_UA } }),
    );
    expect(again.headers.get("x-ever-cache")).toBe("l1");
    await again.text();
    expect(onCall.mock.calls.length).toBe(callsBefore);
  });

  it("two concurrent tail builds for the same route single-flight to ONE generation (FR-014/015)", async () => {
    const onCall = vi.fn();
    const { agent, release, started } = gatedAgent(onCall);
    const runtime = createRuntime(makeProviders({ agent }), { manifest });

    // Two tail build steps for the same route over ONE BuildSingleFlight registry — the build-step
    // layer de-dups them, and the generate SingleFlight underneath coalesces the generation.
    const sf = new BuildSingleFlight();
    const mk = () =>
      makeBuildStep({
        route: "/jobs",
        intent: "jobs board",
        key: buildKeyFor("/jobs", "kit-1", manifest.version),
        pipeline: runtime.backgroundPipeline,
        singleFlight: sf,
      });

    const p = Promise.all([mk().build(), mk().build()]);
    await started;
    release();
    const [a, b] = await p;

    expect(onCall).toHaveBeenCalledTimes(1); // exactly one generation for two concurrent builds (FR-015)
    expect(a).toEqual(b); // both builds observed the same outcome
  });
});

describe("createRuntimePipeline — synthetic-origin attribution + a custom UA (NFR-002)", () => {
  it("renders behind a custom origin/UA without touching a real host", async () => {
    const seen: string[] = [];
    const handle = vi.fn(async (req: Request) => {
      seen.push(`${new URL(req.url).origin}|${req.headers.get("user-agent")}`);
      return new Response("ok", { status: 200, headers: { "x-ever-cache": "miss", "x-ever-tier": "3" } });
    });
    const pipeline = createRuntimePipeline(handle, VERSIONS, {
      origin: "https://synthetic.test",
      userAgent: "my-prebaker",
    });
    const outcome = await pipeline.render({
      route: "/x",
      intent: "x",
      key: buildKeyFor("/x", "k", "d"),
    });
    expect(outcome).toEqual({ state: "live", tier: 3 });
    expect(seen).toEqual(["https://synthetic.test|my-prebaker"]);
  });

  it("maps a handle() throw to a safe fallback (never propagates, FR-011)", async () => {
    const handle = vi.fn(async () => {
      throw new Error("internal fault");
    });
    const pipeline = createRuntimePipeline(handle, VERSIONS);
    const outcome = await pipeline.render({ route: "/x", intent: "x", key: buildKeyFor("/x", "k", "d") });
    expect(outcome).toEqual({ state: "fell-back", via: "skeleton", reason: "ungrounded" });
  });
});
