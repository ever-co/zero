/**
 * @ever-zero/plugin-runtime-flue · test/lazy-facet.test.ts — the LAZY request facet (the end-to-end wiring).
 *
 * The kernel's `RuntimeRegistry` captures the facet by calling `requestFacet()` at BOOT (kernel
 * `registry/runtime-registry.ts`), so `requestFacet()` MUST NOT throw when no in-process engine is
 * injected — mirroring @ever-zero/plugin-runtime-eve's lazy `createEveRequestFacet` thunk. The FR-022
 * fail-closed error fires ONLY on an actual `generate()`/`stream()`. With an engine injected, one
 * in-process turn serves the request exactly as before (additive). Creds-free + Flue-free.
 *
 * Regression witness for the boot-crash class the audit surfaced: an eager-throwing `requestFacet`
 * crashed a real `runtime: flue` boot at registry construction when no engine was pre-injected.
 */

import { describe, expect, it } from "vitest";

import { makeFlueRuntime } from "../src/provider.js";
import type { FlueInProcessEngine } from "../src/run/in-process.js";
import { makeOfflineAgent } from "./fixtures/flue-fakes.js";

const HANDLE = { kind: "in-process" as const };

/** A deterministic single-turn engine (the seam a host wires behind `@flue/runtime`). */
function stubEngine(onRun?: () => void): FlueInProcessEngine {
  return {
    runOnce(): Promise<unknown> {
      onRun?.();
      return Promise.resolve({ type: "done", output: { text: "Staff Software Engineer" } });
    },
    streamOnce(): AsyncIterable<unknown> {
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "done", output: { text: "Staff Software Engineer" } };
        },
      };
    },
  };
}

describe("the lazy request facet — boot-safe, fail-closed only on use (FR-011/FR-022)", () => {
  it("requestFacet() does NOT throw when no engine is injected (RuntimeRegistry captures it at boot)", () => {
    const rt = makeFlueRuntime({ agent: makeOfflineAgent() }); // no engine
    expect(() => rt.requestFacet(HANDLE)).not.toThrow();
  });

  it("generate() on the no-engine facet fails LOUD (the FR-022 error), never a fabricated turn", async () => {
    const rt = makeFlueRuntime({ agent: makeOfflineAgent() });
    const facet = rt.requestFacet(HANDLE);
    await expect(facet.generate({ intent: "x" })).rejects.toThrow(
      /in-process Flue engine is not available|@flue\/runtime/i,
    );
  });

  it("stream() on the no-engine facet fails LOUD only when ITERATED (not when .stream() is called)", async () => {
    const rt = makeFlueRuntime({ agent: makeOfflineAgent() });
    const facet = rt.requestFacet(HANDLE);
    const iterable = facet.stream({ intent: "x" }); // constructing the iterable must NOT throw
    await expect(
      (async () => {
        for await (const _ of iterable) void _;
      })(),
    ).rejects.toThrow(/in-process Flue engine is not available/i);
  });

  it("with an engine injected, requestFacet().generate() serves exactly one in-process turn", async () => {
    let runs = 0;
    const rt = makeFlueRuntime({ agent: makeOfflineAgent(), engine: stubEngine(() => runs++) });
    const out = await rt.requestFacet(HANDLE).generate({ intent: "render" });
    expect(runs).toBe(1);
    expect(out).toBeDefined();
  });
});
