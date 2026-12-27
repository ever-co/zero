/**
 * @ever-zero/plugin-runtime-flue · test/provider-runtime.test.ts — T026: the full `FlueRuntime` surface.
 *
 * `makeFlueRuntime` returns the REAL 035 `RuntimeProvider` (corrections #2/#3): honest `capabilities`
 *   (request always; sessions/channels/schedules typed not-provided); `boot` yields an `in-process`
 *   `RuntimeHandle`; `attach`/`teardown` are idempotent no-ops (NFR-008); `requestFacet(h)` returns an
 *   `AgentProvider` over the INJECTED in-process engine (one turn / call) and FAILS CLOSED (FR-022)
 *   when the engine is absent; `requiredArtifacts` is present (code-shaped, hand-off only); and the
 *   factory FAILS LOUD when no default agent is injected (never fabricates one). All creds-free +
 *   Flue-free via a stubbed engine + a stub agent. Complements provider-map.test (the facet-only path).
 *
 * RED until the full provider surface is wired (T026).
 */

import { describe, expect, it } from "vitest";

import { makeFlueRuntime } from "../src/provider.js";
import type { FlueInProcessEngine } from "../src/run/in-process.js";
import { isOutputPayload } from "@ever-zero/core";
import type { AgentProvider, Output, Delta, Prompt } from "@ever-zero/core";

/** A minimal stub default agent (the AI-codegen seam the runtime needs injected). */
const STUB_AGENT: AgentProvider = {
  generate(_p: Prompt): Promise<Output> {
    return Promise.reject(new Error("stub agent: generate not used in this test"));
  },
  stream(_p: Prompt): AsyncIterable<Delta> {
    return {
      // eslint-disable-next-line @typescript-eslint/require-await
      async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
        throw new Error("stub agent: stream not used in this test");
      },
    };
  },
};

/** A stubbed single-turn engine: scripted result; counts runs so we can assert "one turn / call". */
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

describe("makeFlueRuntime — the REAL 035 RuntimeProvider surface", () => {
  it("fails LOUD when no default agent is injected (never fabricates one)", () => {
    expect(() => makeFlueRuntime({})).toThrow(/agent/i);
  });

  it("builds with an injected agent and reports honest capabilities (request always)", () => {
    const rt = makeFlueRuntime({ agent: STUB_AGENT });
    expect(rt.capabilities.request).toBe(true);
    expect(rt.capabilities.sessions.provided).toBe(false);
    expect(rt.capabilities.channels.provided).toBe(false);
    expect(rt.capabilities.schedules.provided).toBe(false);
  });

  it("accepts the agent via the boot.agent injection seam too", () => {
    expect(() => makeFlueRuntime({ boot: { agent: STUB_AGENT } })).not.toThrow();
  });

  it("boot yields an in-process RuntimeHandle (the default run mode)", async () => {
    const rt = makeFlueRuntime({ agent: STUB_AGENT });
    const handle = await rt.boot({ options: {}, secret: () => undefined });
    expect(handle.kind).toBe("in-process");
  });

  it("attach + teardown are idempotent (safe to call once or twice; NFR-008)", async () => {
    const rt = makeFlueRuntime({ agent: STUB_AGENT });
    const handle = await rt.boot({ options: {}, secret: () => undefined });
    await expect(rt.attach(handle)).resolves.toBeUndefined();
    await expect(rt.teardown(handle)).resolves.toBeUndefined();
    await expect(rt.teardown(handle)).resolves.toBeUndefined();
  });

  it("requestFacet returns an AgentProvider running ONE in-process turn per generate", async () => {
    let runs = 0;
    const rt = makeFlueRuntime({ agent: STUB_AGENT, engine: stubEngine(() => runs++) });
    const handle = await rt.boot({ options: {}, secret: () => undefined });
    const facet = rt.requestFacet(handle);
    const out = await facet.generate("hi");
    expect(runs).toBe(1);
    expect(isOutputPayload(out)).toBe(true);
  });

  it("requestFacet stays LAZY and FAILS CLOSED on use when the in-process engine is absent (FR-022)", async () => {
    const rt = makeFlueRuntime({ agent: STUB_AGENT });
    const handle = await rt.boot({ options: {}, secret: () => undefined });
    // The kernel's RuntimeRegistry captures the facet at boot, so requestFacet() must NOT throw; the
    // FR-022 fail-closed error fires only on an actual generate() (the lazy facet, eve precedent).
    const facet = rt.requestFacet(handle);
    await expect(facet.generate("hi")).rejects.toThrow(/engine|install|@flue\/runtime/i);
  });

  it("declares requiredArtifacts (code-shaped hand-off to the materialization layer)", () => {
    const rt = makeFlueRuntime({ agent: STUB_AGENT });
    expect(rt.requiredArtifacts).toBeTypeOf("function");
    const manifest = rt.requiredArtifacts!({ name: "runtime:flue" });
    expect(manifest.artifacts.length).toBeGreaterThan(0);
    expect(manifest.artifacts.every((a) => typeof a.path === "string")).toBe(true);
  });
});
