/**
 * END-TO-END: the Ever Zero render pipeline actually RUNS.
 *
 * This is the genuine cross-package integration test the milestone calls for. It wires the REAL
 * packages together and mocks ONLY the externals (the model + the retrieval backend):
 *
 *   @ever-zero/kernel   — boots a tiny in-test EverPlugin that `provides` a MOCK AgentProvider and a
 *                    MOCK GroundingProvider through the real @ever-zero/core capability tokens, and
 *                    resolves them ONCE at boot via the real typed registry (§75.3).
 *   @ever-zero/runtime  — `createRuntime(resolvedProviders)` builds the fixed request conductor
 *                    (Ingress → Resolve → Ground → Cache → Generate → Validate → Project → Persist)
 *                    from the boot-resolved providers; `runtime.handle(Request)` runs it.
 *   @ever-zero/kit-html — lowers the resulting catalog-agnostic IR (a core PlanNode tree) to inert HTML.
 *                    It is used BOTH as the runtime's RenderEngine (so the served body is real
 *                    kit-html output) AND directly (`nodeFromCore` + `renderHtml`) to assert the
 *                    grounded content reaches the HTML surface.
 *
 * NOTHING in the pipeline itself is mocked: the cache, tier selection, faithfulness gate, two-layer
 * caching, promotion loop and projection are the real runtime code. Only the model (AgentProvider)
 * and the retrieval engine (GroundingProvider) — the true externals — return canned values.
 *
 * What it proves:
 *   1. A request flows end-to-end through the fixed pipeline and returns a render plan + 200.
 *   2. The grounded fact (a SourceRef the mock grounding returns) survives the faithfulness gate
 *      and lands in the projected HTML — i.e. generation is grounded, not free-form.
 *   3. DETERMINISM + caching (Constitution Principle 3): a second identical request is an L1 cache
 *      hit served WITHOUT calling the model again, and is byte-identical to the first.
 *   4. kit-html lowers the same IR to HTML containing the expected grounded content.
 */

import { describe, expect, it, vi } from "vitest";

// --- Real @ever-zero/core contracts + constructors (the seam types the runtime imports) ---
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

// --- Real @ever-zero/plugin authoring entry ---
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";

// --- Real @ever-zero/kernel boot path (resolves providers ONCE, §75.3) ---
import { bootFromPlugins } from "@ever-zero/kernel";

// --- Real @ever-zero/runtime: the fixed pipeline conductor ---
import {
  createRuntime,
  createDefaultCache,
  RenderTier,
  type Audience,
  type CacheProvider,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
} from "@ever-zero/runtime";

// --- Real @ever-zero/kit-html: lower the catalog-agnostic IR to inert HTML ---
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

// ---------------------------------------------------------------------------
// The ONE grounded fact the whole test pivots on. The mock grounding "retrieves" it; the mock agent
// renders a plan that cites it; the faithfulness gate keeps it because its provenance URI matches.
// ---------------------------------------------------------------------------

const FACT_URI = "datarepo:content/careers/staff-eng.md";
const GROUNDED_TITLE = "Staff Software Engineer";
const GROUNDED_BODY = "Lead our robotics platform team.";

/**
 * A source the model CITES but grounding never returned — a fabricated provenance. The real
 * faithfulness gate (validate stage, FR-010) must STRIP this ungrounded claim while keeping the
 * grounded one. Capturing the stored plan lets us prove grounding is load-bearing, not decorative.
 */
const HALLUCINATED_URI = "datarepo:content/careers/INVENTED.md";

/** A catalog-agnostic core IR (PlanNode tree) carrying the grounded fact in recognized text props. */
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

/**
 * The structured RenderPlan the runtime normalizes from the agent stream. The runtime's synthesize()
 * treats a yielded object carrying an `ir` field AS the RenderPlan; `provenance` must cite a source
 * that the grounding snapshot contains, or the faithfulness gate strips it (FR-010).
 */
function groundedPlan(): RenderPlan {
  return {
    ir: groundedIr(),
    // The model cites the real grounded fact AND a fabricated one; the faithfulness gate keeps the
    // former and strips the latter (FR-010). We assert that on the stored, post-validation plan.
    provenance: [
      { uri: FACT_URI, kind: "collection" },
      { uri: HALLUCINATED_URI, kind: "collection" },
    ],
    links: [],
  };
}

// A throwaway Standard Schema accepting anything — the core Output payload requires one, but the
// mock model is not what's under test (the real validate stage runs regardless).
const passthroughSchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "e2e-test",
    validate: (value: unknown) => ({ value }),
  },
};

// ---------------------------------------------------------------------------
// MOCK externals — the only mocks. A model and a retrieval backend, nothing else.
// ---------------------------------------------------------------------------

/**
 * A MOCK AgentProvider: returns a canned structured Output / UI-plan IR. No model, no network.
 *  - `generate` returns a real branded core `Output` (probabilistic planning surface).
 *  - `stream` yields the runtime's terminal RenderPlan shape (the `ir`-bearing object synthesize()
 *    normalizes as the plan) — the contract the runtime's Tier-3 synthesis actually consumes.
 * `onGenerate` is the hard lever for the cache-before-model invariant: it MUST NOT fire on a hit.
 */
function makeMockAgent(onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: groundedIr(), schema: passthroughSchema });
  return {
    async generate() {
      onGenerate();
      return output;
    },
    async *stream() {
      onGenerate();
      // Low-TTFB byte delta, then the terminal structured plan (the runtime reads the last item).
      yield "<section>" as unknown as never;
      yield groundedPlan() as unknown as never;
    },
  };
}

/**
 * A MOCK GroundingProvider: `retrieve` returns canned SourceRefs (real branded core `SourceRef`s),
 * pointing at the one grounded fact. No vector DB, no data repo. `onRetrieve` records the query so
 * we can assert the ground stage ran and that both requests grounded identically.
 */
function makeMockGrounding(onRetrieve: (query: string) => void): GroundingProvider {
  return {
    async retrieve(query: string): Promise<SourceRef[]> {
      onRetrieve(query);
      return [
        makeSourceRef({
          id: FACT_URI,
          uri: FACT_URI,
          snippet: GROUNDED_BODY,
        }),
      ];
    },
  };
}

// ---------------------------------------------------------------------------
// The in-test EverPlugin: provides the two mock externals via the REAL @ever-zero/core tokens. The kernel
// loads it and resolves the winners once at boot (first/bail over `provides`, §32/§75.3).
// ---------------------------------------------------------------------------

function makeE2ePlugin(
  onGenerate: () => void,
  onRetrieve: (q: string) => void,
): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-pipeline-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: makeMockGrounding(onRetrieve) },
    ],
  });
}

// ---------------------------------------------------------------------------
// A kit-html-backed RenderEngine for the runtime's project stage. The runtime's RenderEngine seam is
// `{ kitVersion, project(plan, audience) }`; we satisfy it by lowering the plan's core IR to real
// kit-html HTML. So the body the pipeline serves IS genuine kit-html output (not a stub).
// ---------------------------------------------------------------------------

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
        audience === "agent-json"
          ? "application/json; charset=utf-8"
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

/** A transformer stub — referenced on the Tier-3 novel-code path only; not exercised here. */
function stubTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

/**
 * Wrap a real CacheProvider to capture the plans it is asked to STORE. The runtime writes the
 * post-validation plan at persist, so the captured plan reflects what the faithfulness gate let
 * through — the observable proof that grounding gates the output.
 */
function capturingCache(inner: CacheProvider): { cache: CacheProvider; stored: RenderPlan[] } {
  const stored: RenderPlan[] = [];
  const cache: CacheProvider = {
    ...inner,
    getExact: (k) => inner.getExact(k),
    setExact: (k, plan, opts) => {
      stored.push(plan);
      return inner.setExact(k, plan, opts);
    },
    removeExact: (k) => inner.removeExact(k),
    invalidateTags: (tags) => inner.invalidateTags(tags),
    clearAll: () => inner.clearAll(),
  };
  return { cache, stored };
}

// ---------------------------------------------------------------------------
// Boot the kernel, resolve the providers, and assemble the runtime's ResolvedProviders bundle. This
// is the real boot → resolve → createRuntime wiring, run once per test.
// ---------------------------------------------------------------------------

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/careers/:id", parameterized: true }],
};

async function bootRuntime() {
  const onGenerate = vi.fn();
  const onRetrieve = vi.fn();

  // Authored with @ever-zero/plugin's EverPlugin (so `provides` is type-checked against the real tokens).
  const plugin = makeE2ePlugin(onGenerate, onRetrieve);

  // Real kernel boot: load the plugin, run the typed lifecycle, resolve providers ONCE (§75.3).
  // No selection: the two refs are unselected, so each binds its sole provider directly (§32).
  // @ever-zero/kernel mirrors the EverPlugin/LifecycleHooks contract in its own module ("mirror the
  // contracts so siblings line up", kernel/src/index.ts); the two structurally-identical copies do
  // not unify nominally across the package boundary, so we bridge the array type at the call site.
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );

  // Resolve the boot-decided winners by their typed @ever-zero/core tokens (never a vendor name). The
  // kernel registry's ProviderRef phantom encoding differs from @ever-zero/core's, so we annotate the
  // resolved capability type (the seam alignment noted in runtime/src/providers.ts TODO(M0)).
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;

  // The runtime owns the cache (a real in-memory unstorage-backed CacheProvider, wrapped to capture
  // stored plans); render is the kit-html engine; transformer is the Tier-3 stub. Agent + grounding
  // came from the kernel.
  const { cache, stored } = capturingCache(createDefaultCache());
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache,
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };

  const runtime = createRuntime(providers, { manifest: MANIFEST });
  return { runtime, onGenerate, onRetrieve, stored };
}

/** Drain a Response body to a string. */
async function bodyText(res: Response): Promise<string> {
  return res.text();
}

// ---------------------------------------------------------------------------
// The end-to-end exercises.
// ---------------------------------------------------------------------------

describe("Ever Zero render pipeline — real kernel + runtime + kit-html, mocked externals", () => {
  const URL = "https://acme.local/careers/staff-eng";

  it("runs a request end-to-end (ground → tier-select → generate/project) and returns a render plan", async () => {
    const { runtime, onGenerate, onRetrieve, stored } = await bootRuntime();

    // Capture the replayable trace to prove grounding genuinely ran and fed the cache key.
    const traces: { dataVersion: string; sources: string[] }[] = [];
    runtime.hooks.hook("trace:written", (t) => {
      traces.push({
        dataVersion: t.dataVersion,
        sources: t.groundingSnapshot.sources.map((s) => s.uri),
      });
    });

    const res = await runtime.handle(new Request(URL));

    // The pipeline produced a served response (a render plan lowered to a surface), not an error.
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();

    // It flowed through GROUND (the mock grounding was queried with the route + filters)…
    expect(onRetrieve).toHaveBeenCalledTimes(1);
    expect(onRetrieve.mock.calls[0]![0]).toContain("/careers/staff-eng");

    // …through TIER SELECT + GENERATE on the cold miss: the cheapest viable tier is Tier-3 synthesis
    // (no distilled template yet), and the model was called EXACTLY once (the one model call, §7).
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    expect(res.headers.get("x-ever-cache")).toBe("miss");
    expect(onGenerate).toHaveBeenCalledTimes(1);

    // …and through PROJECT: the served body is real kit-html, carrying the GROUNDED fact.
    const html = await bodyText(res);
    expect(html).toContain("data-ever-root");
    expect(html).toContain(GROUNDED_TITLE);
    expect(html).toContain(GROUNDED_BODY);
    // Inert by construction (no executable generated script; never an iframe).
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");

    // GROUNDING IS LOAD-BEARING (Principle 5): the trace records the grounding snapshot the ground
    // stage retrieved, and the dataVersion (the cache truth) is the content hash OVER those sources.
    expect(traces).toHaveLength(1);
    expect(traces[0]!.sources).toEqual([FACT_URI]);
    expect(traces[0]!.dataVersion).toMatch(/^[0-9a-f]{16}$/);

    // THE FAITHFULNESS GATE RAN: the model cited two sources but only the grounded one survived into
    // the stored (post-validation) plan; the fabricated citation was stripped (omit-or-defer, FR-010).
    // NOTE: cross-audience reuse (FR-025) fans the miss-path fill out to the sibling-audience keys, so
    // more than one cache entry may be written — but EVERY stored entry is the SAME post-validation
    // plan (the gate ran once on the one generation), so the faithfulness assertion holds for all.
    expect(stored.length).toBeGreaterThanOrEqual(1);
    for (const plan of stored) {
      const storedProvenance = plan.provenance.map((p) => p.uri);
      expect(storedProvenance).toContain(FACT_URI);
      expect(storedProvenance).not.toContain(HALLUCINATED_URI);
    }
  });

  it("is DETERMINISTIC + cached: a second identical request is an L1 hit served WITHOUT the model (Principle 3)", async () => {
    const { runtime, onGenerate, onRetrieve } = await bootRuntime();

    // First request: cold miss → one model call → cache fill.
    const first = await runtime.handle(new Request(URL));
    const firstHtml = await bodyText(first); // drain so persist's cache write completes
    expect(first.headers.get("x-ever-cache")).toBe("miss");
    expect(onGenerate).toHaveBeenCalledTimes(1);

    // Second identical request: an exact (L1) cache hit, promoted to Tier-1 (the 3→1 promotion).
    const second = await runtime.handle(new Request(URL));
    const secondHtml = await bodyText(second);

    expect(second.status).toBe(200);
    expect(second.headers.get("x-ever-cache")).toBe("l1");
    expect(second.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen));

    // INVARIANT (Constitution Principle 4): NO model call occurs on a hit. The model count is still 1.
    expect(onGenerate).toHaveBeenCalledTimes(1);

    // Grounding was still computed both times (it feeds the cache key) — same query, same data.
    expect(onRetrieve).toHaveBeenCalledTimes(2);
    expect(onRetrieve.mock.calls[0]![0]).toBe(onRetrieve.mock.calls[1]![0]);

    // DETERMINISM: the cached plan, re-projected, is byte-identical to the freshly generated one.
    expect(secondHtml).toBe(firstHtml);
    expect(secondHtml).toContain(GROUNDED_TITLE);
  });

  it("kit-html lowers the same IR to HTML containing the grounded content (direct lowering)", () => {
    // The catalog-agnostic core IR the agent emitted, lowered through the REAL kit-html bridge +
    // renderer — the same path the runtime's render engine takes, asserted in isolation.
    const uiPlan: UIPlan = {
      root: nodeFromCore(groundedIr()),
      catalogId: CATALOG_ID,
      catalogVersion: CATALOG_VERSION,
    };

    const { html, hydrate } = renderHtml(uiPlan);

    // The grounded fact reaches the HTML surface as escaped, inert content.
    expect(html).toContain(GROUNDED_TITLE);
    expect(html).toContain(GROUNDED_BODY);
    expect(html).toContain('data-catalog="ever.kit-html.default"');
    // Pure content plan ⇒ nothing to hydrate, and never an iframe.
    expect(hydrate).toHaveLength(0);
    expect(html).not.toContain("<iframe");

    // Deterministic for fixed input (golden determinism, NFR-001).
    expect(renderHtml(uiPlan).html).toBe(html);
  });
});
