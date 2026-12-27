/**
 * @ever-zero/plugin-runtime-eve · test/error-branches.test.ts — the ERROR + degradation branches of the
 * request facet, the config parser, and the runtime lifecycle that the happy-path suites do not reach.
 * Every branch is driven by an INJECTED creds-free fake (a scripted eve/client whose stream omits a
 * terminal, aborts mid-stream, or carries an unrecognizable plan; a runtime not yet booted) — no real
 * `eve`, no network, no model. Each asserts the typed wrap / honest fail / safe degradation:
 *
 *   request-facet (U5):
 *     - a terminal event with NO recognizable plan → `planOf` degrades to a minimal empty `fragment`
 *       (still a typed plan; the `final` contract holds), reading neither `data.plan` nor `.output.plan`;
 *     - a stream that ends with NO terminal event → `generate()` throws a typed "no terminal result"
 *       error (the §75.3 honest-fail; never a fabricated final), AND `stream()` emits no `final`;
 *     - an abort that fires MID-stream (not pre-aborted) → the stream stops with NO final (C1).
 *
 *   config (U2):
 *     - `commit_generated` that is not a boolean → `EveConfigError` (typed, actionable);
 *     - an `eveVersion` that is blank/whitespace → `EveConfigError` (a pin must be a real version).
 *
 *   runtime (U7):
 *     - `requestFacet().generate()` BEFORE `boot()` → fail LOUD ("has not booted"), never a fake client;
 *     - the same for the `run`/`stream` aliases and the `sessions` facet (all resolve the client lazily);
 *     - after boot, `sessions.openSession`/`resumeSession` open a real (fake) session whose per-turn
 *       facet drives ONE Untrusted turn.
 */

import { describe, expect, it } from "vitest";

import { isFinal, type Delta, type Output } from "@ever-zero/core";

import { createEveRequestFacet } from "../src/request-facet.js";
import { parseEveConfig, EveConfigError } from "../src/config.js";
import { createEveRuntime } from "../src/runtime.js";
import { createFakeEveClient, fakeSecret, fakeEveOptions } from "./fixtures/eve.js";
import type { EveClientApi, EveClientOptions, EveEvent } from "../src/service/eve-client.js";
import type { RuntimeCtx } from "@ever-zero/core";

async function collect(stream: AsyncIterable<Delta>): Promise<Delta[]> {
  const out: Delta[] = [];
  for await (const d of stream) out.push(d);
  return out;
}

// ---------------------------------------------------------------------------
// request-facet error/degradation branches.
// ---------------------------------------------------------------------------

describe("request-facet — planOf degradation + honest no-terminal fail (U5)", () => {
  it("a terminal event with NO recognizable plan degrades to a minimal empty fragment", async () => {
    // `result` carries neither `data.plan` nor `data.output.plan` that is a valid PlanNode (its `plan`
    // is a string, not an object with `type`+`props`), so `planOf` falls through to the empty fragment.
    const events: readonly EveEvent[] = [
      { type: "result", data: { plan: "not-a-plan-node", output: { plan: 42 } } },
    ];
    const client = createFakeEveClient({ events });
    const facet = createEveRequestFacet(() => client);
    const out = await facet.generate({ intent: "x" });
    expect(out.plan.type).toBe("fragment");
    expect(out.plan.props).toEqual({});
    expect(out.plan.children).toEqual([]);
  });

  it("reads data.output.plan when the top-level data.plan is absent (the wrapped-result branch)", async () => {
    const events: readonly EveEvent[] = [
      { type: "result", data: { output: { plan: { type: "panel", props: { ok: true }, children: [] } } } },
    ];
    const client = createFakeEveClient({ events });
    const facet = createEveRequestFacet(() => client);
    const out = await facet.generate({ intent: "x" });
    expect(out.plan.type).toBe("panel");
    expect((out.plan.props as { ok?: boolean }).ok).toBe(true);
  });

  it("generate() throws a typed 'no terminal result' when the stream ends with no terminal event", async () => {
    // Only partials + a tool-call, NO result/turn-complete/final — the turn produced no Output.
    const events: readonly EveEvent[] = [
      { type: "partial", data: { patch: { plan: { type: "fragment", props: {} } } } },
      { type: "tool-call", data: { name: "search" } },
    ];
    const client = createFakeEveClient({ events });
    const facet = createEveRequestFacet(() => client);
    await expect(facet.generate({ intent: "x" })).rejects.toThrow(/no terminal result|turn was aborted/i);
  });

  it("stream() emits NO final when the stream ends with no terminal event (degrades, no fake final)", async () => {
    const events: readonly EveEvent[] = [
      { type: "partial", data: { patch: { plan: { type: "fragment", props: {} } } } },
    ];
    const client = createFakeEveClient({ events });
    const facet = createEveRequestFacet(() => client);
    const deltas = await collect(facet.stream({ intent: "x" }));
    expect(deltas.filter(isFinal)).toHaveLength(0);
    // The partial WAS surfaced — the path ran, it simply never reached a terminal.
    expect(deltas.length).toBeGreaterThan(0);
  });

  it("an abort that fires MID-stream stops the turn with no final (C1, not pre-aborted)", async () => {
    const controller = new AbortController();
    // A client whose stream aborts the controller after the FIRST event, then keeps yielding — the
    // facet's per-event `signal?.aborted` check must stop it before any terminal `final`.
    const client: EveClientApi = {
      async createSession() {
        return {
          id: "mid-abort",
          async *stream() {
            yield { type: "partial", data: { patch: { plan: { type: "fragment", props: {} } } } } as EveEvent;
            controller.abort();
            yield { type: "result", data: { plan: { type: "page", props: {}, children: [] } } } as EveEvent;
          },
        };
      },
      async health() {
        return { ok: true };
      },
    };
    const facet = createEveRequestFacet(() => client);
    const deltas = await collect(facet.stream({ intent: "x" }, { signal: controller.signal }));
    // The terminal result rode AFTER the abort, so it must NOT be surfaced as a final (C1).
    expect(deltas.filter(isFinal)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// config parser error branches (typed EveConfigError; FR-008).
// ---------------------------------------------------------------------------

describe("config — typed validation errors (EveConfigError; FR-008)", () => {
  it("rejects a non-boolean commit_generated", () => {
    expect(() => parseEveConfig({ commit_generated: "yes" })).toThrow(EveConfigError);
    expect(() => parseEveConfig({ commit_generated: 1 })).toThrow(/commit_generated must be a boolean/i);
  });

  it("accepts an ABSENT commit_generated (defaults to false) and an explicit boolean", () => {
    expect(parseEveConfig({}).commitGenerated).toBe(false);
    expect(parseEveConfig({ commit_generated: true }).commitGenerated).toBe(true);
  });

  it("rejects a blank/whitespace eveVersion (a pin must be a real version)", () => {
    expect(() => parseEveConfig({ eveVersion: "   " })).toThrow(EveConfigError);
    expect(() => parseEveConfig({ eveVersion: "" })).toThrow(/eveVersion must be a non-empty/i);
  });
});

// ---------------------------------------------------------------------------
// runtime lifecycle: request-before-boot fails loud; sessions resolve the client lazily.
// ---------------------------------------------------------------------------

/** A creds-free RuntimeCtx that injects a fake client + a no-op spawn (offline). */
function bootCtx(client: EveClientApi): RuntimeCtx {
  return {
    options: {
      ...fakeEveOptions,
      mode: "attach", // attach spawns nothing — no child process in this test
      makeClient: (_o: EveClientOptions) => client,
      readiness: { maxAttempts: 1, intervalMs: 0 },
    },
    secret: fakeSecret(),
  };
}

describe("runtime — request before boot fails LOUD (no fabricated client; §75.3)", () => {
  it("requestFacet().generate() before boot throws 'has not booted'", async () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    const facet = runtime.requestFacet({ kind: "service", baseUrl: "http://x/eve/v1" });
    await expect(facet.generate("hi")).rejects.toThrow(/has not booted/i);
  });

  it("the run() alias before boot throws 'has not booted'", async () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    await expect(runtime.run("hi")).rejects.toThrow(/has not booted/i);
  });

  it("the sessions facet before boot throws 'has not booted' (resolves the client lazily)", async () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    await expect(
      runtime.sessions.openSession({ kind: "service", baseUrl: "http://x/eve/v1" }, "s1"),
    ).rejects.toThrow(/has not booted/i);
  });
});

describe("runtime — sessions facet after boot drives a real (fake) session turn", () => {
  it("openSession opens a durable Eve session whose per-turn facet yields an Untrusted Output", async () => {
    const client = createFakeEveClient();
    const runtime = createEveRuntime(bootCtx(client));
    const handle = await runtime.boot(bootCtx(client));

    const session = await runtime.sessions.openSession(handle, "conv-1");
    expect(session.durable).toBe(true);
    expect(typeof session.facet.generate).toBe("function");
    const out: Output = await session.facet.generate("render");
    expect(out.plan).toBeDefined();
  });

  it("resumeSession resumes by id and its facet drives ONE turn", async () => {
    const client = createFakeEveClient();
    const runtime = createEveRuntime(bootCtx(client));
    const handle = await runtime.boot(bootCtx(client));

    const session = await runtime.sessions.resumeSession(handle, "conv-2");
    expect(session.id).toBeDefined();
    const out = await session.facet.generate("render");
    expect(out.plan).toBeDefined();
    // closeSession is a well-defined no-op (durable sessions persist on the Eve side).
    await expect(runtime.sessions.closeSession(session)).resolves.toBeUndefined();
  });

  it("reloadDirective is 'redeploy-required' under attach (the runtime does not own the lifecycle)", () => {
    const client = createFakeEveClient();
    const runtime = createEveRuntime(bootCtx(client));
    const directive = runtime.reloadDirective();
    expect(directive.kind).toBe("redeploy-required");
    expect(directive.detail).toMatch(/redeploy/i);
  });
});
