/**
 * T031 — the in-process run on a render cache MISS: the active runtime serves the request-path facet.
 *
 * Proves that `@ever-zero/runtime`'s EXISTING miss-path machinery (`agentFacetFor`, which obtains the facet
 * from `providers.runtime.provider.requestFacet(handle)` when an active runtime is present) serves the
 * FlueRuntime's facet — with NO `@ever-zero/runtime` behavior change (it already consumes the active
 * runtime's facet). The Output the facet produces stays `Untrusted` until the §58 policy gate clears it
 * (FR-011/FR-012; P6). Creds-free + Flue-free: the in-process engine is the stubbed single-turn engine.
 *
 * RED first (TDD): the assertions exercise the wired facet end-to-end through the real `agentFacetFor`.
 */

import { describe, expect, it } from "vitest";
import { agentFacetFor } from "@ever-zero/runtime";
import type { ResolvedProviders } from "@ever-zero/runtime";
import { isOutputPayload, unwrap, type AgentProvider, type Output } from "@ever-zero/core";
import { makeFlueRuntime, type FlueRuntimeContext } from "../src/provider.js";
import type { FlueInProcessEngine } from "../src/run/in-process.js";
import { makeOfflineAgent } from "./fixtures/flue-fakes.js";

/** A stubbed single-turn Flue engine (creds-free, Flue-free): one turn per call. */
function stubEngine(onRun?: () => void): FlueInProcessEngine {
  return {
    runOnce(_input: unknown): Promise<unknown> {
      onRun?.();
      return Promise.resolve({ type: "done", output: { text: "ok" } });
    },
    streamOnce(_input: unknown): AsyncIterable<unknown> {
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "done", output: { text: "ok" } };
        },
      };
    },
  };
}

/** Build a FlueRuntime with the default agent + engine injected (the kernel injection seam). */
function flueRuntime(ctx: Partial<FlueRuntimeContext> = {}) {
  const full: FlueRuntimeContext = {
    agent: ctx.agent ?? makeOfflineAgent(),
    engine: ctx.engine ?? stubEngine(),
  };
  return makeFlueRuntime(full);
}

/** Minimal ResolvedProviders carrying ONLY the active runtime (the rest is irrelevant to agentFacetFor). */
function providersWithRuntime(runtime: ReturnType<typeof flueRuntime>): ResolvedProviders {
  const bareAgent: AgentProvider = makeOfflineAgent();
  const handle = { kind: "in-process" as const };
  // agentFacetFor only reads `agent` (the bare fallback) + `runtime`; cast the partial bundle.
  return {
    agent: bareAgent,
    runtime: { provider: runtime, handle },
  } as unknown as ResolvedProviders;
}

describe("miss-path — agentFacetFor obtains the facet FROM the active Flue runtime (FR-003)", () => {
  it("returns the FlueRuntime's request-path facet (NOT the bare agent) when a runtime is active", async () => {
    let engineRuns = 0;
    const runtime = flueRuntime({ engine: stubEngine(() => engineRuns++) });
    const providers = providersWithRuntime(runtime);

    const facet = agentFacetFor(providers);
    // The facet is the Flue in-process facet: a generate drives ONE engine turn (proving provenance).
    const out = await facet.generate("render this");
    expect(engineRuns).toBe(1);
    expect(isOutputPayload(out)).toBe(true);
  });

  it("the bare agent is used when NO active runtime is present (byte-identical fallback; NFR-001)", async () => {
    const bareAgent = makeOfflineAgent();
    const providers = { agent: bareAgent } as unknown as ResolvedProviders;
    const facet = agentFacetFor(providers);
    // With no runtime, agentFacetFor returns the EXACT bare agent (the prior behavior, unchanged).
    expect(facet).toBe(bareAgent);
  });
});

describe("miss-path — the render Output stays Untrusted until the policy gate (P6/FR-014)", () => {
  it("the facet's Output is the born-Untrusted Output payload (cleared by §58 later, not here)", async () => {
    const runtime = flueRuntime();
    const facet = agentFacetFor(providersWithRuntime(runtime));
    const out: Output = await facet.generate("render this");
    // The runtime mints NO trust — the Output crosses the trust boundary via `unwrap` (the type-level
    // brand requires it). The unwrapped payload is a well-formed OutputPayload (a typed plan).
    const payload = unwrap(out);
    expect(isOutputPayload(payload)).toBe(true);
    // The facet returns the brand directly (the static type is Untrusted<OutputPayload>) — the runtime
    // never calls a trust-clearing path, so the Output is still Untrusted at the miss-path boundary.
    expect(isOutputPayload(out)).toBe(true);
  });
});
