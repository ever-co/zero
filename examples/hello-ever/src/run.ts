/**
 * hello-ever — a RUNNABLE end-to-end proof that the Ever Zero framework renders a page.
 *
 * It wires the REAL framework packages together and mocks ONLY the two true externals (the model and
 * the retrieval backend), exactly like apps/e2e/test/pipeline.e2e.test.ts:
 *
 *   @ever-zero/kernel   — boots a tiny EverPlugin that `provides` a mock AgentProvider + a real-ish
 *                    GroundingProvider (reads the data/ files) through the real @ever-zero/core tokens,
 *                    and resolves them ONCE at boot via the typed registry (§75.3).
 *   @ever-zero/runtime  — createRuntime(resolvedProviders) builds the fixed request conductor
 *                    (Ingress → Resolve → Ground → Cache → Generate → Validate → Project → Persist);
 *                    runtime.handle(Request) runs it for route "/".
 *   @ever-zero/kit-html — lowers the catalog-agnostic core IR (a PlanNode tree) to inert HTML, used as the
 *                    runtime's RenderEngine so the served body is genuine kit-html output.
 *
 * NOTHING in the pipeline itself is mocked: cache, tier selection, the faithfulness gate, and
 * projection are the real runtime code. Only the model (AgentProvider) and the retrieval engine
 * (GroundingProvider) return values grounded in the sample data/ repo.
 *
 * Run:  pnpm exec tsx src/run.ts   (or: pnpm start)
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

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
// The sample DATA REPO. We read the FACTS from data/ (never code). The two URIs below are the
// provenance the grounding step retrieves and the agent cites; the faithfulness gate keeps a claim
// only if its provenance URI is in the grounding snapshot.
// ---------------------------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, "..", "data");

const HOME_URI = "datarepo:home.yml";
const ABOUT_URI = "datarepo:pages/about.md";
// A URI the agent will CITE but grounding never returns — a fabricated provenance the real
// faithfulness gate (validate stage, FR-010) must STRIP. Proves grounding is load-bearing.
const HALLUCINATED_URI = "datarepo:pages/INVENTED.md";

/** Minimal YAML-ish reader: we only need a couple of scalar facts, so we avoid a yaml dependency. */
function readFact(file: string, key: string): string {
  const text = readFileSync(join(DATA_DIR, file), "utf8");
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Za-z0-9_]+):\s*(.+?)\s*$/);
    if (m && m[1] === key) return m[2]!.replace(/^["']|["']$/g, "");
  }
  throw new Error(`fact '${key}' not found in ${file}`);
}

/** Read the H1/headline/subhead/cta facts the page is grounded in. */
function loadHomeFacts(): { siteName: string; headline: string; subhead: string; cta: string } {
  return {
    siteName: readFact("home.yml", "name"),
    headline: readFact("home.yml", "headline"),
    subhead: readFact("home.yml", "subhead"),
    cta: readFact("home.yml", "cta"),
  };
}

// A throwaway Standard Schema accepting anything — the core Output payload requires one, but the
// mock model is not what's under test (the real validate stage runs regardless).
const passthroughSchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "hello-ever",
    validate: (value: unknown) => ({ value }),
  },
};

// ---------------------------------------------------------------------------
// A LOCAL mock "echo" AgentProvider — NO real model / network. It emits a deterministic UI-plan/IR
// grounded in the sample data, plus provenance citing the real sources (and one fabricated source so
// the faithfulness gate has something to strip).
// ---------------------------------------------------------------------------

/** Build the catalog-agnostic core IR (PlanNode tree) carrying the grounded facts in text props. */
function groundedIr(facts: ReturnType<typeof loadHomeFacts>): PlanNode {
  return {
    type: "Page",
    props: { label: "home" },
    children: [
      { type: "Heading", props: { title: facts.headline } },
      { type: "Prose", props: { text: facts.subhead } },
      { type: "Button", props: { label: facts.cta } },
    ],
  };
}

/** The terminal RenderPlan the runtime normalizes from the agent stream (the `ir`-bearing object). */
function groundedPlan(facts: ReturnType<typeof loadHomeFacts>): RenderPlan {
  return {
    ir: groundedIr(facts),
    // Cite the two REAL grounded facts AND a fabricated one; the gate keeps the former, strips latter.
    provenance: [
      { uri: HOME_URI, kind: "collection" },
      { uri: ABOUT_URI, kind: "collection" },
      { uri: HALLUCINATED_URI, kind: "collection" },
    ],
    links: [],
  };
}

function makeEchoAgent(facts: ReturnType<typeof loadHomeFacts>, onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: groundedIr(facts), schema: passthroughSchema });
  return {
    async generate() {
      onGenerate();
      return output;
    },
    async *stream() {
      onGenerate();
      // Low-TTFB byte delta, then the terminal structured plan (the runtime reads the last item).
      yield "<section>" as unknown as never;
      yield groundedPlan(facts) as unknown as never;
    },
  };
}

// ---------------------------------------------------------------------------
// A GroundingProvider that READS the data/ files. `retrieve` returns real branded core SourceRefs
// pointing at the facts the page is grounded in. No vector DB — it just lists the sample repo.
// ---------------------------------------------------------------------------

function makeFileGrounding(onRetrieve: (query: string) => void): GroundingProvider {
  return {
    async retrieve(query: string): Promise<SourceRef[]> {
      onRetrieve(query);
      const home = readFileSync(join(DATA_DIR, "home.yml"), "utf8");
      const about = readFileSync(join(DATA_DIR, "pages", "about.md"), "utf8");
      return [
        makeSourceRef({ id: HOME_URI, uri: HOME_URI, snippet: home.slice(0, 120) }),
        makeSourceRef({ id: ABOUT_URI, uri: ABOUT_URI, snippet: about.slice(0, 120) }),
      ];
    },
  };
}

// ---------------------------------------------------------------------------
// The in-app EverPlugin: provides the two externals via the REAL @ever-zero/core tokens. The kernel loads
// it and resolves the winners once at boot (§32 / §75.3).
// ---------------------------------------------------------------------------

function makeHelloPlugin(
  facts: ReturnType<typeof loadHomeFacts>,
  onGenerate: () => void,
  onRetrieve: (q: string) => void,
): EverPlugin {
  return definePlugin({
    name: "@ever-zero-example/hello-ever-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeEchoAgent(facts, onGenerate) },
      { ref: GroundingProviderRef, impl: makeFileGrounding(onRetrieve) },
    ],
  });
}

// ---------------------------------------------------------------------------
// A kit-html-backed RenderEngine for the runtime's project stage. Lowers the plan's core IR to real
// kit-html HTML, so the body the pipeline serves IS genuine kit-html output.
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

// ---------------------------------------------------------------------------
// Boot → resolve → createRuntime → handle("/") → log HTML.
// ---------------------------------------------------------------------------

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/", parameterized: false }],
};

async function main(): Promise<void> {
  const facts = loadHomeFacts();

  let modelCalls = 0;
  let retrievals = 0;
  const onGenerate = () => {
    modelCalls += 1;
  };
  const onRetrieve = () => {
    retrievals += 1;
  };

  // Real kernel boot: load the plugin, run the typed lifecycle, resolve providers ONCE (§75.3).
  const plugin = makeHelloPlugin(facts, onGenerate, onRetrieve);
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );

  // Resolve the boot-decided winners by their typed @ever-zero/core tokens (never a vendor name).
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;

  // ACTIVE RUNTIME (035-runtime-provider, FR-003/T028). The kernel resolved the active runtime ONCE at
  // boot (the native default here — no `runtime:` selected) and exposes it on `resolved.runtime`. We
  // hand the runtime its `{ provider, handle }` so the request pipeline obtains its request-path facet
  // FROM the active runtime (via `requestFacet(handle)`) rather than resolving an AgentProvider
  // independently. For the native default `requestFacet` returns the EXACT default AgentProvider (007),
  // so this is byte-identical to the bare-agent path — output stays grounded + hallucination-stripped
  // exactly as before. Falls back to the bare `agent` if no runtime was resolved (NFR-001).
  const activeRuntime = resolved.runtime
    ? { provider: resolved.runtime.runtime, handle: resolved.runtime.handle }
    : undefined;

  // The runtime owns the cache (a real in-memory unstorage-backed CacheProvider); render is the
  // kit-html engine; transformer is the Tier-3 stub. Agent + grounding came from the kernel.
  const cache: CacheProvider = createDefaultCache();
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache,
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
    ...(activeRuntime ? { runtime: activeRuntime } : {}),
  };

  const runtime = createRuntime(providers, { manifest: MANIFEST });

  // Render a request for route "/".
  const res = await runtime.handle(new Request("https://acme.local/"));
  const html = await res.text();

  // The HTML the framework produced, end-to-end.
  console.log(html);

  // One-line summary proving the pipeline ran.
  console.log(
    `\n--- hello-ever: ${res.status} ${res.headers.get("content-type")} ` +
      `| tier=${res.headers.get("x-ever-tier")} cache=${res.headers.get("x-ever-cache")} ` +
      `| modelCalls=${modelCalls} retrievals=${retrievals} ` +
      `| grounded=${html.includes(facts.headline) && html.includes(facts.cta)} ` +
      `| hallucinationStripped=${!html.includes("INVENTED")} ` +
      `| bytes=${html.length}`,
  );
}

main().catch((err) => {
  console.error("hello-ever FAILED:", err);
  process.exit(1);
});
