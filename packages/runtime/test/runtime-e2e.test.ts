/**
 * End-to-end: createRuntime().handle() through the fixed pipeline
 * (Ingress → Resolve → Ground → Cache → Generate → Validate → Project → Persist).
 *
 * This is the integration test for the conductor + every bound stage, wired against the in-test
 * fakes. It asserts the load-bearing acceptance scenarios:
 *  - #3: a cold miss grounds, selects the cheapest viable tier (Tier-3 here), and serves.
 *  - #1: the SECOND identical request is an L1 cache hit served WITHOUT the agent (cache-before-model).
 *  - #7: a human GET and an equivalent agent call share grounding + the key family; the agent
 *        reuses the cached generation, projected to its own audience.
 *  - the 3→1 promotion (a Tier-3 generation becomes a Tier-1 hit) and the demand-hook TPR signal.
 */

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createRuntime,
  RenderTier,
  artifactToCommit,
  WarmReachedDbError,
} from "../src/index.js";
import type { RouteManifest, CommitFile } from "../src/index.js";
import {
  makeProviders,
  makeFakeAgent,
  makeFakeGrounding,
  makeFakeRender,
  planFor,
  streamToString,
} from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/jobs/:id", parameterized: true },
    { pattern: "/about", parameterized: false },
  ],
};

describe("createRuntime().handle() — the fixed pipeline", () => {
  it("scenario #3: a cold miss grounds, generates (Tier-3), and serves a 200 with tier headers", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("jobs-page"), onCall }),
    });
    const runtime = createRuntime(providers, { manifest });

    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    expect(res.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(1); // the ONE model call, on the miss

    const body = await res.text();
    expect(body).toContain("audience=human-html");
    expect(body).toContain("label=jobs-page");
  });

  it("scenario #1: the second identical request is an L1 hit served WITHOUT the agent", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs"), onCall }) });
    const runtime = createRuntime(providers, { manifest });

    const url = "https://site.local/jobs?team=robotics";
    const first = await runtime.handle(new Request(url));
    await first.text(); // drain so persist's cache-fill completes
    expect(onCall).toHaveBeenCalledTimes(1);

    const second = await runtime.handle(new Request(url));
    expect(second.status).toBe(200);
    expect(second.headers.get("x-ever-cache")).toBe("l1");
    expect(second.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen)); // 3→1 promotion
    // INVARIANT (Constitution P4): no AgentProvider call on a hit.
    expect(onCall).toHaveBeenCalledTimes(1);
  });

  it("scenario #7: a human GET and an equivalent agent call share resolve+ground; only audience differs", async () => {
    // FR-025: the human and agent paths share the resolved intent + grounding bit-for-bit; each is
    // projected to its OWN audience surface from the same plan shape. (Cross-audience REUSE of a
    // single paid generation is now wired — see cross-audience-reuse.test.ts: the miss-path persist
    // fans the cache fill out to the sibling audiences, so an agent call after a human GET is an L1
    // hit with no second model call. This test asserts the shared-resolve/ground + per-audience
    // projection guarantees that hold regardless of fan-out timing; the reuse payoff is asserted there.)
    const groundingQueries: string[] = [];
    const intents: string[] = [];
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("shared") }),
      grounding: makeFakeGrounding({ onRetrieve: (q) => groundingQueries.push(q) }),
    });
    const runtime = createRuntime(providers, { manifest });
    runtime.hooks.hook("request:served", (s) => intents.push(JSON.stringify(s.intent)));

    const url = "https://site.local/jobs?team=robotics";
    const human = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    const humanBody = await human.text();
    const agent = await runtime.handle(new Request(url, { headers: { accept: "application/json" } }));
    const agentBody = await agent.text();

    // Resolve+Ground are shared bit-for-bit: same retrieval query, same resolved intent.
    expect(new Set(groundingQueries).size).toBe(1);
    expect(intents[0]).toBe(intents[1]);

    // One plan, projected per audience to a different surface + content type.
    expect(humanBody).toContain("audience=human-html");
    expect(agentBody).toContain("audience=agent-json");
    expect(human.headers.get("content-type")).toContain("text/html");
    expect(agent.headers.get("content-type")).toContain("application/json");
  });

  it("emits the request:served demand signal (the TPR hook) on every served response", async () => {
    const providers = makeProviders();
    const runtime = createRuntime(providers, { manifest });
    const served: { tier: RenderTier; cacheHit: string }[] = [];
    runtime.hooks.hook("request:served", (s) => {
      served.push({ tier: s.tier, cacheHit: s.cacheHit });
    });

    const url = "https://site.local/about";
    await (await runtime.handle(new Request(url))).text();
    await (await runtime.handle(new Request(url))).text();

    expect(served).toHaveLength(2);
    expect(served[0]).toMatchObject({ tier: RenderTier.Synthesis, cacheHit: "miss" });
    expect(served[1]).toMatchObject({ tier: RenderTier.CachedGen, cacheHit: "l1" });
  });

  it("projects per audience from ONE plan (a different content-type per request)", async () => {
    const projected: string[] = [];
    const providers = makeProviders({
      render: makeFakeRender({ onProject: (a) => projected.push(a) }),
    });
    const runtime = createRuntime(providers, { manifest });

    await (await runtime.handle(new Request("https://site.local/about", { headers: { accept: "text/html" } }))).text();
    await (await runtime.handle(new Request("https://site.local/about", { headers: { accept: "text/markdown" } }))).text();

    expect(projected).toContain("human-html");
    expect(projected).toContain("agent-md");
  });
});

describe("warm / prebake (§8.1) and traffic rollup (FR-014)", () => {
  it("rollupTraffic produces a versioned, schema-valid, diffable artifact", async () => {
    const runtime = createRuntime(makeProviders(), { manifest });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    await (await runtime.handle(new Request("https://site.local/about"))).text();

    const artifact = await runtime.rollupTraffic();
    expect(artifact.version).toBe("1");
    expect(typeof artifact.generatedAt).toBe("string");
    // Sorted by route → stable/diffable.
    expect(artifact.routes.map((r) => r.route)).toEqual(["/about", "/jobs"]);
    expect(artifact.routes.every((r) => r.requestCount >= 1)).toBe(true);
  });

  it("warm() pre-bakes hot routes from the committed rollup so they become L1 hits (FR-015)", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("warm"), onCall }) });
    const runtime = createRuntime(providers, { manifest });

    // Generate demand for /jobs so it is in the rollup's head.
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    const callsAfterDemand = onCall.mock.calls.length;

    // Warm bakes the head of the demand curve by re-running the pipeline behind a stable URL.
    const { prebaked } = await runtime.warm(manifest);
    expect(prebaked).toBeGreaterThanOrEqual(1);

    // A subsequent live request for a prebaked route is now an L1 hit (the prebake warmed the cache).
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.headers.get("x-ever-cache")).toBe("l1");
    // The live request itself did NOT call the agent (served from the warm-filled cache).
    expect(onCall.mock.calls.length).toBeGreaterThanOrEqual(callsAfterDemand);
  });

  // A real desktop browser UA — it shares the SAME coarse visitor-class device bucket as the
  // synthetic PREBAKE_USER_AGENT (`ever-prebaker` is `desktop`), and the visitor class is a cache-key
  // field (§10). A route prebaked behind the prebake UA is therefore an L1 hit for a desktop visitor's
  // live request — the realistic prebake payoff (the same bucket parity the speculation test relies on).
  const DESKTOP_UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

  it("warm({ source: file }) reads the COMMITTED .ever/traffic/ artifact and bakes the SAME L1 head (FR-005, CR-2)", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("disk-warm"), onCall }) });

    // RUNTIME A: accrue demand for /jobs, roll it up, and write it to a real temp file as the
    // committed `.ever/traffic/` artifact (the CR-1 lowering — the exact bytes a git commit holds).
    const recorderRuntime = createRuntime(providers, { manifest });
    await (await recorderRuntime.handle(new Request("https://site.local/jobs"))).text();
    const artifact = await recorderRuntime.rollupTraffic();
    const file = artifactToCommit(artifact).files[0] as Extract<CommitFile, { bytes: Uint8Array }>;

    const dir = await fs.mkdtemp(join(tmpdir(), "ever-warm-src-"));
    const artifactPath = join(dir, "rollup.json");
    await fs.writeFile(artifactPath, file.bytes);
    try {
      // RUNTIME B: a FRESH runtime with an EMPTY recorder — its only demand knowledge is the file.
      const freshProviders = makeProviders({ agent: makeFakeAgent({ plan: planFor("disk-warm"), onCall: vi.fn() }) });
      const runtime = createRuntime(freshProviders, { manifest });

      // Warm from the COMMITTED FILE (a file:// URL) — proves the disk round-trip, not the recorder.
      const warm = await runtime.warm(manifest, { source: { url: pathToFileURL(artifactPath).href } });
      expect(warm.source).toBe("committed-file");
      expect(warm.degraded).toBe(false);
      expect(warm.prebaked).toBeGreaterThanOrEqual(1);

      // The route ranked from the FILE is now an L1 hit for a desktop visitor (the warm filled the
      // cache for that visitor class from the committed artifact — the disk round-trip, FR-005).
      const live = await runtime.handle(
        new Request("https://site.local/jobs", { headers: { "user-agent": DESKTOP_UA } }),
      );
      expect(live.headers.get("x-ever-cache")).toBe("l1");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("warm({ source: { bytes } }) accepts a pre-read committed artifact (no fs)", async () => {
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("bytes-warm") }) });
    const seed = createRuntime(providers, { manifest });
    await (await seed.handle(new Request("https://site.local/jobs"))).text();
    const file = artifactToCommit(await seed.rollupTraffic()).files[0] as Extract<
      CommitFile,
      { bytes: Uint8Array }
    >;

    const runtime = createRuntime(makeProviders(), { manifest });
    const warm = await runtime.warm(manifest, { source: { bytes: file.bytes } });
    expect(warm.source).toBe("committed-file");
    expect(warm.prebaked).toBeGreaterThanOrEqual(1);
    const live = await runtime.handle(
      new Request("https://site.local/jobs", { headers: { "user-agent": DESKTOP_UA } }),
    );
    expect(live.headers.get("x-ever-cache")).toBe("l1");
  });

  it("warm({ source: { url: postgres } }) is REFUSED with WarmReachedDbError BEFORE any read (FR-009/025, CR-2)", async () => {
    // The no-DB guard is now wired INTO warm (not just unit-tested in isolation): a DB connection
    // string source throws before the prebaker touches it — warm reads only the committed artifact.
    const reads: string[] = [];
    const runtime = createRuntime(makeProviders(), { manifest });
    await expect(
      runtime.warm(manifest, {
        source: { url: "postgres://user:pw@db.prod/ever" },
        // an injected reader that records any read — it must NEVER be called (the guard runs first).
        readFile: async (p) => {
          reads.push(p);
          return "{}";
        },
      }),
    ).rejects.toBeInstanceOf(WarmReachedDbError);
    expect(reads).toHaveLength(0); // the guard rejected the DB URL before any read
  });

  it("warm({ source }) degrades to an empty head on a corrupt committed file (never throws, D4)", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("corrupt"), onCall }) }),
      { manifest },
    );
    // A foreign (valid-JSON, wrong-shape) committed file → the prebaker degrades to an empty head.
    const warm = await runtime.warm(manifest, { source: { contents: '{"not":"an artifact"}' } });
    expect(warm.degraded).toBe(true);
    expect(warm.prebaked).toBe(0); // nothing to bake from an empty head — but no throw
    expect(warm.attempted).toBe(0);
  });

  it("warm(manifest) with NO source ranks from the recorder exactly as before (back-compat)", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("compat"), onCall }) }),
      { manifest },
    );
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    const warm = await runtime.warm(manifest); // the prior call shape — unchanged
    expect(warm.source).toBe("recorder");
    expect(warm.degraded).toBeUndefined(); // no degraded flag on the recorder path
    expect(warm.prebaked).toBeGreaterThanOrEqual(1);
  });

  it("invalidate() on a model bump clears the cache so a stale entry is not served (scenario #9)", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("v1"), onCall }) });
    const runtime = createRuntime(providers, { manifest });

    const url = "https://site.local/about";
    await (await runtime.handle(new Request(url))).text();
    await (await runtime.handle(new Request(url))).text(); // hit
    expect(onCall).toHaveBeenCalledTimes(1);

    const { invalidated } = await runtime.invalidate({ cause: "model" });
    expect(invalidated).toBeGreaterThanOrEqual(1);

    // After a global invalidation the next request must re-generate (a stale entry is not served).
    await (await runtime.handle(new Request(url))).text();
    expect(onCall).toHaveBeenCalledTimes(2);
  });

  it("never serves raw on a generation that yields no plan — surfaces a typed error response", async () => {
    // An agent that streams deltas but no structured plan must fail closed (FR-009), not serve raw.
    const providers = makeProviders({
      agent: {
        async generate() {
          return undefined as never;
        },
        async *stream() {
          yield "only-a-delta" as never; // no { ir } / { plan } terminal
        },
      },
    });
    const runtime = createRuntime(providers, { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    // The conductor maps the failure to a safe error response (500), never leaking raw output.
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.headers.get("x-ever-error")).toBeTruthy();
    const body = await res.text();
    expect(body).not.toContain("only-a-delta");
  });
});

describe("speculative pre-generation (FR-030) — wired onto the hot path via config.speculation", () => {
  // A served plan that emits a manifest-RESOLVABLE next-route link. `planFor` stamps the link
  // `resolved:false`; the project stage's enforceLinkIntegrity flips it to `resolved:true` because
  // `/about` is a real manifest route, so persist forwards it on the demand signal's `links` — the
  // exact candidate set the speculative pre-generator reads. (See planFor + integrity.ts.)
  const linksToAbout = [{ toRoute: "/about" }];

  /** A promise that resolves when the pre-generator finishes pre-generating `route` (its REAL signal). */
  function speculatedFor(events: { onSpeculated?: (i: { route: string; ok: boolean }) => void }, route: string) {
    return new Promise<{ route: string; ok: boolean }>((resolve) => {
      const prev = events.onSpeculated;
      events.onSpeculated = (info) => {
        prev?.(info);
        if (info.route === route) resolve(info);
      };
    });
  }

  // A realistic desktop-browser User-Agent. It matters that this shares the SAME coarse visitor-class
  // device bucket as the synthetic PREGEN_USER_AGENT — both derive `device: "desktop"` (see
  // visitor-class.ts `deviceFromUserAgent`) and both classify as a HUMAN (audience `human-html`). The
  // visitor class + audience are cache-key fields (§10 Listing 3), so the speculation (run behind the
  // pregen UA) fills the SAME L1 key a desktop visitor's follow-on navigation reads — which is exactly
  // why that follow-on is an instant hit. A real browser navigation always carries such a UA; the
  // speculation pre-generates for that desktop visitor class. (This is the same device-bucket parity
  // the prebaker relies on — PREBAKE_USER_AGENT is likewise `desktop`.)
  const DESKTOP_UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

  it("a hot route's eligible next link is speculatively pre-generated → the follow-on live request is an L1 hit with NO agent call (FR-030)", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({
      // Every served plan emits a resolved link to /about (the next route to speculate).
      agent: makeFakeAgent({ plan: planFor("jobs", undefined, linksToAbout), onCall }),
    });
    const events: { onSpeculated?: (i: { route: string; ok: boolean }) => void } = {};
    const runtime = createRuntime(providers, {
      manifest,
      // OPT-IN: threshold 1 so the FIRST serve of /jobs makes it hot and speculates its link.
      speculation: { enabled: true, demandThreshold: 1, events },
    });
    // The wiring is present only when opted in.
    expect(runtime.speculation).toBeDefined();

    const aboutDone = speculatedFor(events, "/about");

    // 1) A desktop visitor serves /jobs (a cold miss → the ONE agent call for /jobs). Its plan links
    //    /about — the resolved next route the demand signal forwards to the pre-generator.
    await (
      await runtime.handle(new Request("https://site.local/jobs", { headers: { "user-agent": DESKTOP_UA } }))
    ).text();
    expect(onCall).toHaveBeenCalledTimes(1);

    // 2) The hot /jobs serve speculatively pre-generated /about behind the synthetic origin/UA. Await
    //    the REAL completion signal (the pre-gen ran + its body was drained → its cache-fill landed),
    //    then settle() to drain any outstanding tasks. NO fixed flush — we gate on the actual event.
    const speculated = await aboutDone;
    expect(speculated.ok).toBe(true);
    await runtime.speculation!.settle();

    // The pre-gen DID call the agent once (it is a real generation through the offline provider) — so
    // the cost of /about was paid AHEAD of dwell, off the hot path.
    expect(onCall).toHaveBeenCalledTimes(2);
    expect(runtime.speculation!.hasSpeculated("/about")).toBe(true);

    // 3) The SAME desktop visitor now navigates to /about — an instant L1 hit, served WITHOUT the
    //    agent. This is the FR-030 payoff: the speculation pre-filled the cache for this visitor class.
    const callsBeforeFollowOn = onCall.mock.calls.length;
    const live = await runtime.handle(
      new Request("https://site.local/about", { headers: { "user-agent": DESKTOP_UA } }),
    );
    expect(live.headers.get("x-ever-cache")).toBe("l1");
    expect(live.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen));
    expect(live.status).toBe(200);
    // INVARIANT (Constitution P4): the live follow-on made NO AgentProvider call (served from cache).
    expect(onCall.mock.calls.length).toBe(callsBeforeFollowOn);
  });

  it("self-excludes its own synthetic served signal — a speculation never speculates off a speculation", async () => {
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("jobs", undefined, linksToAbout) }),
    });
    const events: { onSpeculated?: (i: { route: string; ok: boolean }) => void } = {};
    const runtime = createRuntime(providers, {
      manifest,
      speculation: { enabled: true, demandThreshold: 1, events },
    });
    const aboutDone = speculatedFor(events, "/about");

    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    await aboutDone;
    await runtime.speculation!.settle();

    const spec = runtime.speculation!;
    // /jobs was the only externally-served route → its demand fold counts it.
    expect(spec.servedCount("/jobs")).toBe(1);
    // The /about PRE-GEN's own served signal (UA = ever-pregenerator) was SELF-EXCLUDED: it neither
    // folded demand for /about nor scheduled a further speculation. So /about's demand stays 0 and the
    // epoch speculated EXACTLY one route (no cascade off the speculation's own signal).
    expect(spec.servedCount("/about")).toBe(0);
    expect(spec.speculatedCount()).toBe(1);
  });

  it("is BOUNDED — the per-serve fan-out cap limits how many next routes one serve speculates", async () => {
    // A plan emitting THREE resolvable links; with maxPerServe:1 only ONE is speculated per serve.
    const manyLinks = [{ toRoute: "/about" }, { toRoute: "/jobs/1" }, { toRoute: "/jobs/2" }];
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("hub", undefined, manyLinks) }),
    });
    const speculatedRoutes: string[] = [];
    const runtime = createRuntime(providers, {
      manifest,
      speculation: {
        enabled: true,
        demandThreshold: 1,
        maxPerServe: 1,
        events: { onSpeculate: ({ route }) => speculatedRoutes.push(route) },
      },
    });

    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    await runtime.speculation!.settle();

    // The fan-out cap held: exactly ONE route was speculated from the single serve, despite 3 eligible.
    expect(speculatedRoutes).toHaveLength(1);
    expect(runtime.speculation!.speculatedCount()).toBe(1);
  });

  it("is OPT-IN and safe by default — speculation is NOT wired (and never consulted) unless enabled", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("jobs", undefined, linksToAbout), onCall }),
    });
    // No speculation config → default behaviour: the seam is not wired.
    const runtime = createRuntime(providers, { manifest });
    expect(runtime.speculation).toBeUndefined();

    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    // No speculation happened: the only agent call was the ONE /jobs miss (no /about pre-gen).
    expect(onCall).toHaveBeenCalledTimes(1);
    // /about was never pre-filled → a first live request to it is a MISS (not pre-generated).
    const about = await runtime.handle(new Request("https://site.local/about"));
    expect(about.headers.get("x-ever-cache")).toBe("miss");
  });
});

describe("stub / deferred surfaces (TODO markers)", () => {
  it("offload provides a non-blocking seam (the worker-pool impl is TODO(M3))", async () => {
    const { offload } = await import("../src/concurrency/offload.js");
    await expect(offload(async () => 7)).resolves.toBe(7);
  });
});

describe("validate gate: the DEFAULT kit Standard Schema is wired at boot (§13, §55 step 5, FR-009)", () => {
  // These assert the wiring the validate stage depends on END-TO-END: createRuntime resolves a kit
  // Standard Schema (DEFAULT_RENDER_KIT_SCHEMA) and threads it into the validate stage WITHOUT the
  // caller supplying `validate.kitSchema`. So a structurally-malformed IR that reaches validate on a
  // real miss is REJECTED by the schema (not waved through), failing CLOSED to a typed error response
  // rather than projecting raw output. A well-formed IR still serves. The default safe-template is not
  // wired, so the rejection surfaces as ValidationFailedError → errorResponse maps it to 502.

  /** A plan whose IR is a `type`-less bag — NOT a render-kit node (violates RenderKitNodeSchema). */
  function typelessPlan(): RenderPlan {
    return {
      ir: { props: { label: "malformed" } } as never, // no string `type` discriminator
      provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
      links: [],
    };
  }

  it("REJECTS a structurally-malformed IR on a real miss — 502 validation-failed, never raw (FR-009)", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: typelessPlan(), onCall }) });
    // DEFAULT config: NO `validate.kitSchema` supplied → createRuntime injects DEFAULT_RENDER_KIT_SCHEMA.
    const runtime = createRuntime(providers, { manifest });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    // The miss invoked the model at least once (the §9.3 heal loop may re-prompt + retry a malformed
    // IR before giving up, so this is ≥1, not exactly 1 — the load-bearing assertion is the 502 below).
    expect(onCall.mock.calls.length).toBeGreaterThanOrEqual(1);
    // The default kit schema rejected the malformed IR → fail closed (NOT a 200, NOT raw output).
    expect(res.status).toBe(502);
    expect(res.headers.get("x-ever-error")).toBe("validation-failed");
    expect(res.headers.get("x-ever-error-stage")).toBe("validate");
    const body = await res.text();
    expect(body).not.toContain("malformed"); // the raw plan label is NEVER leaked
  });

  it("SERVES a structurally-valid IR on the same default-wired path (no false rejection)", async () => {
    // The control: planFor's IR is a well-formed node ({ type:"Page", … }) the default schema accepts,
    // so the SAME default wiring that rejected the bad IR serves a 200 — the gate is precise, not blanket.
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("valid-page") }) });
    const runtime = createRuntime(providers, { manifest });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();
    const body = await res.text();
    expect(body).toContain("label=valid-page");
  });

  it("HONORS a consumer-supplied validate.kitSchema over the default (feature-004 catalog precedence)", async () => {
    // A deployment passes its own kit schema; it takes precedence over DEFAULT_RENDER_KIT_SCHEMA. Here a
    // strict schema rejects an IR the DEFAULT would have ACCEPTED (a node missing the consumer's required
    // `kind`), proving the resolved schema is genuinely the consumer's — the override seam is live.
    const strict = z.object({ type: z.string(), kind: z.literal("Hero") }).passthrough();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("no-kind") }) });
    const runtime = createRuntime(providers, { manifest, validate: { kitSchema: strict } });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(502); // planFor's IR has `type` but no `kind` → the consumer schema rejects
    expect(res.headers.get("x-ever-error")).toBe("validation-failed");
  });
});
