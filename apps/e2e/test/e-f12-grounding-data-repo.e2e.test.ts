/**
 * E-F12 · WHOLE-FLOW e2e: the DEFAULT data-repo GroundingProvider grounds a served render.
 *
 * `pipeline.e2e.test.ts` proves the render pipeline end-to-end but grounds it with an in-test MOCK
 * GroundingProvider (canned SourceRefs). 002 FR-009 / Acceptance #5 require the framework to ship a
 * DEFAULT retriever over the data repo so grounding works with NO external backend — and FR-007 /
 * Acceptance #4 want grounding exercised end-to-end. This leg closes both: it swaps the mock for the
 * REAL `@ever-zero/plugin-grounding-data-repo` provider reading a REAL on-disk data repo, boots the kernel,
 * runs `createRuntime().handle(Request)`, and asserts the served response was grounded by THIS
 * provider — its `datarepo:` SourceRefs fed the grounding snapshot + cache key, and its grounded fact
 * survived the faithfulness gate into the served HTML.
 *
 * Everything but the model is REAL: the kernel boot + provider resolution (`bootFromPlugins`), the
 * runtime pipeline (ground → tier-select → generate → validate → project → persist), the kit-html
 * render engine, and the grounding provider reading actual files over `node:fs`. Only the
 * AgentProvider is a deterministic in-test stub (no model key) — creds-free.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// --- Real @ever-zero/core contracts + constructors ---
import {
  AgentProviderRef,
  GroundingProviderRef,
  makeOutput,
  type AgentProvider,
  type GroundingProvider,
  type Output,
  type PlanNode,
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

// --- THE SUBJECT: the REAL default data-repo GroundingProvider ---
import { localDataRepoGrounding } from "@ever-zero/plugin-grounding-data-repo";

// ---------------------------------------------------------------------------
// The ONE grounded fact, authored as a REAL file in a REAL data repo on disk. The data-repo grounding
// provider reads it; the deterministic agent renders a plan that cites the SAME `datarepo:` URI the
// provider returns; the faithfulness gate keeps it because its provenance matches.
// ---------------------------------------------------------------------------

const COLLECTION = "careers";
const RECORD_ID = "staff-eng";
/** The repo-relative path + the `datarepo:` URI the provider derives for this fact. */
const FACT_REPO_PATH = `content/${COLLECTION}/${RECORD_ID}.md`;
const FACT_URI = `datarepo:${FACT_REPO_PATH}`;
const GROUNDED_TITLE = "Staff Software Engineer";
const GROUNDED_BODY = "Lead our robotics platform team.";

/** A source the model CITES but the provider never returned — the faithfulness gate MUST strip it. */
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

/** The structured RenderPlan the runtime normalizes from the agent stream, citing the real fact. */
function groundedPlan(): RenderPlan {
  return {
    ir: groundedIr(),
    provenance: [
      { uri: FACT_URI, kind: "collection" },
      { uri: HALLUCINATED_URI, kind: "collection" },
    ],
    links: [],
  };
}

// A throwaway Standard Schema accepting anything (the real validate stage runs regardless).
const passthroughSchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "e2e-test",
    validate: (value: unknown) => ({ value }),
  },
};

// ---------------------------------------------------------------------------
// The ONLY mock: a deterministic AgentProvider (no model, no network). Grounding is REAL.
// ---------------------------------------------------------------------------

function makeStubAgent(onGenerate: () => void): AgentProvider {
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

// ---------------------------------------------------------------------------
// The in-test EverPlugin: provides the deterministic agent + the REAL data-repo grounding provider
// (rooted at the on-disk tmp repo) via the REAL @ever-zero/core tokens. The kernel resolves the winners
// once at boot (first/bail over `provides`, §32/§75.3).
// ---------------------------------------------------------------------------

function makeE2ePlugin(repoRoot: string, onGenerate: () => void): EverPlugin {
  // The REAL default provider, reading the actual repo on disk. We spy on `retrieve` to PROVE this
  // provider (not a fixture) grounded the request, without altering its behavior.
  const real = localDataRepoGrounding({ root: repoRoot });
  const retrieveSpy = vi.fn(real.retrieve.bind(real));
  const grounding: GroundingProvider = { retrieve: retrieveSpy as GroundingProvider["retrieve"] };

  const plugin = definePlugin({
    name: "@ever-zero/e2e-grounding-data-repo-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeStubAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: grounding },
    ],
  });
  return Object.assign(plugin, { retrieveSpy }) as EverPlugin & { retrieveSpy: typeof retrieveSpy };
}

// ---------------------------------------------------------------------------
// A kit-html-backed RenderEngine (the runtime's project stage). Same as pipeline.e2e.test.ts.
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

function stubTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

/** Wrap a real CacheProvider to capture the plans it is asked to STORE (post-validation). */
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

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/careers/:id", parameterized: true }],
};

async function bootRuntime(repoRoot: string) {
  const onGenerate = vi.fn();
  const plugin = makeE2ePlugin(repoRoot, onGenerate) as EverPlugin & {
    retrieveSpy: ReturnType<typeof vi.fn>;
  };

  const resolved = await bootFromPlugins(
    { root: repoRoot, env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );

  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;

  const { cache, stored } = capturingCache(createDefaultCache());
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache,
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };

  const runtime = createRuntime(providers, { manifest: MANIFEST });
  return { runtime, onGenerate, stored, retrieveSpy: plugin.retrieveSpy };
}

async function bodyText(res: Response): Promise<string> {
  return res.text();
}

// ---------------------------------------------------------------------------
// The end-to-end exercise.
// ---------------------------------------------------------------------------

describe("E-F12 · default data-repo GroundingProvider grounds a served render (FR-007/FR-009)", () => {
  const URL = `https://acme.local/careers/${RECORD_ID}`;
  let repoRoot: string;

  beforeEach(async () => {
    repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef12-"));
    // Author the ONE grounded fact as a REAL file in a REAL data repo (FACTS, never code).
    const factAbs = path.join(repoRoot, FACT_REPO_PATH);
    await fs.mkdir(path.dirname(factAbs), { recursive: true });
    await fs.writeFile(
      factAbs,
      ["---", `title: ${GROUNDED_TITLE}`, "team: ml", "---", "", GROUNDED_BODY].join("\n"),
      "utf8",
    );
    // A decoy in the same collection proves grounding reads the repo (not just the one cited file).
    await fs.writeFile(
      path.join(repoRoot, "content", COLLECTION, "designer.md"),
      "---\ntitle: Product Designer\nteam: design\n---\n\nShape the product surface.",
      "utf8",
    );
  });

  afterEach(async () => {
    await fs.rm(repoRoot, { recursive: true, force: true });
  });

  it("boots the kernel + a deterministic agent over a REAL repo; the data-repo provider grounds the served HTML", async () => {
    const { runtime, onGenerate, stored, retrieveSpy } = await bootRuntime(repoRoot);

    // Capture the replayable trace to prove THIS provider's grounding fed the cache key.
    const traces: { dataVersion: string; sources: string[] }[] = [];
    runtime.hooks.hook("trace:written", (t) => {
      traces.push({
        dataVersion: t.dataVersion,
        sources: t.groundingSnapshot.sources.map((s) => s.uri),
      });
    });

    const res = await runtime.handle(new Request(URL));

    // The pipeline produced a served response, not an error.
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();

    // GROUND ran THROUGH THE REAL DATA-REPO PROVIDER: its `retrieve` was called with the route.
    expect(retrieveSpy).toHaveBeenCalledTimes(1);
    expect(String(retrieveSpy.mock.calls[0]![0])).toContain(`/${COLLECTION}/${RECORD_ID}`);

    // Cold miss → Tier-3 synthesis, model called exactly once.
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    expect(res.headers.get("x-ever-cache")).toBe("miss");
    expect(onGenerate).toHaveBeenCalledTimes(1);

    // PROJECT: the served body is real kit-html carrying the fact the DATA REPO supplied.
    const html = await bodyText(res);
    expect(html).toContain("data-ever-root");
    expect(html).toContain(GROUNDED_TITLE);
    expect(html).toContain(GROUNDED_BODY);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");

    // GROUNDING IS LOAD-BEARING + came FROM THIS PROVIDER: the trace's grounding snapshot is exactly
    // the `datarepo:` SourceRef this provider read off disk, and the dataVersion hashes over it.
    expect(traces).toHaveLength(1);
    expect(traces[0]!.sources).toContain(FACT_URI);
    expect(traces[0]!.dataVersion).toMatch(/^[0-9a-f]{16}$/);

    // The real provider returned a real `datarepo:` Untrusted SourceRef for this route.
    const retrieved = (await retrieveSpy.mock.results[0]!.value) as { uri?: string }[];
    expect(retrieved.map((r) => r.uri)).toContain(FACT_URI);

    // THE FAITHFULNESS GATE RAN: the grounded fact survived into the stored plan; the fabricated
    // citation the model invented was stripped (it was never in the data repo).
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
});
