/**
 * @ever-zero/eval (co-located in apps/e2e) — the render-faithfulness harness (R3; FR-001/013, NFR-001/011).
 *
 * This is the standalone corpus-driven render harness the §017 contract describes. It is the body the
 * trajectory handoff (`handoff.ts`) and `ever eval` (`cli.ts`) were missing: today the handoff defaults
 * to `alwaysPassEntry` and `evalRun` is a `TODO(M2)` no-op, so a forgotten injection passes every page.
 *
 * NFR-011 ("MUST reuse the runtime/self-building gates rather than fork them"): this harness does NOT
 * re-implement faithfulness. It boots the REAL `@ever-zero/runtime` pipeline over the data repo under test
 * (the SAME wiring `pipeline.e2e.test.ts` / `e-f28-jobs-site.e2e.test.ts` use) with the REAL
 * `@ever-zero/plugin-grounding-data-repo` provider, serves each corpus case's route, and reads back what the
 * runtime's validate stage (`checkFaithfulness`, FR-010) actually KEPT vs STRIPPED. A claim the corpus
 * cites that grounding did not return is stripped by the real gate → the route's faithfulness drops →
 * the case fails. A faithful case keeps every claim → faithfulness 1.0.
 *
 * On top of that load-bearing faithfulness signal it runs the DETERMINISTIC hard gate (a11y + policy,
 * `a11y-policy.ts`) over the projected inert HTML. The authority order (render-eval.contract.ts §76.1)
 * is binary: `pass = hardGate && faithful`. No model is called on this path (creds-free); the advisory
 * LLM judge (FR-006) informs trends but never flips `pass` and is the live-gated leg, not this floor.
 */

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
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";
import { bootFromPlugins } from "@ever-zero/kernel";
import {
  createDefaultCache,
  createRuntime,
  type Audience,
  type CacheProvider,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
} from "@ever-zero/runtime";
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";
import { localDataRepoGrounding } from "@ever-zero/plugin-grounding-data-repo";

import { deterministicHardGate, type A11yChecker, type DeterministicCheck } from "./a11y-policy.js";
import { loadRenderEvalCorpus, type RenderEvalCase } from "./corpus.js";
import { diffGolden, type GoldenDiff } from "./golden.js";

/** A throwaway Standard Schema accepting anything — the real validate stage runs regardless. */
const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "ever-eval", validate: (value: unknown) => ({ value }) },
};

/** A faithfulness report for one render-eval case (render-eval.contract.ts FaithfulnessReport). */
export interface CaseFaithfulness {
  /** the case id. */
  readonly case: string;
  /** the route evaluated. */
  readonly route: string;
  /** [0,1] — kept-claims / total-claims AFTER the REAL faithfulness gate ran. */
  readonly score: number;
  /** the claim URIs the real gate KEPT (grounded). */
  readonly kept: readonly string[];
  /** the claim URIs the real gate STRIPPED (ungrounded — omit-or-defer, FR-010). */
  readonly stripped: readonly string[];
}

/** The combined verdict for one render-eval case (render-eval.contract.ts RenderEvalResult, narrowed). */
export interface RenderEvalCaseResult {
  readonly case: string;
  readonly route: string;
  /** the deterministic hard gate (a11y + policy) — binary, beats any judge. */
  readonly gate: {
    readonly pass: boolean;
    readonly policy: DeterministicCheck;
    readonly a11y: DeterministicCheck;
  };
  /** the per-route faithfulness from the REAL runtime gate. */
  readonly faithfulness: CaseFaithfulness;
  /**
   * the projected inert HTML the runtime served for this case — the body the deterministic gate checked
   * AND the artifact the golden store (R8) pins + diffs. Carried so a golden run never has to re-render.
   */
  readonly projection: string;
  /** the data version (content hash) the grounding snapshot resolved to — part of the golden key. */
  readonly dataVersion: string;
  /**
   * the ADVISORY golden-snapshot diff (R8, FR-004) when golden tracking is on — `undefined` otherwise.
   * Informative ONLY: a non-empty diff NEVER flips `pass` (the reviewer decides improvement-vs-regression).
   */
  readonly golden?: GoldenDiff;
  /** = gate.pass && faithfulness.score === 1 (every cited claim grounded). */
  readonly pass: boolean;
}

/** The corpus-level verdict the harness returns (the `.pass` the handoff narrows to). */
export interface RenderEvalVerdict {
  /** true iff EVERY case passed (vacuously true for an empty corpus). */
  readonly pass: boolean;
  /** the per-case results (for reporting / per-route rollup). */
  readonly cases: readonly RenderEvalCaseResult[];
}

/** Options for {@link runRenderEval}. */
export interface RunRenderEvalOptions {
  /** override the corpus subdir (default `.ever/evals/render/`). */
  readonly dir?: string;
  /** inject a heavier a11y checker (default the deterministic rule set). */
  readonly a11y?: A11yChecker;
  /**
   * Track GOLDEN snapshots (R8, FR-004). When set, each case's projection is diffed against its pin
   * under `.ever/evals/golden/` and the ADVISORY {@link GoldenDiff} is attached to the case result —
   * it NEVER changes `pass`. `golden: "update"` re-pins instead of diffing (the `--update-golden` lever);
   * `golden: "diff"` (or `true`) diffs. Absent ⇒ no golden tracking (the prior behaviour).
   */
  readonly golden?: boolean | "diff" | "update";
}

/** Build the core IR a case renders: a Page with a heading + one Prose per claim. */
function caseIr(c: RenderEvalCase): PlanNode {
  return {
    type: "Page",
    props: { label: `eval-${c.id}` },
    children: [
      { type: "Heading", props: { title: c.heading } },
      ...c.claims.map((claim) => ({ type: "Prose", props: { text: claim.text } })),
    ],
  };
}

/**
 * A deterministic AgentProvider for the case: it emits the case IR and CITES every claim URI the corpus
 * declared (grounded and ungrounded alike). The real faithfulness gate then keeps the grounded ones and
 * strips the ungrounded ones — so what survives is decided by the REAL runtime, not the harness.
 */
function caseAgent(c: RenderEvalCase): AgentProvider {
  const plan = (): RenderPlan => ({
    ir: caseIr(c),
    provenance: c.claims.map((claim) => ({ uri: claim.cites, kind: "collection" as const })),
    links: [],
  });
  const output: Output = makeOutput({ plan: caseIr(c), schema: passthroughSchema });
  return {
    async generate() {
      return output;
    },
    async *stream() {
      yield "<section>" as unknown as never;
      yield plan() as unknown as never;
    },
  };
}

/** The kit-html render engine — lowers the case IR to real inert HTML (the body the gate checks). */
function kitHtmlRenderEngine(): RenderEngine {
  return {
    kitVersion: "1.0.0",
    project(plan: RenderPlan, audience: Audience): Projection {
      const uiPlan: UIPlan = {
        root: nodeFromCore(plan.ir as PlanNode),
        catalogId: "ever.kit-html.default",
        catalogVersion: "1.0.0",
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

/** A Tier-3 transformer stub (not exercised by the content-only eval projections). */
function stubTransformer() {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

/**
 * Capture the post-validation plans the runtime stores (what the faithfulness gate let through).
 * Every method is delegated EXPLICITLY (not via `{...inner}`): `createDefaultCache()` returns a class
 * instance whose methods live on the prototype, so a spread would drop them and the cache stage would
 * fail (`cache-failed`). This mirrors the capturing-cache pattern in `pipeline.e2e.test.ts`.
 */
function capturingCache(inner: CacheProvider): { cache: CacheProvider; stored: RenderPlan[] } {
  const stored: RenderPlan[] = [];
  const cache: CacheProvider = {
    getExact: (k) => inner.getExact(k),
    setExact: (k, plan, opts) => {
      stored.push(plan);
      return inner.setExact(k, plan, opts);
    },
    removeExact: (k) => inner.removeExact(k),
    invalidateTags: (tags) => inner.invalidateTags(tags),
    clearAll: () => inner.clearAll(),
  };
  // Preserve the OPTIONAL L2 (semantic) methods when the driver supports them, bound to `inner` so the
  // capturing wrapper does not silently disable semantic caching the real cache may provide.
  if (inner.searchSemantic) cache.searchSemantic = inner.searchSemantic.bind(inner);
  if (inner.indexSemantic) cache.indexSemantic = inner.indexSemantic.bind(inner);
  return { cache, stored };
}

/**
 * Run render-eval over the corpus in `cwd`. Boots the REAL runtime ONCE per case (each case has its own
 * route + grounding query), serves the route, and scores the projected page on the deterministic hard
 * gate + the REAL per-route faithfulness. Creds-free + deterministic (NFR-001): the offline agent and
 * the on-disk grounding make every run identical for a fixed corpus + data version.
 *
 * @param input.cwd     the data repo under test (the corpus + the `.ever/` facts live here)
 * @param input.fixture a provenance label for logging (the trajectory fixture ref)
 */
export async function runRenderEval(
  input: { cwd: string; fixture?: string },
  options: RunRenderEvalOptions = {},
): Promise<RenderEvalVerdict> {
  const cases = await loadRenderEvalCorpus(input.cwd, options.dir);
  const results: RenderEvalCaseResult[] = [];

  for (const c of cases) {
    const result = await evaluateCase(input.cwd, c, options.a11y);
    // Golden snapshots (R8, FR-004) — ADVISORY: diff/pin the projection but NEVER change `pass`.
    if (options.golden) {
      const golden = await diffGolden(
        input.cwd,
        { case: c.id, dataVersion: result.dataVersion, seed: c.seed },
        result.projection,
        options.golden === "update",
      );
      results.push({ ...result, golden });
    } else {
      results.push(result);
    }
  }

  return { pass: results.every((r) => r.pass), cases: results };
}

/** Evaluate one case through the real runtime; exported for focused unit tests. */
export async function evaluateCase(
  cwd: string,
  c: RenderEvalCase,
  a11y?: A11yChecker,
): Promise<RenderEvalCaseResult> {
  const query = c.query ?? c.route;
  // The route manifest the case resolves against (the case route, parameterized when it has a segment).
  const manifest: RouteManifest = {
    version: "1",
    routes: [{ pattern: c.route, parameterized: c.route.includes(":") }],
  };

  // The REAL data-repo grounding provider rooted at the corpus repo, wrapped so the request grounds the
  // case's `query` (the route alone may not surface the facts the claims cite).
  const realGrounding = localDataRepoGrounding({ root: cwd });
  const grounding: GroundingProvider = {
    async retrieve(_routeQuery, filters) {
      return realGrounding.retrieve(query, filters as never);
    },
  };

  const plugin: EverPlugin = definePlugin({
    name: "@ever-zero/eval-case-fixture",
    provides: [
      { ref: AgentProviderRef, impl: caseAgent(c) },
      { ref: GroundingProviderRef, impl: grounding },
    ],
  });

  const resolved = await bootFromPlugins(
    { root: cwd, env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const resolvedGrounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;

  const { cache, stored } = capturingCache(createDefaultCache());
  const providers: ResolvedProviders = {
    agent,
    grounding: resolvedGrounding,
    cache,
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };
  const runtime = createRuntime(providers, { manifest });

  // Capture the data version (the content hash over the grounding snapshot) — part of the golden key (R8).
  let dataVersion = "";
  runtime.hooks.hook("trace:written", (t) => {
    dataVersion = t.dataVersion;
  });

  // Serve the case route through the real pipeline. `bodyText` drains so persist's cache write lands.
  const url = new URL(c.route, "https://eval.local").toString();
  const res = await runtime.handle(new Request(url));
  const html = await res.text();

  // The REAL faithfulness gate's decision: the stored (post-validation) plan carries ONLY the claims
  // grounding backed. The ungrounded `cites` the agent emitted were stripped (FR-010).
  const keptUris = new Set(
    stored.flatMap((p) => p.provenance.map((ref) => ref.uri)),
  );
  const allCited = c.claims.map((claim) => claim.cites);
  const kept = allCited.filter((u) => keptUris.has(u));
  const stripped = allCited.filter((u) => !keptUris.has(u));
  const score = allCited.length === 0 ? 1 : kept.length / allCited.length;

  const hard = deterministicHardGate(html, res.status === 200, a11y);

  const faithfulness: CaseFaithfulness = {
    case: c.id,
    route: c.route,
    score,
    kept,
    stripped,
  };

  return {
    case: c.id,
    route: c.route,
    gate: { pass: hard.pass, policy: hard.policy, a11y: hard.a11y },
    faithfulness,
    projection: html,
    dataVersion,
    // Authority order: deterministic hard gate FIRST, then faithfulness must be perfect (no claim stripped).
    pass: hard.pass && score === 1,
  };
}

/**
 * Roll faithfulness up PER ROUTE (FR-003): p50 + per-route min over the case reports. A route's worst
 * case is what gates promotion, so the min is reported alongside the median.
 */
export function perRoute(
  reports: readonly CaseFaithfulness[],
): Array<{ route: string; p50: number; min: number; caseCount: number }> {
  const byRoute = new Map<string, number[]>();
  for (const r of reports) {
    const list = byRoute.get(r.route) ?? [];
    list.push(r.score);
    byRoute.set(r.route, list);
  }
  const out: Array<{ route: string; p50: number; min: number; caseCount: number }> = [];
  for (const [route, scores] of byRoute) {
    const sorted = [...scores].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const p50 = sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
    out.push({ route, p50, min: sorted[0]!, caseCount: sorted.length });
  }
  return out.sort((a, b) => a.route.localeCompare(b.route));
}
