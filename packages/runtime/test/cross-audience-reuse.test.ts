/**
 * Cross-audience generation reuse (003-runtime-lifecycle §55 / FR-025).
 *
 * Drives the REAL request path (`createRuntime().handle()`): a `human-html` GET pays ONE generation,
 * and the miss-path persist FANS THE CACHE FILL OUT to the sibling audiences (the validated plan is
 * audience-agnostic — Project lowers it per audience at serve time, P7 — and the cache key differs
 * only in the `audience` field, FR-025). So an equivalent `agent-json` request for the same intent +
 * dataVersion is an instant L1 hit served WITHOUT a second model call, projected to its OWN surface.
 *
 * The fan-out is fire-and-forget (it never blocks/fails the response), so the harness wraps the real
 * CacheProvider to (a) count generations via the agent `onCall` spy and (b) expose a promise that
 * settles when the sibling audience's L1 entry is actually written — gating on the real event, never
 * a fixed sleep. No model, no network: the deterministic fakes + the real two-layer cache.
 */

import { describe, it, expect, vi } from "vitest";
import {
  createRuntime,
  createDefaultCache,
  storageKeyFor,
  DEFAULT_POLICY,
  RenderTier,
} from "../src/index.js";
import type {
  Audience,
  CacheKey,
  CacheProvider,
  Intent,
  RenderPlan,
  RouteManifest,
} from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

/**
 * Wrap a real CacheProvider so a test can AWAIT the moment a given storage key is written. The
 * fan-out write is fire-and-forget; `keyWritten(sk)` resolves the first time `setExact` lands that
 * exact storage key, so the assertion gates on the real cache event (no sleeps, no flakiness).
 */
function awaitableCache(inner: CacheProvider): {
  cache: CacheProvider;
  keyWritten(storageKey: string): Promise<void>;
} {
  const waiters = new Map<string, () => void>();
  const written = new Set<string>();
  const cache: CacheProvider = {
    ...inner,
    getExact: (k) => inner.getExact(k),
    async setExact(k, plan, opts) {
      await inner.setExact(k, plan, opts);
      written.add(k);
      const resolve = waiters.get(k);
      if (resolve) {
        waiters.delete(k);
        resolve();
      }
    },
    removeExact: (k) => inner.removeExact(k),
    invalidateTags: (tags) => inner.invalidateTags(tags),
    clearAll: () => inner.clearAll(),
  };
  return {
    cache,
    keyWritten(storageKey: string): Promise<void> {
      if (written.has(storageKey)) return Promise.resolve();
      return new Promise<void>((resolve) => waiters.set(storageKey, resolve));
    },
  };
}

/** The composite key a request for `audience` at `/jobs?team=robotics` resolves to (mirrors Resolve). */
function jobsKey(audience: Audience, dataVersion: string): CacheKey {
  const intent: Intent = {
    collection: "jobs",
    filters: { team: "robotics" },
    locale: "en-US",
  };
  return {
    route: "/jobs",
    resolvedIntent: intent,
    audience,
    // An anonymous human/agent GET → the default coarse class (anon, en-US): the SAME class for both,
    // so the keys differ ONLY in `audience` (FR-025). Resolve derives exactly this for a header-less GET.
    visitorClass: { locale: "en-US", role: "anon" },
    dataVersion,
    modelVersion: "0", // DEFAULT_MODEL_VERSION
    kitVersion: "kit-1", // makeFakeRender default
  };
}

describe("cross-audience reuse — a generation paid once is reused across audiences (FR-025)", () => {
  it("an agent-json request after a human-html GET is an L1 hit with NO second model call", async () => {
    const onCall = vi.fn();
    const { cache, keyWritten } = awaitableCache(createDefaultCache());
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("jobs-shared"), onCall }),
      cache,
    });
    const runtime = createRuntime(providers, { manifest });

    // We need the dataVersion the ground stage computes to address the sibling key. Capture it off
    // the trace (it carries the exact dataVersion the cache was keyed under).
    let dataVersion = "";
    runtime.hooks.hook("trace:written", (t) => {
      if (!dataVersion) dataVersion = t.dataVersion;
    });

    const url = "https://site.local/jobs?team=robotics";

    // 1) A human GET: a cold miss → the ONE model call → cache fill (+ the sibling fan-out).
    const human = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    const humanBody = await human.text(); // drain so the primary fill completes
    expect(human.headers.get("x-ever-cache")).toBe("miss");
    expect(human.headers.get("content-type")).toContain("text/html");
    expect(humanBody).toContain("audience=human-html");
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(dataVersion).not.toBe("");

    // 2) Await the REAL fan-out: the sibling `agent-json` L1 key is written off the hot path.
    const siblingSk = storageKeyFor(jobsKey("agent-json", dataVersion), DEFAULT_POLICY);
    await keyWritten(siblingSk);

    // 3) The equivalent agent request for the SAME intent+dataVersion is an instant L1 hit — served
    //    from the fanned-out entry, with NO second generation (Constitution P4: no model on a hit).
    const callsBefore = onCall.mock.calls.length;
    const agent = await runtime.handle(new Request(url, { headers: { accept: "application/json" } }));
    const agentBody = await agent.text();

    expect(agent.status).toBe(200);
    expect(agent.headers.get("x-ever-cache")).toBe("l1");
    expect(agent.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen)); // the 3→1 promotion
    expect(onCall.mock.calls.length).toBe(callsBefore); // NO second model call — reuse, not regenerate

    // 4) The reuse projects to the agent's OWN surface from the same plan: a different content type,
    //    deriving from the same generation (same label).
    expect(agent.headers.get("content-type")).toContain("application/json");
    expect(agentBody).toContain("audience=agent-json");
    expect(agentBody).toContain("label=jobs-shared");
  });

  it("the same generation is reused across ALL sibling audiences (one paid generation, many surfaces)", async () => {
    const onCall = vi.fn();
    const { cache, keyWritten } = awaitableCache(createDefaultCache());
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("jobs-shared"), onCall }),
      cache,
    });
    const runtime = createRuntime(providers, { manifest });
    let dataVersion = "";
    runtime.hooks.hook("trace:written", (t) => {
      if (!dataVersion) dataVersion = t.dataVersion;
    });

    const url = "https://site.local/jobs?team=robotics";

    // Pay ONCE with a human GET.
    await (await runtime.handle(new Request(url, { headers: { accept: "text/html" } }))).text();
    expect(onCall).toHaveBeenCalledTimes(1);

    // Await every sibling's L1 fan-out write (agent-md, agent-json, mcp, crawler).
    const siblings: Audience[] = ["agent-md", "agent-json", "mcp", "crawler"];
    await Promise.all(
      siblings.map((a) => keyWritten(storageKeyFor(jobsKey(a, dataVersion), DEFAULT_POLICY))),
    );

    // Each sibling audience now serves an L1 hit with NO further generation. We drive the two agent
    // surfaces (md/json) — both negotiated purely by Accept — and assert no model call fired.
    const callsAfterFanOut = onCall.mock.calls.length;
    expect(callsAfterFanOut).toBe(1); // still the ONE paid generation

    const md = await runtime.handle(new Request(url, { headers: { accept: "text/markdown" } }));
    expect(md.headers.get("x-ever-cache")).toBe("l1");
    expect((await md.text())).toContain("audience=agent-md");

    const json = await runtime.handle(new Request(url, { headers: { accept: "application/json" } }));
    expect(json.headers.get("x-ever-cache")).toBe("l1");
    expect((await json.text())).toContain("audience=agent-json");

    // The whole multi-surface fan-out cost exactly ONE model call (FR-025 economics).
    expect(onCall).toHaveBeenCalledTimes(1);
  });

  it("is OPT-OUT per route: crossAudienceReuse:false keeps each audience paying its own generation", async () => {
    const onCall = vi.fn();
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("jobs-isolated"), onCall }),
    });
    // Opt /jobs OUT of cross-audience reuse — the prior per-audience behaviour.
    const runtime = createRuntime(providers, {
      manifest,
      cachePolicy: { "/jobs": { crossAudienceReuse: false } },
    });

    const url = "https://site.local/jobs?team=robotics";

    // Human GET pays once.
    await (await runtime.handle(new Request(url, { headers: { accept: "text/html" } }))).text();
    expect(onCall).toHaveBeenCalledTimes(1);

    // With reuse OFF the agent surface is NOT pre-filled → its first request is a MISS that generates
    // its own plan (the second model call). This pins the opt-out as load-bearing, not a no-op.
    const agent = await runtime.handle(new Request(url, { headers: { accept: "application/json" } }));
    await agent.text();
    expect(agent.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(2);
  });

  it("the sibling fan-out NEVER fails the response even when a sibling write throws", async () => {
    // A cache whose sibling (non-human-html) L1 writes throw. The human response must still serve
    // 200 (the fan-out is best-effort + isolated); a follow-on human hit must still work.
    const onCall = vi.fn();
    const inner = createDefaultCache();
    const flaky: CacheProvider = {
      ...inner,
      getExact: (k) => inner.getExact(k),
      async setExact(k, plan, opts) {
        // The primary human-html key starts with "s:" + a hash that encodes audience; rather than
        // parse it, fail any write AFTER the first (the first is the primary human fill). This makes
        // every sibling fan-out write throw, exercising the swallow path.
        if (writes++ > 0) throw new Error("sibling write boom");
        return inner.setExact(k, plan, opts);
      },
      removeExact: (k) => inner.removeExact(k),
      invalidateTags: (tags) => inner.invalidateTags(tags),
      clearAll: () => inner.clearAll(),
    };
    let writes = 0;
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("jobs"), onCall }),
      cache: flaky,
    });
    const runtime = createRuntime(providers, { manifest });

    const url = "https://site.local/jobs?team=robotics";
    const res = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    // The load-bearing response is unaffected by the failing sibling fan-out.
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();
    expect((await res.text())).toContain("audience=human-html");
    expect(onCall).toHaveBeenCalledTimes(1);

    // The PRIMARY human entry was still written, so a follow-on human request is a clean L1 hit.
    const again = await runtime.handle(new Request(url, { headers: { accept: "text/html" } }));
    expect(again.headers.get("x-ever-cache")).toBe("l1");
  });
});
