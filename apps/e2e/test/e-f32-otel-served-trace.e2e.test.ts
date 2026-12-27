/**
 * E-F32 · END-TO-END: a served request EMITS the structural OTel trace and the hook RECORDS it.
 * Feature 017-eval-harnesses · §76.2 / FR-018/019/021/022/023 · AS-10/11/12.
 *
 * The runtime's structural `GenerationTrace` (the span tree) and the OTel `record()` surface never
 * met: the runtime never built the spans and never called `record()`; the plugin bridge was an
 * explicit `TODO(M7)` no-op. This test closes the loop with the SAME real wiring `pipeline.e2e.test.ts`
 * uses (real @ever-zero/kernel boot → @ever-zero/runtime conductor → @ever-zero/kit-html projection; only the model +
 * retrieval are mocked) PLUS the OTel contribution wired through the new `onGenerationTrace` seam:
 *
 *   1. `createE2eObservability({ exporterToken: "otel:in-memory" })` builds the OTel hook + the sink;
 *   2. `createRuntime(providers, { onGenerationTrace: obs.onGenerationTrace })` makes the persist stage
 *      build the structural span tree per served request and hand it to the sink;
 *   3. one real `runtime.handle(Request)` serves a page; the sink validates + records the trace.
 *
 * What it proves (creds-free — in-memory exporter + the offline-shaped mock agent):
 *   - exactly ONE trace is recorded for one served request (FR-018);
 *   - the trace is CORRELATED: `isCorrelated(trace) === true` — every span shares the same provenance
 *     triple (intent/dataVersion/seed) and the `agent.generate` span is present (FR-019, NFR-005);
 *   - the trace carries an `agent.generate` span + the agent subtree (AS-11);
 *   - `replayRecipe(trace)` returns the request's provenance triple (the offline replay recipe, NFR-005);
 *   - `signals()` runs on the REAL recorded trace (FR-021) and `anomalies()` is derivable (FR-022);
 *   - ABSENCE_DOES_NOT_BREAK_RENDER: with NO sink wired the SAME request still serves 200 (FR-020).
 */

import { describe, expect, it, vi } from "vitest";

import {
  AgentProviderRef,
  GroundingProviderRef,
  makeOutput,
  makeSourceRef,
  type AgentProvider,
  type GroundingProvider,
  type Output,
  type PlanNode,
  type SourceRef,
  type StandardSchema,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";
import { bootFromPlugins } from "@ever-zero/kernel";
import {
  createRuntime,
  createDefaultCache,
  type Audience,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
} from "@ever-zero/runtime";
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

import { createE2eObservability } from "../src/plugin.js";
import { isCorrelated, correlationIssues } from "../src/otel/spans.js";

const FACT_URI = "datarepo:content/careers/staff-eng.md";
const GROUNDED_TITLE = "Staff Software Engineer";
const GROUNDED_BODY = "Lead our robotics platform team.";

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e-f32", validate: (value: unknown) => ({ value }) },
};

function groundedIr(): PlanNode {
  return {
    type: "Page",
    props: { label: "careers-detail" },
    children: [
      { type: "Heading", props: { title: GROUNDED_TITLE } },
      { type: "Prose", props: { text: GROUNDED_BODY } },
    ],
  };
}

function groundedPlan(): RenderPlan {
  return { ir: groundedIr(), provenance: [{ uri: FACT_URI, kind: "collection" }], links: [] };
}

function makeMockAgent(): AgentProvider {
  const output: Output = makeOutput({ plan: groundedIr(), schema: passthroughSchema });
  return {
    async generate() {
      return output;
    },
    async *stream() {
      yield "<section>" as unknown as never;
      yield groundedPlan() as unknown as never;
    },
  };
}

function makeMockGrounding(): GroundingProvider {
  return {
    async retrieve(): Promise<SourceRef[]> {
      return [makeSourceRef({ id: FACT_URI, uri: FACT_URI, snippet: GROUNDED_BODY })];
    },
  };
}

function makeFixturePlugin(): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e-f32-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent() },
      { ref: GroundingProviderRef, impl: makeMockGrounding() },
    ],
  });
}

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";

function kitHtmlRenderEngine(): RenderEngine {
  return {
    kitVersion: CATALOG_VERSION,
    project(plan: RenderPlan, audience: Audience): Projection {
      const uiPlan: UIPlan = {
        root: nodeFromCore(plan.ir as PlanNode),
        catalogId: CATALOG_ID,
        catalogVersion: CATALOG_VERSION,
      };
      const { html } = renderHtml(uiPlan);
      const contentType =
        audience === "agent-json" ? "application/json; charset=utf-8" : "text/html; charset=utf-8";
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(html));
          controller.close();
        },
      });
      return { body, contentType };
    },
  };
}

function stubTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/careers/:id", parameterized: true }],
};

/** Boot the real kernel + runtime, optionally wiring the OTel structural-trace sink. */
async function bootRuntime(onGenerationTrace?: (t: unknown) => void) {
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [makeFixturePlugin()] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache: createDefaultCache(),
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };
  const runtime = createRuntime(providers, {
    manifest: MANIFEST,
    ...(onGenerationTrace ? { onGenerationTrace: onGenerationTrace as never } : {}),
  });
  return runtime;
}

const URL = "https://acme.local/careers/staff-eng";

describe("E-F32 · served request emits the structural OTel trace → the hook records it (FR-018..023)", () => {
  it("records exactly ONE correlated trace with an agent.generate span; replayRecipe returns the triple", async () => {
    // Wire the OTel hook + the runtime trace sink (the M7 bridge), in-memory exporter (creds-free).
    const obs = createE2eObservability({ exporterToken: "otel:in-memory" });
    expect(obs.otel.configured).toBe(true);

    const runtime = await bootRuntime(obs.onGenerationTrace);

    const res = await runtime.handle(new Request(URL));
    expect(res.status).toBe(200);
    await res.text(); // drain so persist (which emits the structural trace) completes

    // FR-018: exactly one served request → exactly one recorded structural trace.
    const traces = obs.otel.recordedTraces();
    expect(traces).toHaveLength(1);
    const trace = traces[0]!;

    // FR-019 / NFR-005: the trace is CORRELATED — same provenance triple on every span + agent span.
    expect(correlationIssues(trace)).toEqual([]); // an empty issue list is the debuggable proof
    expect(isCorrelated(trace)).toBe(true);

    // AS-11: the `agent.generate` span + the agent subtree are present and correlated within the trace.
    expect(trace.spans.some((s) => s.name === "agent.generate")).toBe(true);
    expect(trace.agent).toBeDefined();
    expect(trace.agent.provider).toBe("offline"); // creds-free offline subtree (0 cost)
    expect(trace.agent.costUsd).toBe(0);

    // The structural span tree carries the fixed pipeline stages (route → cache → ground → agent →
    // project → eval → cache-write on a miss).
    const names = trace.spans.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "route.resolve",
        "cache.lookup",
        "ground.snapshot",
        "agent.generate",
        "project.html",
        "cache.write", // present on a MISS (a hit writes nothing back)
      ]),
    );

    // NFR-005: replayRecipe returns the request's provenance triple (intent/dataVersion/seed).
    const recipe = obs.otel.replayRecipe(trace);
    expect(recipe.dataVersion).toMatch(/^[0-9a-f]{16}$/); // the content-hash data version
    expect(recipe.seed).toBeDefined();
    expect(recipe.intent.name).toBeTruthy();
    // The replay recipe IS the first span's provenance (every span shares it).
    expect(recipe.dataVersion).toBe(trace.spans[0]!.provenance.dataVersion);

    // FR-021/022: signals derive on the REAL recorded trace; anomalies are derivable from them.
    const signals = obs.otel.signals();
    expect(signals).toBeDefined();
    const alerts = obs.otel.anomalies(signals);
    expect(Array.isArray(alerts)).toBe(true);
  });

  it("a SECOND identical request is an L1 hit and STILL emits a recorded trace (hit path, FR-018)", async () => {
    const obs = createE2eObservability({ exporterToken: "otel:in-memory" });
    const runtime = await bootRuntime(obs.onGenerationTrace);

    const first = await runtime.handle(new Request(URL));
    await first.text();
    const second = await runtime.handle(new Request(URL));
    expect(second.headers.get("x-ever-cache")).toBe("l1"); // cached serve
    await second.text();

    // BOTH served requests recorded a trace; the hit's trace shows a hit-exact cache outcome.
    const traces = obs.otel.recordedTraces();
    expect(traces).toHaveLength(2);
    const hitTrace = traces[1]!;
    expect(isCorrelated(hitTrace)).toBe(true);
    expect(hitTrace.spans[0]!.provenance.cache).toBe("hit-exact");
    // A cache hit writes nothing back → no `cache.write` span on the hit trace.
    expect(hitTrace.spans.some((s) => s.name === "cache.write")).toBe(false);
  });

  it("ABSENCE_DOES_NOT_BREAK_RENDER: with NO sink wired the SAME request still serves 200 (FR-020)", async () => {
    const runtime = await bootRuntime(); // no onGenerationTrace
    const res = await runtime.handle(new Request(URL));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(GROUNDED_TITLE);
  });

  it("a THROWING sink never breaks render (the persist stage swallows it, FR-020)", async () => {
    const throwing = vi.fn(() => {
      throw new Error("exporter boom");
    });
    const runtime = await bootRuntime(throwing);
    const res = await runtime.handle(new Request(URL));
    // The render path is unaffected even though the sink throws every time.
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(GROUNDED_BODY);
    expect(throwing).toHaveBeenCalled(); // the sink WAS invoked (and its throw swallowed)
  });
});
