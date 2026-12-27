/**
 * END-TO-END: cross-audience generation reuse (003-runtime-lifecycle §55 / FR-025).
 *
 * Boots the REAL kernel + runtime + kit-html (mocking ONLY the model + retrieval, exactly like
 * pipeline.e2e.test.ts) and proves the FR-025 economics through the whole flow: a `human-html` GET
 * pays ONE generation, and the miss-path persist fans the cache fill out to the sibling audiences, so
 * an equivalent `agent-json` request for the same intent + dataVersion is an instant L1 hit served
 * WITHOUT a second model call — projected to its own surface from the same generation.
 *
 * Creds-free: the deterministic mock agent + mock grounding cover it (no model key needed).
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
  storageKeyFor,
  DEFAULT_POLICY,
  RenderTier,
  type Audience,
  type CacheKey,
  type CacheProvider,
  type Intent,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
} from "@ever-zero/runtime";
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

const FACT_URI = "datarepo:content/careers/staff-eng.md";
const GROUNDED_TITLE = "Staff Software Engineer";
const GROUNDED_BODY = "Lead our robotics platform team.";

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
  return {
    ir: groundedIr(),
    provenance: [{ uri: FACT_URI, kind: "collection" }],
    links: [],
  };
}

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-test", validate: (value: unknown) => ({ value }) },
};

function makeMockAgent(onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: groundedIr(), schema: passthroughSchema });
  return {
    async generate() {
      onGenerate();
      return output;
    },
    async *stream() {
      onGenerate();
      yield "<section>" as unknown as never;
      yield groundedPlan() as unknown as never;
    },
  };
}

function makeMockGrounding(onRetrieve: (query: string) => void): GroundingProvider {
  return {
    async retrieve(query: string): Promise<SourceRef[]> {
      onRetrieve(query);
      return [makeSourceRef({ id: FACT_URI, uri: FACT_URI, snippet: GROUNDED_BODY })];
    },
  };
}

function makeE2ePlugin(onGenerate: () => void, onRetrieve: (q: string) => void): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-cross-audience-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: makeMockGrounding(onRetrieve) },
    ],
  });
}

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";

/** A kit-html-backed RenderEngine: the served body is REAL kit-html, per-audience content type. */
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
        audience === "agent-json"
          ? "application/json; charset=utf-8"
          : audience === "agent-md"
            ? "text/markdown; charset=utf-8"
            : "text/html; charset=utf-8";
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

/** Wrap a CacheProvider so the test can AWAIT the sibling audience's L1 fan-out write (no sleeps). */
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

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/careers/:id", parameterized: true }],
};

/** The composite key a header-less GET for `audience` at the test route resolves to (mirrors Resolve). */
function careersKey(audience: Audience, dataVersion: string): CacheKey {
  const intent: Intent = { collection: "careers", locale: "en-US" };
  return {
    route: "/careers/staff-eng",
    resolvedIntent: intent,
    audience,
    visitorClass: { locale: "en-US", role: "anon" },
    dataVersion,
    modelVersion: "0",
    kitVersion: CATALOG_VERSION,
  };
}

async function bootRuntime(cache: CacheProvider) {
  const onGenerate = vi.fn();
  const onRetrieve = vi.fn();
  const plugin = makeE2ePlugin(onGenerate, onRetrieve);
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache,
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };
  const runtime = createRuntime(providers, { manifest: MANIFEST });
  return { runtime, onGenerate, onRetrieve };
}

describe("E2E cross-audience reuse — one generation, many surfaces (FR-025)", () => {
  const URL = "https://acme.local/careers/staff-eng";

  it("a human GET pays once; the equivalent agent request is an L1 hit with NO second model call", async () => {
    const { cache, keyWritten } = awaitableCache(createDefaultCache());
    const { runtime, onGenerate } = await bootRuntime(cache);

    let dataVersion = "";
    runtime.hooks.hook("trace:written", (t) => {
      if (!dataVersion) dataVersion = t.dataVersion;
    });

    // 1) Human GET — a cold miss → the ONE model call → cache fill (+ sibling fan-out).
    const human = await runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    const humanHtml = await human.text();
    expect(human.status).toBe(200);
    expect(human.headers.get("x-ever-cache")).toBe("miss");
    expect(human.headers.get("content-type")).toContain("text/html");
    expect(humanHtml).toContain(GROUNDED_TITLE);
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(dataVersion).not.toBe("");

    // 2) Await the REAL fan-out of the agent-json sibling key (off the hot path).
    await keyWritten(storageKeyFor(careersKey("agent-json", dataVersion), DEFAULT_POLICY));

    // 3) The agent request for the SAME intent+dataVersion is an instant L1 hit — NO second model call.
    const callsBefore = onGenerate.mock.calls.length;
    const agent = await runtime.handle(new Request(URL, { headers: { accept: "application/json" } }));
    const agentBody = await agent.text();

    expect(agent.status).toBe(200);
    expect(agent.headers.get("x-ever-cache")).toBe("l1");
    expect(agent.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen)); // the 3→1 promotion
    expect(agent.headers.get("content-type")).toContain("application/json");
    // The agent surface still carries the grounded content (same generation, projected per audience).
    expect(agentBody).toContain(GROUNDED_TITLE);
    // INVARIANT (Constitution P4): the agent hit made NO AgentProvider call — reuse, not regenerate.
    expect(onGenerate.mock.calls.length).toBe(callsBefore);
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });
});
