/**
 * END-TO-END (R3 v2 · 028-self-building-routes): the DEMAND → SYNTHESIS → SERVE loop actually runs.
 *
 * This is the companion of pipeline.e2e.test.ts / pipeline-v2.e2e.test.ts for the THIRD v2 surface —
 * the self-building site (spec 028, §8.1 / §14 / §52). It extends the same posture: wire the REAL
 * packages (`@ever-zero/plugin-self-building`'s offline pipeline + `@ever-zero/runtime`'s serve-time demand
 * harvest + the real render pipeline + `@ever-zero/kit-html`) and mock ONLY the externals — the model,
 * the grounding/retrieval backend, the eval-harness judge, and the preview machinery (CON-001 seams).
 *
 * The acceptance flow it drives, end to end (spec 028 Acceptance Scenarios 1–8):
 *
 *   1. GENESIS — minimal seed data → a committed seed-IA route manifest in the `.ever/` store
 *      (no human enumerating an app/ tree). The synthesized URL does NOT exist yet.
 *   2. UNMET DEMAND — the runtime serves and MISSES: a real route-miss (the manifest does NOT
 *      resolve the URL) + a no-result internal search + an absent-agent-resource probe are HARVESTED
 *      through the REAL `DemandHarvester` onto the serve-time spool (fire-and-forget, FR-002).
 *   3. LEDGER — the OFFLINE rollup folds the spooled events into the versioned, PII-scrubbed
 *      `.ever/demand/` ledger (FR-003); a typed PII probe proves the scrub is load-bearing (FR-016).
 *   4. SYNTHESIS — the REAL pipeline clusters the near-identical misses into ONE candidate (FR-004),
 *      anomaly-gates it (organic ⇒ allowed, FR-016), GROUND-CHECKS it against the (mock) grounding +
 *      (mock) faithfulness judge (FR-005), and — because the data CAN answer it — proposes a GROUNDED
 *      new route carrying exactly {url, intent, groundingQuery, layout} (FR-006), which clears the
 *      stricter route-creation gate (preview + 4 evals, FR-008/009/011) and COMMITS as a reviewable
 *      manifest diff (origin: 'synthesis', FR-010).
 *   5. SERVE — a runtime built from the GROWN manifest now RESOLVES the synthesized URL and renders
 *      it through the real pipeline; the served HTML carries the GROUNDED fact (Principle 5, NFR-004).
 *   6. UNVIABLE — a second demand cluster whose grounding data is EMPTY becomes a logged CONTENT GAP,
 *      never a route and never a thin page (FR-007/017) — the anti-thin-content guardrail.
 *   7. MANUFACTURED — a single-source demand spike (high count, ~1 source ⇒ low Shannon source-
 *      diversity entropy) is DAMPED below the organic floor by the REAL anomaly detector and never
 *      becomes a route (logged as an anomaly-gated gap), while an organic, multi-source cluster in the
 *      SAME batch is admitted and proposes one — the anti-astroturf guardrail (FR-016, §24/§56).
 *
 * Nothing in the synthesis orchestration is mocked: genesis derivation, the rollup/scrub, the
 * clustering, the anomaly gate, the ground-check routing, the propose/gap branch, the eval gate, the
 * stricter route-creation autonomy policy, and the manifest commit are all the REAL plugin code. Only
 * the model/grounding/judge/preview seam edges return canned values.
 *
 * Grounding refs: docs/specs/028-self-building-routes/spec.md (Acceptance 1–8, FR-001..018, NFR-002/004).
 */

import { describe, expect, it, vi } from "vitest";

// --- The REAL serve-time demand harvest (runtime owns `harvest`, §8.1; FR-002) ---
import {
  DemandHarvester,
  DemandSpool,
  type DemandEvent,
  type DemandSpoolSink,
} from "@ever-zero/runtime";

// --- The REAL render pipeline (the SAME path pipeline.e2e.test.ts drives) ---
import {
  createRuntime,
  createDefaultCache,
  RenderTier,
  type Audience,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest as RuntimeRouteManifest,
  type Transformer,
} from "@ever-zero/runtime";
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
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

// --- The REAL offline self-building synthesis pipeline (spec 028) ---
import {
  createSynthesisPipeline,
  InMemoryEverStore,
  DefaultPiiScrubber,
  isRouteProposal,
  isContentGap,
  urlForIntent,
  // The REAL anomaly detector this session landed: the deterministic Shannon source-diversity gate.
  gateAnomaly,
  sourceDiversityEntropy,
  DEFAULT_CONFIG,
  DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY,
  type AnomalyVerdict,
  type ContentGap,
  type DemandCluster,
  type EvalHarness,
  type GroundingPath,
  type PreviewRenderer,
  type ProposalEvals,
  type RouteProposal,
  // 028 naming alignment: the plugin now re-exports this canonical name directly (it is identical to
  // its own `RouteManifest`), so no hand-rolled `RouteManifest as SelfBuildingRouteManifest` alias.
  type SelfBuildingRouteManifest,
  type SeedData,
} from "@ever-zero/plugin-self-building";

// ===========================================================================
// The ONE grounded fact the VIABLE branch pivots on, and the demand that drives its synthesis.
// ===========================================================================

/** The candidate intent the clustered misses resolve to (the highest-demand cluster member). */
const VIABLE_INTENT = "robotics engineer roles";
/** Its derived, stable, crawlable URL — computed by the REAL proposer (Principle 11). */
const SYNTHESIZED_URL = urlForIntent(VIABLE_INTENT); // "/robotics-engineer-roles"

const FACT_URI = "datarepo:content/roles/robotics-engineer.md";
const GROUNDED_TITLE = "Robotics Engineer";
const GROUNDED_BODY = "Build and ship our autonomous robotics platform.";

/**
 * A MANUFACTURED single-source demand spike (FR-016, the adversarial-demand edge case). One origin
 * astroturfs the SAME near-identical intent over and over (a high count concentrated in one source),
 * with only a couple of incidental satellite probes — so the cluster has ENOUGH distinct exemplars to
 * clear the `minDistinctExemplars` floor (it is NOT trivially "too few sources") yet its weight is
 * concentrated in one source, collapsing the normalized Shannon source-diversity entropy below the
 * floor. This is exactly the shape the real source-diversity detector (`sourceDiversityEntropy` +
 * `minSourceDiversityEntropy`, default 0.5) is built to damp: many exemplars, ~1 source.
 */
const SPIKE_INTENT = "drone delivery jobs"; // the dominant, astroturfed intent (the cluster rep)
/** A robust substring marker every member of the manufactured spike family shares. */
const SPIKE_MARKER = "drone delivery";
/** Its derived URL — the route the anomaly gate MUST prevent from being created. */
const SPIKE_URL = urlForIntent(SPIKE_INTENT); // "/drone-delivery-jobs"

/** A demand cluster the grounding data CANNOT back — must become a content gap, never a route. */
const UNVIABLE_INTENT = "ferrari giveaway sweepstakes"; // no backing data exists for this
/**
 * A robust substring marker every member of the unviable family shares, so the mock grounding/judge
 * recognize the unbacked intent regardless of WHICH ferrari-giveaway phrase becomes the cluster's
 * representative (the clusterer picks the highest-demand member, which can be any of them).
 */
const UNVIABLE_MARKER = "ferrari";

// Spread the demand across recency buckets + distinct exemplars so the REAL anomaly gate reads it as
// ORGANIC (not a manufactured single-source burst, FR-016). Hours differ ⇒ no burst damping; four
// distinct normalized intents ⇒ >= minDistinctExemplars.
const at = (hour: number): string => `2026-06-06T${String(hour).padStart(2, "0")}:00:00.000Z`;

// ---------------------------------------------------------------------------
// The catalog-agnostic core IR carrying the grounded fact (the SAME shape as pipeline.e2e.test.ts).
// ---------------------------------------------------------------------------

function groundedIr(): PlanNode {
  return {
    type: "Page",
    props: { label: "robotics-engineer-roles" },
    children: [
      { type: "Heading", props: { title: GROUNDED_TITLE } },
      { type: "Prose", props: { text: GROUNDED_BODY } },
    ],
  };
}

function groundedPlan(): RenderPlan {
  return { ir: groundedIr(), provenance: [{ uri: FACT_URI, kind: "collection" }], links: [] };
}

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "self-building-e2e",
    validate: (value: unknown) => ({ value }),
  },
};

// ===========================================================================
// MOCK externals — the ONLY mocks. Model, grounding, eval judge, preview machinery.
// ===========================================================================

/** MOCK AgentProvider: a canned grounded plan. No model, no network. */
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

/**
 * MOCK GroundingProvider used by the SERVE pipeline AND (structurally) the synthesis ground-check.
 * Returns a SourceRef for the viable intent's grounding query; an EMPTY array for the unviable one
 * (the data demonstrably cannot answer it — FR-007). No vector DB, no data repo.
 */
function makeMockGrounding(onRetrieve: (query: string) => void): GroundingProvider {
  return {
    async retrieve(query: string): Promise<SourceRef[]> {
      onRetrieve(query);
      if (query.includes(UNVIABLE_MARKER)) return []; // no backing data ⇒ content gap
      return [makeSourceRef({ id: FACT_URI, uri: FACT_URI, snippet: GROUNDED_BODY })];
    },
  };
}

/**
 * The synthesis `GroundingPath` seam (structurally `retrieve(query) -> refs`). Mirrors the SERVE
 * grounding so the ground-check runs against the SAME canned data: viable intent ⇒ a ref, unviable
 * intent ⇒ an empty array.
 */
function makeSynthesisGrounding(): GroundingPath {
  return {
    async retrieve(query: string): Promise<readonly unknown[]> {
      if (query.includes(UNVIABLE_MARKER)) return []; // no backing data ⇒ content gap
      return [{ uri: FACT_URI, snippet: GROUNDED_BODY }];
    },
  };
}

/**
 * MOCK EvalHarness (017-eval-harnesses, consumed seam). The faithfulness JUDGE returns a high score
 * for grounded intents and a low one otherwise; the proposal SCORER passes all four gated dimensions
 * above the stricter route-creation bar. This is the only "judge" — the gate logic around it is real.
 */
function makeMockEvals(highScore = 0.95): EvalHarness {
  return {
    async judgeFaithfulness(intent: string, refs: readonly unknown[]): Promise<number> {
      return refs.length > 0 && !intent.includes(UNVIABLE_MARKER) ? highScore : 0.1;
    },
    async scoreProposal(_proposal: RouteProposal, _previewUrl: string): Promise<ProposalEvals> {
      return { faithfulness: highScore, policy: "pass", a11y: "pass", linkIntegrity: "pass" };
    },
  };
}

/** MOCK PreviewRenderer (§62 seam): one immutable preview URL per proposal. */
function makeMockPreview(): PreviewRenderer {
  return {
    async render(proposal: RouteProposal): Promise<string> {
      return `https://preview.ever.local/proposal${proposal.url}`;
    },
  };
}

// ---------------------------------------------------------------------------
// The SERVE side: boot the kernel + build a runtime from a given route manifest (real wiring).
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

function makeE2ePlugin(onGenerate: () => void, onRetrieve: (q: string) => void): EverPlugin {
  return definePlugin({
    name: "@ever-zero/self-building-e2e-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: makeMockGrounding(onRetrieve) },
    ],
  });
}

/**
 * Boot the kernel + assemble a runtime over a SPECIFIC runtime route manifest. The serve side proves
 * the runtime renders the synthesized route (so we rebuild the runtime once the manifest has grown).
 */
async function bootRuntimeWith(manifest: RuntimeRouteManifest) {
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
    cache: createDefaultCache(),
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };

  const runtime = createRuntime(providers, { manifest });
  return { runtime, onGenerate, onRetrieve };
}

/**
 * Project the ACTIVE entries of the self-building (`.ever/`) route manifest into the runtime's route
 * manifest shape ({pattern, parameterized}). This is the seam between the site's SHAPE (the data the
 * synthesis pipeline grows) and the request router that serves it — the runtime resolves exactly the
 * URLs the manifest declares.
 */
function toRuntimeManifest(sb: SelfBuildingRouteManifest): RuntimeRouteManifest {
  return {
    version: sb.version,
    routes: sb.routes
      .filter((r) => r.status === "active")
      .map((r) => ({ pattern: r.url, parameterized: r.url.includes(":") })),
  };
}

async function bodyText(res: Response): Promise<string> {
  return res.text();
}

// ---------------------------------------------------------------------------
// The seed data genesis derives the initial IA from — "start from almost nothing" (FR-001).
// ---------------------------------------------------------------------------

const SEED: SeedData = {
  content: ["content/about.md"],
  brandTokens: { primary: "#0a0a0a" },
  intents: ["a jobs directory"],
};

/** Build the full offline pipeline + an in-memory `.ever/` store, with all externals mocked. */
function makePipeline(opts: { highScore?: number } = {}) {
  const store = new InMemoryEverStore();
  const spool = new DemandSpool();
  const pipeline = createSynthesisPipeline({
    store,
    spool,
    grounding: makeSynthesisGrounding(),
    evals: makeMockEvals(opts.highScore ?? 0.95),
    preview: makeMockPreview(),
    // Deterministic clock so manifest/ledger versions are fixed for the assertions.
    now: () => new Date("2026-06-06T15:00:00.000Z"),
  });
  return { store, spool, pipeline };
}

/**
 * Harvest the demand that drives synthesis through the REAL serve-time harvester onto a spool. A
 * route-miss (404) + several no-result searches + an absent-agent-resource probe for the SAME missing
 * resource — the near-identical misses the clusterer must coalesce into one candidate (FR-004).
 */
function harvestViableDemand(sink: DemandSpoolSink): DemandHarvester {
  const harvester = new DemandHarvester(sink);
  // A real 404 route-miss (count 2) + an absent-agent-resource probe — two of §8.1's four signals.
  harvester.harvest(routeMissEvent("/robotics/engineer", at(9)));
  harvester.harvest(routeMissEvent("/robotics/engineer", at(10)));
  harvester.harvestAgentAbsentResource("robotics engineer positions");
  // The no-result internal-search signal. "robotics engineer roles" is probed MOST (count 3 across
  // distinct hours) so it is unambiguously the cluster's highest-demand representative — its intent
  // becomes the candidate (= VIABLE_INTENT), and the recency spread keeps the anomaly gate organic.
  harvester.harvest(searchEvent("robotics engineer roles", at(11)));
  harvester.harvest(searchEvent("robotics engineer roles", at(12)));
  harvester.harvest(searchEvent("robotics engineer roles", at(13)));
  harvester.harvestSearchNoResult("robotics engineer openings");
  harvester.harvestSearchNoResult("robotics engineer hiring");
  return harvester;
}

/**
 * Harvest demand for an intent the grounding data CANNOT back (the unviable branch). Crafted to
 * CLEAR the anomaly gate (organic weight, 5 distinct exemplars, recency spread across hours) so the
 * cluster reaches the ground-check — which then rejects it for want of backing data (FR-005/007).
 * "ferrari giveaway sweepstakes" is probed most so it is the cluster's representative (= UNVIABLE).
 */
function harvestUnviableDemand(sink: DemandSpoolSink): DemandHarvester {
  const harvester = new DemandHarvester(sink);
  harvester.harvest(searchEvent("ferrari giveaway sweepstakes", at(8)));
  harvester.harvest(searchEvent("ferrari giveaway sweepstakes", at(9)));
  harvester.harvest(searchEvent("ferrari giveaway contest", at(10)));
  harvester.harvest(searchEvent("ferrari giveaway entry", at(11)));
  harvester.harvest(routeMissEvent("/ferrari/giveaway/prize", at(12)));
  return harvester;
}

/**
 * Harvest a MANUFACTURED single-source demand spike through the REAL serve-time harvester (FR-016).
 * One origin probes the SAME intent (`SPIKE_INTENT`) over and over — a high count concentrated in a
 * single source — plus a COUPLE of incidental satellite probes that share its tokens (so they cluster
 * with it AND lift the distinct-exemplar count past `minDistinctExemplars`, defeating the trivial
 * "too-few-sources" damping). The result is a cluster whose weight is dominated by one source: its
 * normalized Shannon source-diversity entropy (≈0.36) sits BELOW the 0.5 floor, so the real anomaly
 * gate damps it and it cannot clear `minDemand` — a fabricated spike alone never creates a route.
 *
 * Each member's `lastSeen` is a DISTINCT hour so the cluster is NOT flagged as a time-burst — this
 * isolates the SOURCE-DIVERSITY detector (the heuristic that landed this session) as the decisive
 * block reason ('low-source-diversity'), not burst damping.
 */
function harvestManufacturedSpike(sink: DemandSpoolSink): DemandHarvester {
  const harvester = new DemandHarvester(sink);
  // ONE source hammering the same intent: 14 identical no-result searches fold into a single ledger
  // entry (count 14, one exemplar) — the dominant, astroturfed source. With two count-1 satellites the
  // cluster weighs 16 (>= minDemand, so it is NOT blocked merely for being small); its entropy ≈0.42
  // (< the 0.5 floor) so the gate damps it to 16 × spikeDampingFactor(0.25) = 4 — strictly BELOW
  // minDemand(5). A fabricated single-source spike alone cannot clear the organic-demand floor.
  for (let i = 0; i < 14; i += 1) harvester.harvest(searchEvent("drone delivery jobs", at(9)));
  // Two incidental satellites (count 1 each, distinct hours) that share tokens so they JOIN the same
  // cluster yet add the distinct exemplars that take it past the too-few-sources floor.
  harvester.harvest(searchEvent("drone delivery careers", at(10)));
  harvester.harvest(searchEvent("drone delivery roles", at(11)));
  return harvester;
}

/** A route-miss event with a fixed timestamp (so recency buckets spread, not a burst). */
function routeMissEvent(path: string, atIso: string): DemandEvent {
  return { kind: "route-miss", intent: normalizePath(path), at: atIso };
}
/** A search-no-result event with a fixed timestamp (recency spread to read as organic, FR-016). */
function searchEvent(query: string, atIso: string): DemandEvent {
  return { kind: "search-no-result", intent: normalizePath(query), at: atIso };
}
/** Minimal local mirror of the runtime normalize for the timestamped event (slash → space). */
function normalizePath(path: string): string {
  return path.replace(/[/?&=#]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

// ===========================================================================
// THE END-TO-END EXERCISE.
// ===========================================================================

describe("self-building (028) — demand → synthesis → serve, real packages, mocked externals", () => {
  it("GENESIS derives + commits a seed IA from minimal seed data (no app/ tree) (Acceptance 1, FR-001)", async () => {
    const { store, pipeline } = makePipeline();

    const manifest = await pipeline.genesis(SEED);

    // The seed IA was committed to `.ever/` as DATA (a route manifest) — genesis is the loop's first
    // turn (FR-018), no human enumerating an app/ tree.
    const committed = await store.readManifest();
    expect(committed).toEqual(manifest);
    expect(manifest.routes.length).toBeGreaterThan(0);

    // It derived a directory index for the declared intent (slugified, crawlable — Principle 11)…
    const urls = manifest.routes.map((r) => r.url);
    expect(urls).toContain("/a-jobs-directory");
    // …and an entity page for the seed content file, parented under the index.
    expect(urls).toContain("/a-jobs-directory/about");

    // Every genesis entry is grounded DATA that asserts NO facts: it carries a grounding query +
    // a kit/island layout REFERENCE, never component code (Principle 1/5, NFR-001).
    for (const r of manifest.routes) {
      expect(r.origin).toBe("genesis");
      expect(r.status).toBe("active");
      expect(r.groundingQuery.length).toBeGreaterThan(0);
      expect(r.layout.kit).toBe("html");
    }

    // CRUCIAL precondition for the demand path: the URL the synthesis will grow does NOT exist yet.
    expect(urls).not.toContain(SYNTHESIZED_URL);
  });

  it("a runtime built on the SEED manifest ROUTE-MISSES the not-yet-synthesized URL (Acceptance 2, FR-002)", async () => {
    const { pipeline } = makePipeline();
    const seedManifest = await pipeline.genesis(SEED);

    // Build the request router over the seed IA. The synthesized URL is NOT a manifest route, so the
    // runtime cannot resolve it — this IS the route-miss signal §8.1 harvests (a real 404 condition,
    // asserted via the runtime's own manifest resolver behavior).
    const runtimeManifest = toRuntimeManifest(seedManifest);
    const seedUrls = runtimeManifest.routes.map((r) => r.pattern);
    expect(seedUrls).not.toContain(SYNTHESIZED_URL);

    // The route-miss is harvested onto the serve-time spool (fire-and-forget). Harvesting NEVER does
    // awaited per-request work — it only appends (Principle 4, NFR-006): the spool simply grew.
    const spool = new DemandSpool();
    const harvester = new DemandHarvester(spool);
    expect(spool.size()).toBe(0);
    harvester.harvestRouteMiss(SYNTHESIZED_URL);
    expect(spool.size()).toBe(1);
    expect(spool.peek()[0]!.kind).toBe("route-miss");
  });

  it("ROLLUP folds unmet demand into the versioned `.ever/demand/` ledger, PII-scrubbed (Acceptance 2/3, FR-003/016)", async () => {
    const { store, spool, pipeline } = makePipeline();
    await pipeline.genesis(SEED);

    harvestViableDemand(spool);
    // A PII probe: a search a visitor typed carrying an email — the committed ledger MUST scrub it
    // (the ledger is versioned repo data — FR-016). The light request-path normalize already drops
    // the email; the offline scrub is the authoritative redactor.
    new DemandHarvester(spool).harvestSearchNoResult("contact alice@example.com about robotics roles");

    const ledger = await pipeline.rollup();

    // The ledger is the committed `.ever/demand/` artifact — versioned + diffable (FR-003).
    expect(ledger.version).toBe("2026-06-06T15:00:00.000Z");
    expect(await store.readLedger()).toEqual(ledger);
    expect(ledger.entries.length).toBeGreaterThan(0);

    // PII is GONE from every committed intent/exemplar (no raw email survives) — FR-016, NFR (privacy).
    const blob = JSON.stringify(ledger);
    expect(blob).not.toContain("alice@example.com");
    expect(blob).not.toContain("@example.com");

    // Each entry is one of the four named unmet-demand signals (never a resolved-hit) (§8.1, FR-002).
    for (const e of ledger.entries) {
      expect(["route-miss", "search-no-result", "agent-absent-resource", "low-faithfulness"]).toContain(
        e.signal,
      );
      expect(e.count).toBeGreaterThanOrEqual(1);
    }
  });

  it("SYNTHESIS proposes a GROUNDED new route for viable demand, then the runtime RENDERS it grounded (Acceptance 3–7, FR-004..010)", async () => {
    const { store, spool, pipeline } = makePipeline();

    // 1 · Genesis: the URL does not exist yet.
    const seedManifest = await pipeline.genesis(SEED);
    expect(seedManifest.routes.map((r) => r.url)).not.toContain(SYNTHESIZED_URL);

    // 2 · Harvest the unmet demand (real harvester) + 3 · roll it into the ledger.
    harvestViableDemand(spool);
    const ledger = await pipeline.rollup();

    // 4 · CLUSTER — the near-identical misses coalesce into ONE candidate (FR-004): not many proposals
    // for the same missing resource. Anomaly-gating runs inside `cluster` (organic ⇒ allowed, FR-016).
    const clusters = await pipeline.cluster(ledger);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.candidateIntent).toBe(VIABLE_INTENT);
    expect(clusters[0]!.members.length).toBeGreaterThan(1); // many misses → one cluster
    expect(clusters[0]!.weight).toBeGreaterThanOrEqual(5); // cleared the organic minDemand

    // 5 · GROUND-CHECK — the decisive yes/no against the REAL grounding + the faithfulness judge
    // (FR-005). The data CAN answer this intent faithfully.
    const check = await pipeline.groundCheck(clusters[0]!);
    expect(check.canAnswerFaithfully).toBe(true);
    expect(check.groundingQuery).toBe(VIABLE_INTENT);
    expect(check.faithfulness!).toBeGreaterThanOrEqual(0.8);

    // 6 · PROPOSE — a VIABLE check becomes a RouteProposal carrying EXACTLY {url, intent,
    // groundingQuery, layout} — a route the page tree never had, asserting no facts (FR-006).
    const proposal = await pipeline.propose(check);
    expect(isRouteProposal(proposal)).toBe(true);
    if (!isRouteProposal(proposal)) throw new Error("expected a route proposal");
    expect(proposal.url).toBe(SYNTHESIZED_URL);
    expect(proposal.intent).toBe(VIABLE_INTENT);
    expect(proposal.groundingQuery).toBe(VIABLE_INTENT); // provenance — the query that backs it
    expect(proposal.layout.kit).toBe("html");

    // 7 · GATE — preview-rendered into its OWN immutable preview URL + scored on the four evals;
    // route CREATION is held to the stricter bar and ADMITTED here (FR-008/009/011).
    const gate = await pipeline.gate(proposal);
    expect(gate.decision).toBe("admit");
    expect(gate.previewUrl).toContain(SYNTHESIZED_URL); // one immutable preview per proposal (§62)
    expect(gate.evals.policy).toBe("pass");
    expect(gate.evals.a11y).toBe("pass");
    expect(gate.evals.linkIntegrity).toBe("pass");
    // Route CREATION DEFAULT mode is `probation`: admitted at the stricter
    // bar (FR-011) and SERVES autonomously — held out of the sitemap on probation, not reviewed-PR.
    expect(gate.reviewMode).toBe("autonomous");

    // 8 · COMMIT — an admitted proposal lands as a reviewable manifest diff in `.ever/` (FR-010).
    const entry = await pipeline.commit(gate);
    expect(entry.url).toBe(SYNTHESIZED_URL);
    expect(entry.origin).toBe("synthesis"); // provenance: a synthesized route, not authored/genesis
    expect(entry.status).toBe("active");
    // Born `noindex` on probation — it serves but is held out of the sitemap until it proves out
    // (the probation indexing/promotion seam, FR-008/§14).
    expect(entry.indexing).toBe("noindex");

    // The grown manifest now contains the synthesized route alongside the genesis IA (the SHAPE grew).
    const grown = (await store.readManifest())!;
    const grownUrls = grown.routes.map((r) => r.url);
    expect(grownUrls).toContain(SYNTHESIZED_URL);
    expect(grownUrls).toContain("/a-jobs-directory"); // the genesis IA is preserved

    // ---- SERVE: a runtime built from the GROWN manifest now RESOLVES + RENDERS the new route ----
    const { runtime, onGenerate, onRetrieve } = await bootRuntimeWith(toRuntimeManifest(grown));
    const res = await runtime.handle(new Request(`https://acme.local${SYNTHESIZED_URL}`));

    // The synthesized route now RESOLVES + serves a real render (200, no error) through the SAME
    // runtime that previously route-missed it — the site grew a route from the demand it could not
    // serve (Acceptance 5, NFR-004/005).
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    expect(onRetrieve).toHaveBeenCalledTimes(1);
    expect(onGenerate).toHaveBeenCalledTimes(1);

    // And it is GROUNDED: the served HTML carries the grounded fact, inert by construction (no
    // generated <script>, never an iframe) — Principle 5, the no-thin / no-injection guardrail.
    const html = await bodyText(res);
    expect(html).toContain(GROUNDED_TITLE);
    expect(html).toContain(GROUNDED_BODY);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");

    // No content gap was logged for the viable cluster (it became a route, not a gap).
    expect(store.listGaps()).toHaveLength(0);
  });

  it("an UNVIABLE demand cluster becomes a CONTENT GAP, never a route or a thin page (Acceptance 5, FR-007/017)", async () => {
    const { store, spool, pipeline } = makePipeline();
    await pipeline.genesis(SEED);

    // Harvest demand for an intent the grounding data CANNOT back. Enough organic weight + distinct
    // exemplars + spread recency so it CLEARS the anomaly gate (we are testing the GROUNDING guardrail,
    // not the anomaly one): the cluster is allowed through, then the ground-check rejects it.
    harvestUnviableDemand(spool);

    const ledger = await pipeline.rollup();
    const clusters = await pipeline.cluster(ledger);
    expect(clusters.length).toBeGreaterThanOrEqual(1);
    const cluster = clusters.find((c) => c.candidateIntent.includes("ferrari giveaway"))!;
    expect(cluster).toBeDefined();

    // GROUND-CHECK: the grounding returns NO refs for this intent — the data demonstrably cannot
    // answer it (FR-005). The decisive boolean is false.
    const check = await pipeline.groundCheck(cluster);
    expect(check.canAnswerFaithfully).toBe(false);
    expect(check.groundingQuery).toBeUndefined();

    // PROPOSE: an unviable check becomes a ContentGap — NEVER a RouteProposal, never a page (FR-007).
    const result = await pipeline.propose(check);
    expect(isContentGap(result)).toBe(true);
    expect(isRouteProposal(result)).toBe(false);
    const gap = result as ContentGap;
    expect(gap.reason).toBe("no-backing-data"); // distinguishes "no data" from "below floor"
    expect(gap.intent).toContain("ferrari giveaway");
    expect(gap.demand).toBeGreaterThan(0); // the underlying demand stays observable for the operator

    // The gap was LOGGED to `.ever/` (the anti-thin-content surface) and NO route was committed: the
    // unviable URL never enters the manifest (the no-thin-page invariant, FR-007/017, NFR-002).
    const gaps = store.listGaps();
    expect(gaps.some((g) => g.intent.includes("ferrari giveaway"))).toBe(true);
    const manifest = (await store.readManifest())!;
    expect(manifest.routes.map((r) => r.url)).not.toContain(urlForIntent(UNVIABLE_INTENT));
  });

  it("runSynthesis runs the WHOLE offline pass: viable → committed route, unviable → gap (Acceptance 1–8 end-to-end)", async () => {
    const { store, spool, pipeline } = makePipeline();
    await pipeline.genesis(SEED);

    // BOTH demand families in one batch: a viable cluster (grounding can answer) and an unviable one.
    harvestViableDemand(spool);
    harvestUnviableDemand(spool);

    // The convenience entry point the `0 synthesize` command runs (rollup → cluster → ground-check →
    // propose/gap → gate → commit). Returns ONLY the entries committed this batch.
    const committed = await pipeline.runSynthesis();

    // Exactly ONE route was synthesized — the viable cluster — and it is the grounded URL (FR-006/010).
    expect(committed).toHaveLength(1);
    expect(committed[0]!.url).toBe(SYNTHESIZED_URL);
    expect(committed[0]!.origin).toBe("synthesis");

    // The unviable cluster degraded to a logged content gap, never a route (FR-007/017).
    expect(store.listGaps().some((g) => g.intent.includes("ferrari giveaway"))).toBe(true);

    // The committed manifest carries the genesis IA + the one synthesized route, and NOT the gap URL.
    const finalUrls = (await store.readManifest())!.routes.map((r) => r.url);
    expect(finalUrls).toContain(SYNTHESIZED_URL);
    expect(finalUrls).toContain("/a-jobs-directory");
    expect(finalUrls).not.toContain(urlForIntent(UNVIABLE_INTENT));
  });

  it("a below-floor faithfulness proposal is REJECTED at the gate and degrades to a content gap, never a thin page (Acceptance 8, FR-017)", async () => {
    // The grounding CAN retrieve refs (data exists), so the ground-check is viable and a route is
    // proposed — but the gate's proposal SCORER returns a faithfulness UNDER the stricter route bar.
    // The gate MUST reject and degrade to a content gap rather than ship a thin page (the spec edge
    // case: "preview renders but eval faithfulness sits just under threshold").
    const store = new InMemoryEverStore();
    const spool = new DemandSpool();
    const justUnder = 0.75; // >= floor (0.7) so ground-check passes; < route bar (0.8) so gate rejects
    const evals: EvalHarness = {
      async judgeFaithfulness() {
        return 0.95; // ground-check is viable (data can answer)
      },
      async scoreProposal(): Promise<ProposalEvals> {
        return { faithfulness: justUnder, policy: "pass", a11y: "pass", linkIntegrity: "pass" };
      },
    };
    const pipeline = createSynthesisPipeline({
      store,
      spool,
      grounding: makeSynthesisGrounding(),
      evals,
      preview: makeMockPreview(),
      now: () => new Date("2026-06-06T15:00:00.000Z"),
    });

    await pipeline.genesis(SEED);
    harvestViableDemand(spool);
    const committed = await pipeline.runSynthesis();

    // NOTHING was committed — the under-bar proposal was rejected (FR-008/009).
    expect(committed).toHaveLength(0);
    expect((await store.readManifest())!.routes.map((r) => r.url)).not.toContain(SYNTHESIZED_URL);

    // The real demand was NOT lost: it degraded to a logged content gap (below-faithfulness-floor),
    // never a shipped thin page — the anti-thin-content guardrail at the gate (FR-017).
    const gap = store.listGaps().find((g) => g.intent === VIABLE_INTENT);
    expect(gap).toBeDefined();
    expect(gap!.reason).toBe("below-faithfulness-floor");
  });

  it("the offline PII scrubber is load-bearing + idempotent (FR-016, the committed-ledger privacy invariant)", () => {
    // A direct unit on the REAL DefaultPiiScrubber the rollup uses before commit. The ledger is
    // versioned repo data, so secrets a visitor typed MUST be redacted before they are committed.
    const scrubber = new DefaultPiiScrubber();
    const raw = "email me at bob@acme.io or call 5551234567 about robotics roles";
    const scrubbed = scrubber.scrub(raw);

    expect(scrubbed).not.toContain("bob@acme.io");
    expect(scrubbed).not.toContain("5551234567");
    // The demand SHAPE survives (the operator still sees what was wanted) even as PII is gone.
    expect(scrubbed).toContain("robotics roles");
    // Idempotent: scrubbing twice is a fixpoint (the request path light-scrubs, the rollup re-scrubs).
    expect(scrubber.scrub(scrubbed)).toBe(scrubbed);
  });

  it("the anomaly gate BLOCKS a MANUFACTURED single-source spike from creating a route, while ORGANIC demand is admitted (Acceptance 5, FR-016)", async () => {
    // REALIZED (was TODO(M2)): the anomaly detector now exists — a deterministic, vendor-free
    // Shannon SOURCE-DIVERSITY entropy gate (`sourceDiversityEntropy` + `minSourceDiversityEntropy`,
    // default 0.5) in @ever-zero/plugin-self-building's synthesis/anomaly.ts (kept as a completion note,
    // no open deferral). This drives a MANUFACTURED
    // single-source spike AND an ORGANIC cluster through the SAME real demand → synthesis path and
    // asserts the gate damps the fabricated spike (no route) while admitting organic demand (a route).
    const { store, spool, pipeline } = makePipeline();

    // 1 · Genesis: neither URL exists yet.
    const seedManifest = await pipeline.genesis(SEED);
    const seedUrls = seedManifest.routes.map((r) => r.url);
    expect(seedUrls).not.toContain(SPIKE_URL); // the manufactured route must never appear
    expect(seedUrls).not.toContain(SYNTHESIZED_URL); // the organic route does not exist yet either

    // 2 · Harvest BOTH demand families onto the SAME serve-time spool (real harvester): a fabricated
    // single-source spike for one intent + the organic, multi-source demand for another.
    harvestManufacturedSpike(spool);
    harvestViableDemand(spool);

    // 3 · Roll the spool into the versioned ledger (real rollup, PII-scrubbed).
    const ledger = await pipeline.rollup();

    // ---- The manufactured spike's shape, as the REAL detector sees it (before the pipeline gate) ----
    // Reconstruct the spike's cluster from the committed ledger (the SAME entries the pipeline clusters)
    // and run the REAL `gateAnomaly` against it directly — proving the source-diversity heuristic is
    // the decisive block reason, not luck.
    const spikeMembers = ledger.entries.filter((e) => e.intent.includes(SPIKE_MARKER));
    const spikeWeight = spikeMembers.reduce((sum, m) => sum + m.count, 0);
    const spikeCluster: DemandCluster = {
      candidateIntent: SPIKE_INTENT,
      members: spikeMembers,
      weight: spikeWeight,
    };
    // The spike cleared the RAW organic floor (its dominant source alone is high-volume) — so it is NOT
    // blocked merely for being small; it is blocked for being SINGLE-SOURCE.
    expect(spikeCluster.weight).toBeGreaterThanOrEqual(DEFAULT_CONFIG.anomaly.minDemand);
    // It has ENOUGH distinct exemplars to escape the trivial too-few-sources damping…
    const spikeExemplars = new Set(spikeMembers.flatMap((m) => m.exemplars)).size;
    expect(spikeExemplars).toBeGreaterThanOrEqual(DEFAULT_CONFIG.anomaly.minDistinctExemplars);
    // …yet its normalized Shannon source-diversity entropy sits BELOW the floor (one source dominates).
    const spikeEntropy = sourceDiversityEntropy(spikeCluster);
    expect(spikeEntropy).toBeLessThan(DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY);

    // The decisive verdict from the REAL gate: BLOCKED, damped below minDemand, reason source-diversity.
    const verdict: AnomalyVerdict = gateAnomaly(spikeCluster, DEFAULT_CONFIG.anomaly);
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toBe("low-source-diversity"); // the source-diversity detector fired
    expect(verdict.effectiveWeight).toBeLessThan(DEFAULT_CONFIG.anomaly.minDemand); // damped, not raw

    // ---- The organic cluster's shape: high source diversity ⇒ the gate ADMITS it ----
    const organicMembers = ledger.entries.filter((e) => e.intent.startsWith("robotics engineer"));
    const organicCluster: DemandCluster = {
      candidateIntent: VIABLE_INTENT,
      members: organicMembers,
      weight: organicMembers.reduce((sum, m) => sum + m.count, 0),
    };
    expect(sourceDiversityEntropy(organicCluster)).toBeGreaterThanOrEqual(
      DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY,
    );
    const organicVerdict = gateAnomaly(organicCluster, DEFAULT_CONFIG.anomaly);
    expect(organicVerdict.allowed).toBe(true);
    expect(organicVerdict.reason).toBe("organic");

    // 4 · CLUSTER through the REAL pipeline — anomaly-gating runs INSIDE `cluster` (FR-016): the
    // fabricated spike is dropped (and logged as an anomaly-gated gap), the organic cluster survives.
    const clusters = await pipeline.cluster(ledger);
    // The manufactured spike's intent is NOT among the clusters allowed to drive creation.
    expect(clusters.some((c) => c.candidateIntent.includes(SPIKE_MARKER))).toBe(false);
    // The organic cluster IS allowed through, carrying its (organic) effective weight.
    const organic = clusters.find((c) => c.candidateIntent === VIABLE_INTENT);
    expect(organic).toBeDefined();
    expect(organic!.weight).toBeGreaterThanOrEqual(DEFAULT_CONFIG.anomaly.minDemand);

    // The blocked spike was surfaced as a content gap (observable to the operator) tagged with the
    // anomaly reason — manufactured demand is never silently dropped, just never a route (FR-016).
    const spikeGap = store.listGaps().find((g) => g.intent.includes(SPIKE_MARKER));
    expect(spikeGap).toBeDefined();
    expect(spikeGap!.exemplars.some((ex) => ex.includes("anomaly-gated:low-source-diversity"))).toBe(
      true,
    );

    // 5 · Run the rest of the REAL pass for the ALLOWED organic cluster → it proposes + commits a route.
    const check = await pipeline.groundCheck(organic!);
    expect(check.canAnswerFaithfully).toBe(true);
    const proposal = await pipeline.propose(check);
    expect(isRouteProposal(proposal)).toBe(true);
    if (!isRouteProposal(proposal)) throw new Error("expected a route proposal for organic demand");
    expect(proposal.url).toBe(SYNTHESIZED_URL);
    const gate = await pipeline.gate(proposal);
    expect(gate.decision).toBe("admit");
    const entry = await pipeline.commit(gate);
    expect(entry.url).toBe(SYNTHESIZED_URL);
    expect(entry.origin).toBe("synthesis");

    // The grown manifest carries the ORGANIC route — and NEVER the manufactured spike's URL: a
    // single-source spike alone did not move the site's shape (FR-016, the anti-astroturf invariant).
    const grownUrls = (await store.readManifest())!.routes.map((r) => r.url);
    expect(grownUrls).toContain(SYNTHESIZED_URL);
    expect(grownUrls).not.toContain(SPIKE_URL);
  });
});
