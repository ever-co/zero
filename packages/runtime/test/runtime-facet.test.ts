/**
 * T013 (035-runtime-provider) — the request pipeline obtains its request-path facet (`AgentProvider`)
 * FROM THE ACTIVE RUNTIME, not from `providers.agent` directly.
 *
 * Two invariants, proved through the REAL createRuntime().handle() cache-miss synthesis path (only the
 * model + grounding are fakes — no creds, deterministic):
 *   1. ACTIVE RUNTIME (FR-003): with `providers.runtime` set, the AgentProvider invoked on a cold miss
 *      is the EXACT one returned by `runtime.provider.requestFacet(runtime.handle)` — the pipeline never
 *      knows which runtime produced it (acceptance #2).
 *   2. NATIVE / ABSENT (NFR-001, acceptance #8): with `providers.runtime` ABSENT the path uses
 *      `providers.agent` unchanged — byte-identical to today (no added per-request resolution). And the
 *      `agentFacetFor` helper returns the SAME instance for the native (runtime-absent) and runtime-facet
 *      cases when both wrap the same agent (the byte-identical hot path).
 *
 * Grounding: docs/specs/035-runtime-provider/{spec.md FR-003/NFR-001, tasks.md T013/T027}.
 */

import { describe, it, expect } from "vitest";
import { createNativeRuntime, type RuntimeProvider, type RuntimeHandle } from "@ever-zero/core";
import { createRuntime, agentFacetFor, type ResolvedProviders, type RouteManifest } from "../src/index.js";
import { makeProviders, makeFakeAgent, streamToString } from "./fakes.js";

const MANIFEST: RouteManifest = { version: "1", routes: [{ pattern: "/", parameterized: false }] };
const URL = "https://acme.local/";

describe("T013 · runtime-supplied request-path facet", () => {
  it("invokes the AgentProvider returned by the active runtime's requestFacet() on a cache miss", async () => {
    // The facet agent is the ONLY one wired to record a call. `providers.agent` is a DIFFERENT agent
    // that throws if ever invoked — so a green test proves the pipeline reached for the FACET, not `agent`.
    let facetCalls = 0;
    const facetAgent = makeFakeAgent({ onCall: () => (facetCalls += 1) });
    const decoyAgent = makeFakeAgent({
      onCall: () => {
        throw new Error("providers.agent must NOT be called when a runtime facet is active");
      },
    });

    // A guest runtime whose requestFacet returns the recording facet agent (records facet handoff).
    let facetHandoffs = 0;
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
      agent: decoyAgent,
      runtime: { provider: guest, handle },
    });
    const runtime = createRuntime(providers, { manifest: MANIFEST });

    const res = await runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    expect(res.status).toBe(200);
    await streamToString(res.body); // drain so the generation completed
    expect(facetCalls).toBe(1); // the facet agent generated
    expect(facetHandoffs).toBeGreaterThanOrEqual(1); // the facet was obtained from the runtime
  });

  it("uses providers.agent unchanged when providers.runtime is ABSENT (byte-identical native path)", async () => {
    let agentCalls = 0;
    const agent = makeFakeAgent({ onCall: () => (agentCalls += 1) });
    const providers = makeProviders({ agent }); // NO providers.runtime
    const runtime = createRuntime(providers, { manifest: MANIFEST });

    const res = await runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    expect(res.status).toBe(200);
    await streamToString(res.body);
    expect(agentCalls).toBe(1); // the bare agent generated (the prior behaviour)
  });

  it("agentFacetFor returns providers.agent when runtime is absent, and the facet when present", async () => {
    const agent = makeFakeAgent();
    const bare = makeProviders({ agent });
    // Absent → the exact `providers.agent` (no indirection, NFR-001).
    expect(agentFacetFor(bare)).toBe(agent);

    // Present (native runtime wrapping the SAME agent) → requestFacet returns the EXACT agent, so the
    // facet the pipeline reaches is byte-identical to the bare path (the native hot path is unchanged).
    const native = createNativeRuntime(agent);
    const handle = await native.boot({ options: {}, secret: () => undefined });
    const wired = makeProviders({ agent, runtime: { provider: native, handle } });
    expect(agentFacetFor(wired)).toBe(agent);
  });
});
