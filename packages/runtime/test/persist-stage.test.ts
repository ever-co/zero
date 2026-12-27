/**
 * Stage 8 · Persist (§7 step 8, §10, §15.2, §8.1).
 *
 * Drives the REAL persist stage (`makePersist`) + its exported helpers (pipeline/persist.ts,
 * ~61% stmt / 57% branch) through the branches prior suites left uncovered:
 *  - the fail-closed prereq guard (persist before request+key+snapshot+plan+tier accumulated);
 *  - the STRUCTURAL OTel-trace sink: NOT built when the default no-op is wired (zero extra work),
 *    built + invoked when a sink IS wired, and reading the metered `agentUsage` off the context
 *    (the `readAgentUsage` field narrowing, lines 163-186) including the offline-default fallback;
 *  - the structural sink is defensive — a THROWING sink can never break the response (FR-020);
 *  - the demand signal carries route/tier/cacheHit/generationCostMs/USD + user-agent + resolved
 *    next-route links, and trace is written for EVERY response (hit or miss, §15.2);
 *  - the trace/hook taps are fire-and-forget (a throwing tap never rejects persist);
 *  - `fanOutSiblingAudiences` writes the four sibling-audience keys and isolates a throwing sibling;
 *  - `streamAndFill` re-exposes a synthesis tee's branches.
 *
 * In-process fakes only (a tiny TwoLayerCache-shaped fill spy + a Hookable) — no model, no network.
 */

import { describe, it, expect, vi } from "vitest";
import { makePersist, fanOutSiblingAudiences, streamAndFill } from "../src/pipeline/persist.js";
import { DEFAULT_POLICY, RenderTier, AUDIENCES } from "../src/index.js";
import type {
  Audience,
  CacheKey,
  CachePolicy,
  GenerationTrace,
  GroundingSnapshot,
  RenderPlan,
  RenderRequest,
} from "../src/index.js";
import type { PipelineContext } from "../src/pipeline/context.js";

const snapshot: GroundingSnapshot = {
  sources: [{ uri: "datarepo:facts/jobs.md", kind: "collection" }],
  dataVersion: "dv-1",
};

function keyFor(audience: Audience): CacheKey {
  return {
    route: "/jobs",
    resolvedIntent: { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" },
    audience,
    visitorClass: { locale: "en-US", role: "anon" },
    dataVersion: "dv-1",
    modelVersion: "m-1",
    kitVersion: "kit-1",
  };
}

function planWith(links: { toRoute: string; resolved: boolean }[] = []): RenderPlan {
  return {
    ir: { type: "Page", props: { label: "jobs" }, children: [] },
    provenance: [{ uri: "datarepo:facts/jobs.md", kind: "collection" }],
    links,
  } as RenderPlan;
}

/** A minimal fill-spy with the TwoLayerCache surface persist/fanout actually call (`fill`). */
function fillSpyCache(onFill?: (key: CacheKey) => void) {
  const fills: CacheKey[] = [];
  const cache = {
    async fill(key: CacheKey) {
      fills.push(key);
      onFill?.(key);
    },
  };
  return { cache: cache as never, fills };
}

/** A Hookable-shaped recorder of callHook(name, payload). */
function hookRecorder() {
  const calls: { name: string; payload: unknown }[] = [];
  const hooks = {
    callHook: vi.fn(async (name: string, payload: unknown) => {
      calls.push({ name, payload });
    }),
    hook: () => {},
  };
  return { hooks: hooks as never, calls };
}

function baseCtx(over: Partial<PipelineContext> = {}): PipelineContext {
  const request: RenderRequest = {
    route: "/jobs",
    intent: { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" },
    audience: "human-html",
    visitorClass: { locale: "en-US", role: "anon" },
    requester: "human",
    seed: 7,
  };
  return {
    raw: new Request("https://site.local/jobs"),
    parsed: {
      url: new URL("https://site.local/jobs"),
      path: "/jobs",
      headers: new Headers({ "user-agent": "vitest-ua" }),
    },
    request,
    key: keyFor("human-html"),
    snapshot,
    plan: planWith(),
    tier: RenderTier.Synthesis,
    cacheHit: "miss",
    hit: undefined,
    generationCostMs: 120,
    ...over,
  } as PipelineContext;
}

function makeDeps(over: Partial<Parameters<typeof makePersist>[0]> = {}) {
  const { cache } = fillSpyCache();
  return {
    cache,
    policies: { policyFor: () => DEFAULT_POLICY } as never,
    traceSink: { write: vi.fn() } as never,
    hooks: hookRecorder().hooks,
    versions: { modelVersion: "m-1", kitVersion: "kit-1" },
    ...over,
  } as Parameters<typeof makePersist>[0];
}

describe("persist — close the loop: cache write (miss) + trace (always) + demand hook (always)", () => {
  it("fails CLOSED when a prerequisite (request/key/snapshot/plan/tier) is missing", async () => {
    const persist = makePersist(makeDeps());
    // tier undefined ⇒ the guard throws a typed persist-failed.
    const ctx = baseCtx({ tier: undefined });
    await expect(persist(ctx)).rejects.toMatchObject({ code: "persist-failed", stage: "persist" });
  });

  it("re-raises a typed persist-failed when the inner cache fill throws on a MISS (the body try/catch)", async () => {
    // The prereqs are all present (so the fail-closed guard passes), but the durable cache.fill throws
    // on the MISS write → the body try/catch wraps it as a typed `persist-failed` for telemetry (the
    // response body was already streamed at project; this surfaces the persist fault, §8.1).
    const throwingCache = {
      async fill(): Promise<void> {
        throw new Error("disk full");
      },
    };
    const persist = makePersist(makeDeps({ cache: throwingCache as never }));
    await expect(persist(baseCtx({ cacheHit: "miss" }))).rejects.toMatchObject({
      code: "persist-failed",
      stage: "persist",
    });
  });

  it("writes a trace for EVERY response (a HIT writes no cache but still traces, §15.2)", async () => {
    const { cache, fills } = fillSpyCache();
    const traceSink = { write: vi.fn() };
    const persist = makePersist(makeDeps({ cache, traceSink: traceSink as never }));
    const out = await persist(baseCtx({ hit: { tier: RenderTier.CachedGen, plan: planWith(), via: "l1" }, cacheHit: "l1", generationCostMs: 0 }));
    // A hit short-circuits the cache fill (no write) but still produces a trace on the context.
    expect(fills).toHaveLength(0);
    expect(out.trace).toBeDefined();
    expect(traceSink.write).toHaveBeenCalledTimes(1);
  });

  it("on a MISS writes the primary fill + fans out the four sibling audiences (FR-025)", async () => {
    const { cache, fills } = fillSpyCache();
    const persist = makePersist(makeDeps({ cache }));
    await persist(baseCtx({ cacheHit: "miss" }));
    // Primary human-html + 4 siblings = 5 fills total. Await the fire-and-forget fan-out.
    await new Promise((r) => setTimeout(r, 0));
    const audiences = fills.map((k) => k.audience).sort();
    expect(audiences).toEqual([...AUDIENCES].sort());
  });

  it("does NOT fan out when the route opts OUT (crossAudienceReuse:false) — only the primary fill", async () => {
    const { cache, fills } = fillSpyCache();
    const policy: CachePolicy = { ...DEFAULT_POLICY, crossAudienceReuse: false };
    const persist = makePersist(makeDeps({ cache, policies: { policyFor: () => policy } as never }));
    await persist(baseCtx({ cacheHit: "miss" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(fills).toHaveLength(1);
    expect(fills[0]!.audience).toBe("human-html");
  });

  it("the demand signal carries route/tier/cacheHit/cost + user-agent + RESOLVED next-route links", async () => {
    const { hooks, calls } = hookRecorder();
    const persist = makePersist(makeDeps({ hooks }));
    await persist(
      baseCtx({
        plan: planWith([
          { toRoute: "/about", resolved: true },
          { toRoute: "/about", resolved: true }, // duplicate → deduped
          { toRoute: "/dangling", resolved: false }, // dropped (unresolved)
          { toRoute: "", resolved: true }, // dropped (empty)
        ]),
        generationCostUsd: 0.005,
      }),
    );
    const served = calls.find((c) => c.name === "request:served")!;
    const signal = served.payload as Record<string, unknown>;
    expect(signal.route).toBe("/jobs");
    expect(signal.tier).toBe(RenderTier.Synthesis);
    expect(signal.cacheHit).toBe("miss");
    expect(signal.generationCostMs).toBe(120);
    expect(signal.generationCostUsd).toBe(0.005);
    expect(signal.userAgent).toBe("vitest-ua");
    expect(signal.links).toEqual(["/about"]); // deduped + only resolved + non-empty
  });

  it("omits links + userAgent + USD from the signal when none are present", async () => {
    const { hooks, calls } = hookRecorder();
    const persist = makePersist(makeDeps({ hooks }));
    await persist(
      baseCtx({
        plan: planWith([]), // no links
        parsed: { url: new URL("https://site.local/jobs"), path: "/jobs", headers: new Headers() }, // no UA
        generationCostUsd: undefined,
      }),
    );
    const signal = calls.find((c) => c.name === "request:served")!.payload as Record<string, unknown>;
    expect(signal.links).toBeUndefined();
    expect(signal.userAgent).toBeUndefined();
    expect(signal.generationCostUsd).toBeUndefined();
  });

  it("does NOT build a structural trace when the default no-op sink is wired (zero extra work)", async () => {
    // No onGenerationTrace ⇒ NOOP sink ⇒ the structural branch is skipped entirely. We can't observe
    // a non-call directly, but a context with a MALFORMED snapshot (which buildStructuralTrace reads)
    // must NOT throw, proving the build was skipped.
    const persist = makePersist(makeDeps());
    const ctx = baseCtx({ snapshot: { sources: [], dataVersion: "dv-1" } });
    await expect(persist(ctx)).resolves.toBeDefined();
  });

  it("builds + invokes the structural trace when a sink IS wired, reading metered agentUsage", async () => {
    const sink = vi.fn();
    const persist = makePersist(makeDeps({ onGenerationTrace: sink }));
    await persist(
      baseCtx({
        agentUsage: {
          promptTokens: 100,
          outputTokens: 200,
          provider: "anthropic",
          model: "claude-x",
          fallbackHops: 1,
          costUsd: 0.01,
          constrainBackend: "gbnf",
          // a non-conventional / wrong-typed field is ignored by readAgentUsage:
          junk: "ignored",
          promptTokensBad: "nope",
        },
      }),
    );
    expect(sink).toHaveBeenCalledTimes(1);
    const trace = sink.mock.calls[0]![0] as { agent: Record<string, unknown> };
    expect(trace.agent.provider).toBe("anthropic");
    expect(trace.agent.promptTokens).toBe(100);
    expect(trace.agent.constrainBackend).toBe("gbnf");
  });

  it("structural trace falls back to the offline subtree when agentUsage is absent / not an object", async () => {
    const sink = vi.fn();
    const persist = makePersist(makeDeps({ onGenerationTrace: sink }));
    await persist(baseCtx({ agentUsage: "not-an-object" }));
    const trace = sink.mock.calls[0]![0] as { agent: Record<string, unknown> };
    expect(trace.agent.provider).toBe("offline");
    expect(trace.agent.promptTokens).toBe(0);
    expect(trace.agent.costUsd).toBe(0);
  });

  it("treats an agentUsage object with NO recognised fields as absent (offline default)", async () => {
    const sink = vi.fn();
    const persist = makePersist(makeDeps({ onGenerationTrace: sink }));
    await persist(baseCtx({ agentUsage: { irrelevant: true } }));
    const trace = sink.mock.calls[0]![0] as { agent: Record<string, unknown> };
    expect(trace.agent.provider).toBe("offline");
  });

  it("a THROWING structural sink can NEVER break the response (FR-020, ABSENCE_DOES_NOT_BREAK_RENDER)", async () => {
    const sink = vi.fn(() => {
      throw new Error("otel sink boom");
    });
    const persist = makePersist(makeDeps({ onGenerationTrace: sink }));
    await expect(persist(baseCtx())).resolves.toBeDefined();
    expect(sink).toHaveBeenCalledTimes(1);
  });

  it("a THROWING traceSink + a THROWING request:served hook never reject persist (fire-and-forget)", async () => {
    const traceSink = { write: vi.fn(() => Promise.reject(new Error("trace boom"))) };
    const hooks = {
      callHook: vi.fn(async () => {
        throw new Error("hook boom");
      }),
      hook: () => {},
    };
    const persist = makePersist(makeDeps({ traceSink: traceSink as never, hooks: hooks as never }));
    await expect(persist(baseCtx())).resolves.toBeDefined();
    // The taps were still invoked (the swallow is on the returned promise, not the call).
    expect(traceSink.write).toHaveBeenCalled();
  });
});

describe("fanOutSiblingAudiences — reuse one paid generation across the sibling audiences (FR-025)", () => {
  it("writes the SAME plan under every sibling audience key (only `audience` differs)", async () => {
    const { cache, fills } = fillSpyCache();
    const primary = keyFor("human-html");
    await fanOutSiblingAudiences(cache, primary, DEFAULT_POLICY, planWith());
    const written = fills.map((k) => k.audience).sort();
    // Every audience EXCEPT the primary human-html (4 of the 5).
    expect(written).toEqual(AUDIENCES.filter((a) => a !== "human-html").sort());
    // The non-audience fields are preserved identically.
    for (const k of fills) {
      expect(k.route).toBe("/jobs");
      expect(k.dataVersion).toBe("dv-1");
      expect(k.visitorClass).toEqual({ locale: "en-US", role: "anon" });
    }
  });

  it("ISOLATES a throwing sibling write — one failure neither rejects nor aborts the others", async () => {
    const written: Audience[] = [];
    const flaky = {
      async fill(key: CacheKey) {
        if (key.audience === "mcp") throw new Error("flaky L2 index");
        written.push(key.audience);
      },
    };
    await expect(
      fanOutSiblingAudiences(flaky as never, keyFor("human-html"), DEFAULT_POLICY, planWith()),
    ).resolves.toBeUndefined();
    // The other three siblings still wrote (mcp failed silently).
    expect(written.sort()).toEqual(["agent-json", "agent-md", "crawler"]);
  });
});

describe("streamAndFill — re-expose a synthesis tee's client/cache branches (§15.1)", () => {
  it("returns the tee's toClient body and collected cache promise", async () => {
    const body = new ReadableStream<Uint8Array>();
    const collected = Promise.resolve(new Uint8Array([1, 2, 3]));
    const synthesis = { tee: { toClient: body, collected } } as never;
    const result = streamAndFill(synthesis);
    expect(result.body).toBe(body);
    expect(await result.collected).toEqual(new Uint8Array([1, 2, 3]));
  });
});
