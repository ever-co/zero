/**
 * T035 (035-runtime-provider) — boot-once / no-re-resolution guard (FR-009 / NFR-001, §75.3).
 *
 * Decision 4: the active runtime is decided ONCE at boot and the request path NEVER re-decides it.
 * The kernel resolves the runtime at the `resolve` phase; `@ever-zero/runtime` then resolves its
 * request-path facet ONCE at `createRuntime` construction (closing over it) and serves every request
 * through that frozen facet — paying ZERO per-request runtime resolution (NFR-001, acceptance #8).
 *
 * This guard proves the RUNTIME-SIDE half (the kernel-side "resolved once at boot" is pinned in
 * `packages/kernel/test/runtime-resolve.test.ts`). It drives the REAL `createRuntime().handle()`
 * cache-miss synthesis path (only the model + grounding are fakes — creds-free, deterministic):
 *
 *   1. `requestFacet(handle)` is invoked exactly ONCE — at construction — and NOT again per request,
 *      across many cold-miss requests (the pipeline closed over the resolved facet; it never re-asks
 *      the runtime which facet to use).
 *   2. The SAME `AgentProvider` instance serves every request (no per-request re-resolution).
 *   3. With NO `providers.runtime` the path re-decides nothing either — the bare `providers.agent`
 *      is used unchanged (byte-identical native path, NFR-001).
 *
 * Grounding: docs/specs/035-runtime-provider/{research.md Decision 4, spec.md FR-009/NFR-001,
 *   tasks.md T035}.
 */

import { describe, it, expect } from "vitest";
import type { RuntimeProvider, RuntimeHandle } from "@ever-zero/core";
import { createNativeRuntime } from "@ever-zero/core";
import { createRuntime, type ResolvedProviders, type RouteManifest } from "../src/index.js";
import { makeProviders, makeFakeAgent } from "./fakes.js";

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/", parameterized: false },
    { pattern: "/a", parameterized: false },
    { pattern: "/b", parameterized: false },
  ],
};

/** Fire a cold-miss render at a distinct URL so each request is a genuine synthesis (not a cache hit). */
async function fire(runtime: ReturnType<typeof createRuntime>, path: string): Promise<number> {
  const res = await runtime.handle(
    new Request(`https://acme.local${path}`, { headers: { accept: "text/html" } }),
  );
  if (res.body) {
    // Drain so the generation actually runs to completion on this request.
    const reader = res.body.getReader();
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  }
  return res.status;
}

describe("T035 · the runtime is resolved once at boot; the request path never re-decides it", () => {
  it("invokes requestFacet ONCE at construction and never again per request (no re-decision)", async () => {
    // Count both how often the runtime is asked for its facet AND how often that facet generates.
    let facetHandoffs = 0;
    let facetGenerations = 0;
    const facetAgent = makeFakeAgent({ onCall: () => (facetGenerations += 1) });

    const guest: RuntimeProvider = {
      capabilities: {
        request: true,
        sessions: { provided: false },
        channels: { provided: false },
        schedules: { provided: false },
      },
      async boot(): Promise<RuntimeHandle> {
        return { kind: "in-process" };
      },
      async attach(): Promise<void> {},
      async teardown(): Promise<void> {},
      requestFacet(_h: RuntimeHandle): typeof facetAgent {
        facetHandoffs += 1;
        return facetAgent;
      },
    };
    const handle = await guest.boot({ options: {}, secret: () => undefined });

    const providers: ResolvedProviders = makeProviders({
      // A decoy bare agent that EXPLODES if the pipeline ever reaches past the resolved facet.
      agent: makeFakeAgent({
        onCall: () => {
          throw new Error("providers.agent must never be reached when a runtime facet is resolved");
        },
      }),
      runtime: { provider: guest, handle },
    });

    // Construction is the ONE decision point — `requestFacet` is consulted here, exactly once.
    const runtime = createRuntime(providers, { manifest: MANIFEST });
    expect(facetHandoffs).toBe(1);

    // Serve three distinct cold-miss requests. None of them re-asks the runtime for its facet.
    expect(await fire(runtime, "/")).toBe(200);
    expect(await fire(runtime, "/a")).toBe(200);
    expect(await fire(runtime, "/b")).toBe(200);

    // requestFacet was STILL only called once (the construction-time resolution) — the request path
    // closed over the facet and never re-decided which runtime/facet to use (§75.3, FR-009).
    expect(facetHandoffs).toBe(1);
    // The resolved facet generated once per cold-miss request (proof it actually served them).
    expect(facetGenerations).toBe(3);
  });

  it("the native (runtime-absent) path re-decides nothing — the bare agent serves every request", async () => {
    let agentCalls = 0;
    const agent = makeFakeAgent({ onCall: () => (agentCalls += 1) });
    const providers = makeProviders({ agent }); // NO providers.runtime

    const runtime = createRuntime(providers, { manifest: MANIFEST });
    expect(await fire(runtime, "/")).toBe(200);
    expect(await fire(runtime, "/a")).toBe(200);
    // One generation per cold-miss request, through the SAME bare agent — no per-request resolution.
    expect(agentCalls).toBe(2);
  });

  it("the native runtime wrapping the agent serves the byte-identical facet across requests", async () => {
    // The native runtime's requestFacet returns the EXACT agent it wrapped; wiring it in is
    // byte-identical to the bare path, and is still decided ONCE at construction.
    let nativeHandoffs = 0;
    let agentCalls = 0;
    const agent = makeFakeAgent({ onCall: () => (agentCalls += 1) });
    const native = createNativeRuntime(agent);

    // Wrap boot + count handoffs without changing the returned facet identity.
    const handle = await native.boot({ options: {}, secret: () => undefined });
    const countingNative: RuntimeProvider = {
      ...native,
      requestFacet(h: RuntimeHandle) {
        nativeHandoffs += 1;
        return native.requestFacet(h); // returns the EXACT agent (byte-identical)
      },
    };

    const providers = makeProviders({ agent, runtime: { provider: countingNative, handle } });
    const runtime = createRuntime(providers, { manifest: MANIFEST });
    expect(nativeHandoffs).toBe(1); // resolved once at construction

    expect(await fire(runtime, "/")).toBe(200);
    expect(await fire(runtime, "/a")).toBe(200);
    expect(nativeHandoffs).toBe(1); // still once — no per-request re-decision
    expect(agentCalls).toBe(2); // the wrapped agent (the byte-identical facet) served both
  });
});
