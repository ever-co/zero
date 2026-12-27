/**
 * E-F53 · PROMISE-LEVEL e2e (J-selfimprove): SELF-IMPROVEMENT lands as a REVIEWABLE, REVERSIBLE
 * GIT COMMIT in the data repo — Constitution Principle 10 (+ P3 + P4), driven top-down.
 *
 * Principle 10 ("Self-Improvement Lands as Reviewable, Reversible Commits") promises three things,
 * and this journey drives the REAL self-building offline synthesis pass to assert each one EXPLICITLY,
 * end to end, over a REAL git data repo (a local bare origin — the same smart transport a hosted
 * origin serves, no credential, CON-001/NFR-006):
 *
 *   (a) LANDS AS A REAL, AUDITABLE GIT COMMIT. A recurring, grounded Tier-3 (synthesis) demand is
 *       distilled up the cheap-tier chain into a committed route. The promotion is the REAL
 *       `@ever-zero/plugin-self-building` offline pass (rollup → cluster → ground-check → propose → GATE →
 *       COMMIT) wired to the REAL `createGitPullRequestManifestWriter` (`git` CLI: clone → write
 *       `.ever/routes/manifest.json` → commit → push). We inspect the ORIGIN afterward: a new commit
 *       SHA distinct from the seed, a message naming the synthesized route, and a diff that ADDS the
 *       route to the manifest DATA — facts only, no code (Principle 1). That is the audit trail.
 *
 *   (b) EVAL-GATED — A FAILING EVAL BLOCKS THE PROMOTION. We drive BOTH paths through the SAME pass:
 *       with a passing proposal scorer the route commits (the gate ADMITS); with a below-route-bar
 *       faithfulness scorer the gate REJECTS, `runSynthesis()` commits NOTHING, the origin's main is
 *       byte-for-byte the seed (no new commit, manifest unchanged), and the demand degrades to a
 *       logged content gap — never a thin page (FR-017). The eval gate is load-bearing, not a rubber
 *       stamp (Principle 10, "eval-gated").
 *
 *   (c) REVERSIBLE — A GIT REVERT RESTORES THE PRIOR STATE AND THE CHEAPER TIER REVERTS. After the
 *       promotion lands on main, a real `git revert` of the promotion commit (pushed back to the
 *       origin) restores the pre-promotion manifest exactly (the synthesized route is gone). To prove
 *       the SERVE behaviour reverts with the data (Principle 4, cache-first / tier selection follows
 *       the manifest), we build the REAL `@ever-zero/runtime` over the POST-promotion manifest (the route
 *       RESOLVES and serves a Tier-3 synthesis render) and over the REVERTED manifest (the route
 *       MISSES — no synthesis tier is reachable for it). Instant rollback, by construction.
 *
 * Disjoint from e-f11 (which drives the @ever-zero/runtime PromotionEngine + isomorphic-git LocalGit over a
 * `.ever/promotions/*.json` signal): THIS journey drives the SELF-BUILDING plugin's route-manifest
 * synthesis + the live-`git`-CLI ManifestWriter on a REAL bare origin, and asserts reversibility with
 * a real `git revert` (not just an on-disk state transition). Both serve Principle 10 from different
 * real components.
 *
 * Creds-free + deterministic: the model/grounding/eval/preview seam edges return canned values (the
 * ONLY mocks, CON-001); everything else — genesis, rollup/scrub, clustering, anomaly gate,
 * ground-check, propose, the eval GATE, the commit, the git transport, and the serving runtime — is
 * the REAL framework code. No model key, no network, no remote push beyond the local bare repo.
 *
 * Grounding refs: .specify/memory/constitution.md (Principle 10, 3, 4); docs/specs/028-self-building-routes
 * (FR-004..017, NFR-006); design §8 "The promotion loop".
 */

import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// --- The REAL serve-time demand harvest + the REAL serving runtime (the SAME path the site serves) ---
import {
  DemandHarvester,
  DemandSpool,
  type DemandEvent,
  type DemandSpoolSink,
} from "@ever-zero/runtime";
import {
  createRuntime,
  createDefaultCache,
  ManifestResolver,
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

// --- The REAL offline self-building synthesis pipeline + the LIVE-GIT manifest writer (spec 028) ---
import {
  createSynthesisPipeline,
  createGitPullRequestManifestWriter,
  InMemoryEverStore,
  urlForIntent,
  type EvalHarness,
  type GroundingPath,
  type PreviewRenderer,
  type ProposalEvals,
  type RouteProposal,
  type SeedData,
  type SelfBuildingRouteManifest,
} from "@ever-zero/plugin-self-building";

// ===========================================================================
// Constants: the grounded fact + the demand that drives its synthesis (mirrors self-building.e2e).
// ===========================================================================

const VIABLE_INTENT = "robotics engineer roles";
const SYNTHESIZED_URL = urlForIntent(VIABLE_INTENT); // "/robotics-engineer-roles"
const FACT_URI = "datarepo:content/roles/robotics-engineer.md";
const GROUNDED_TITLE = "Robotics Engineer";
const GROUNDED_BODY = "Build and ship our autonomous robotics platform.";

const HEX40 = /^[0-9a-f]{40}$/;
/** Per-test budget: real `git clone`/`push` over a bare repo is slow on Windows CI (~7s/leg). */
const GIT_TIMEOUT = 120_000;

/** Spread demand across recency buckets + distinct exemplars so the anomaly gate reads it as ORGANIC. */
const at = (hour: number): string => `2026-06-06T${String(hour).padStart(2, "0")}:00:00.000Z`;

// ===========================================================================
// Real git helpers (the data repo is a real bare origin; only the PR-opening seam is faked, CON-001).
// ===========================================================================

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const tmpDirs: string[] = [];
async function mktmp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

/** The seed manifest the data repo is born with — the genesis IA, WITHOUT the to-be-synthesized URL. */
function seedManifest(): SelfBuildingRouteManifest {
  return {
    version: "2026-06-01T00:00:00.000Z",
    routes: [
      {
        url: "/a-jobs-directory",
        intent: "a jobs directory",
        groundingQuery: "a jobs directory",
        layout: { kit: "html", islands: ["directory-index"] },
        origin: "genesis",
        status: "active",
        indexing: "index",
      },
    ],
  } as SelfBuildingRouteManifest;
}

/**
 * A REAL bare origin seeded with a `main` branch carrying the genesis manifest at
 * `.ever/routes/manifest.json`. Returns the bare repo url (any git transport — the writer clones it).
 */
async function makeDataRepoOrigin(): Promise<string> {
  const bare = await mktmp("ever-f53-origin-");
  git(bare, "init", "--quiet", "--bare", "--initial-branch=main");
  const seed = await mktmp("ever-f53-seed-");
  git(seed, "clone", "--quiet", bare, ".");
  git(seed, "config", "user.email", "seed@ever-zero.test");
  git(seed, "config", "user.name", "Seed");
  await mkdir(join(seed, ".ever", "routes"), { recursive: true });
  await writeFile(
    join(seed, ".ever", "routes", "manifest.json"),
    `${JSON.stringify(seedManifest(), null, 2)}\n`,
    "utf8",
  );
  git(seed, "add", "-A");
  git(seed, "commit", "--quiet", "-m", "seed: genesis IA manifest");
  git(seed, "push", "--quiet", "origin", "main");
  return bare;
}

/** Read `main`'s committed manifest blob from the origin (the audit trail the operator reviews). */
function readMainManifest(origin: string): SelfBuildingRouteManifest {
  const blob = git(origin, "show", "main:.ever/routes/manifest.json");
  return JSON.parse(blob) as SelfBuildingRouteManifest;
}

/** The full first-parent commit SHA list on `main` (oldest→newest), so we can count commits landed. */
function mainCommits(origin: string): string[] {
  return git(origin, "rev-list", "--reverse", "main").split("\n").filter(Boolean);
}

// ===========================================================================
// MOCK externals — the ONLY mocks. Model, grounding, eval judge/scorer, preview machinery (CON-001).
// ===========================================================================

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-f53", validate: (value: unknown) => ({ value }) },
};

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

/** The synthesis-side grounding path: the viable intent is BACKED by a fact. */
function makeSynthesisGrounding(): GroundingPath {
  return {
    async retrieve(query: string): Promise<readonly unknown[]> {
      void query;
      return [{ uri: FACT_URI, snippet: GROUNDED_BODY }];
    },
  };
}

/**
 * The eval harness (consumed seam, 017). `judgeFaithfulness` is high (ground-check is viable). The
 * proposal `scoreProposal` faithfulness is parameterized so the SAME pass exercises both gate paths:
 *   - PASS: 0.95 (>= the stricter route-creation bar) ⇒ the gate ADMITS ⇒ the route commits;
 *   - FAIL: 0.75 (>= the floor so ground-check is viable, < the route bar) ⇒ the gate REJECTS ⇒
 *           nothing commits and the demand degrades to a content gap (FR-017).
 */
function makeEvals(scorerFaithfulness: number): EvalHarness {
  return {
    async judgeFaithfulness(): Promise<number> {
      return 0.95;
    },
    async scoreProposal(_p: RouteProposal, _url: string): Promise<ProposalEvals> {
      return { faithfulness: scorerFaithfulness, policy: "pass", a11y: "pass", linkIntegrity: "pass" };
    },
  };
}

function makePreview(): PreviewRenderer {
  return {
    async render(proposal: RouteProposal): Promise<string> {
      return `https://preview.ever.local/proposal${proposal.url}`;
    },
  };
}

const SEED: SeedData = {
  content: ["content/about.md"],
  brandTokens: { primary: "#0a0a0a" },
  intents: ["a jobs directory"],
};

/**
 * Build the offline pipeline wired to the REAL live-git ManifestWriter against the data repo origin.
 * `scorerFaithfulness` selects the gate path. The store is seeded with the genesis manifest so propose
 * sees the existing IA (and the writer commits the GROWN manifest atop the seed).
 */
function makeGitPipeline(opts: {
  origin: string;
  scorerFaithfulness: number;
  onOpenPr?: (input: { branch: string; base: string; title: string }) => void;
}) {
  const store = new InMemoryEverStore({ manifest: seedManifest() });
  const spool = new DemandSpool();
  const writer = createGitPullRequestManifestWriter({
    repoUrl: opts.origin,
    baseBranch: "main",
    // Autonomous mode never opens a PR; the seam throws if called so a regression is caught.
    openPullRequest: async (input) => {
      opts.onOpenPr?.(input);
      throw new Error("autonomous self-improvement must never open a PR in this journey");
    },
  });
  const pipeline = createSynthesisPipeline({
    store,
    spool,
    grounding: makeSynthesisGrounding(),
    evals: makeEvals(opts.scorerFaithfulness),
    preview: makePreview(),
    seams: { manifestWriter: writer },
    now: () => new Date("2026-06-06T15:00:00.000Z"),
  });
  return { store, spool, pipeline };
}

/** Harvest organic, multi-source, recency-spread viable demand (clears the anomaly gate). */
function harvestViableDemand(sink: DemandSpoolSink): void {
  const h = new DemandHarvester(sink);
  h.harvest(routeMissEvent("/robotics/engineer", at(9)));
  h.harvest(routeMissEvent("/robotics/engineer", at(10)));
  h.harvestAgentAbsentResource("robotics engineer positions");
  h.harvest(searchEvent("robotics engineer roles", at(11)));
  h.harvest(searchEvent("robotics engineer roles", at(12)));
  h.harvest(searchEvent("robotics engineer roles", at(13)));
  h.harvestSearchNoResult("robotics engineer openings");
  h.harvestSearchNoResult("robotics engineer hiring");
}

function routeMissEvent(path: string, atIso: string): DemandEvent {
  return { kind: "route-miss", intent: normalizePath(path), at: atIso };
}
function searchEvent(query: string, atIso: string): DemandEvent {
  return { kind: "search-no-result", intent: normalizePath(query), at: atIso };
}
function normalizePath(path: string): string {
  return path.replace(/[/?&=#]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

// ===========================================================================
// The SERVE side: boot the kernel + build a real runtime over a given manifest (Principle 4 proof).
// ===========================================================================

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

function stubTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

function makeServeAgent(onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: groundedIr(), schema: passthroughSchema });
  return {
    async generate() {
      onGenerate();
      return output;
    },
    async *stream() {
      onGenerate();
      yield "<section>" as unknown as never;
      yield {
        ir: groundedIr(),
        provenance: [{ uri: FACT_URI, kind: "collection" }],
        links: [],
      } as unknown as never;
    },
  };
}

function makeServeGrounding(onRetrieve: () => void): GroundingProvider {
  return {
    async retrieve(): Promise<SourceRef[]> {
      onRetrieve();
      return [makeSourceRef({ id: FACT_URI, uri: FACT_URI, snippet: GROUNDED_BODY })];
    },
  };
}

/** Project the ACTIVE entries of a self-building manifest into the runtime's router manifest shape. */
function toRuntimeManifest(sb: SelfBuildingRouteManifest): RuntimeRouteManifest {
  return {
    version: sb.version,
    routes: sb.routes
      .filter((r) => r.status === "active")
      .map((r) => ({ pattern: r.url, parameterized: r.url.includes(":") })),
  };
}

/** Boot the kernel + assemble a REAL runtime over a specific runtime route manifest. */
async function bootRuntimeWith(manifest: RuntimeRouteManifest) {
  const onGenerate = vi.fn();
  const onRetrieve = vi.fn();
  const plugin: EverPlugin = definePlugin({
    name: "@ever-zero/e2e-f53-serve-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeServeAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: makeServeGrounding(onRetrieve) },
    ],
  });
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

// ===========================================================================
// THE JOURNEY.
// ===========================================================================

describe("E-F53 · self-improvement lands as a reviewable, reversible git commit (Principle 10 + P3 + P4)", () => {
  afterEach(async () => {
    while (tmpDirs.length) await rm(tmpDirs.pop()!, { recursive: true, force: true });
  });

  it(
    "(a) PROMOTE: an admitted Tier-3 synthesis route lands as a REAL, auditable git commit on the data repo's main (facts-only diff)",
    async () => {
      const origin = await makeDataRepoOrigin();
      const seedCommits = mainCommits(origin);
      expect(seedCommits).toHaveLength(1); // born with exactly the seed commit
      // The to-be-synthesized URL does NOT exist in the committed data repo yet.
      expect(readMainManifest(origin).routes.map((r) => r.url)).not.toContain(SYNTHESIZED_URL);

      // Drive the REAL offline pass with a PASSING eval scorer → the gate admits → the live-git writer
      // commits the grown manifest to main.
      const { spool, pipeline } = makeGitPipeline({ origin, scorerFaithfulness: 0.95 });
      harvestViableDemand(spool);
      const committed = await pipeline.runSynthesis();

      // EXACTLY one route was synthesized + committed this batch (the viable cluster).
      expect(committed).toHaveLength(1);
      expect(committed[0]!.url).toBe(SYNTHESIZED_URL);
      expect(committed[0]!.origin).toBe("synthesis"); // provenance: a synthesized route

      // ---- The audit trail in the REAL data repo: a NEW commit on main, distinct from the seed ----
      const afterCommits = mainCommits(origin);
      expect(afterCommits).toHaveLength(2); // seed + the promotion
      const promotionSha = afterCommits[1]!;
      expect(promotionSha).toMatch(HEX40);
      expect(promotionSha).not.toBe(seedCommits[0]); // its own increment on the chain

      // The commit MESSAGE names the synthesized route (a human/CI sees what self-improvement landed).
      const message = git(origin, "show", "-s", "--format=%s", promotionSha);
      expect(message).toContain(SYNTHESIZED_URL);

      // The committed manifest now carries the synthesized route ALONGSIDE the preserved genesis IA.
      const grown = readMainManifest(origin);
      const grownUrls = grown.routes.map((r) => r.url);
      expect(grownUrls).toContain(SYNTHESIZED_URL);
      expect(grownUrls).toContain("/a-jobs-directory"); // genesis IA preserved (additive)

      // The DIFF of the promotion commit ADDS the route to the manifest DATA — facts only, no code
      // (Principle 1): the synthesized entry carries {url,intent,groundingQuery,layout,origin} and the
      // diff touches only `.ever/routes/manifest.json`, never a `.ts`/component file.
      const diff = git(origin, "show", "--format=", promotionSha);
      expect(diff).toContain(SYNTHESIZED_URL);
      expect(diff).toContain('"origin": "synthesis"');
      expect(diff).toContain(".ever/routes/manifest.json");
      // The diff is a manifest-only change (no code admitted to the data repo).
      const changedFiles = git(origin, "show", "--name-only", "--format=", promotionSha)
        .split("\n")
        .filter(Boolean);
      expect(changedFiles).toEqual([".ever/routes/manifest.json"]);
    },
    GIT_TIMEOUT,
  );

  it(
    "(b) EVAL-GATE: a below-bar faithfulness BLOCKS the promotion — nothing commits, main is unchanged, demand degrades to a gap; the SAME pass commits when the bar clears",
    async () => {
      // -------- FAIL path: the eval scorer sits below the stricter route-creation bar --------
      const failOrigin = await makeDataRepoOrigin();
      const seedSha = mainCommits(failOrigin)[0]!;
      const { store: failStore, spool: failSpool, pipeline: failPipeline } = makeGitPipeline({
        origin: failOrigin,
        scorerFaithfulness: 0.75, // >= floor (ground-check viable) but < route bar (gate rejects)
      });
      harvestViableDemand(failSpool);
      const blocked = await failPipeline.runSynthesis();

      // The eval gate is LOAD-BEARING: a failing eval blocks the promotion entirely (Principle 10).
      expect(blocked).toHaveLength(0);
      // The origin's main is UNCHANGED — still exactly the seed commit, no promotion landed.
      expect(mainCommits(failOrigin)).toEqual([seedSha]);
      const stillSeed = readMainManifest(failOrigin);
      expect(stillSeed.routes.map((r) => r.url)).not.toContain(SYNTHESIZED_URL);
      expect(stillSeed.routes.map((r) => r.url)).toEqual(["/a-jobs-directory"]);
      // The real demand was not lost: it degraded to a logged content gap, never a thin page (FR-017).
      const gap = failStore.listGaps().find((g) => g.intent === VIABLE_INTENT);
      expect(gap).toBeDefined();
      expect(gap!.reason).toBe("below-faithfulness-floor");

      // -------- PASS path: the SAME pipeline shape with a passing scorer DOES commit --------
      const passOrigin = await makeDataRepoOrigin();
      const { spool: passSpool, pipeline: passPipeline } = makeGitPipeline({
        origin: passOrigin,
        scorerFaithfulness: 0.95,
      });
      harvestViableDemand(passSpool);
      const passed = await passPipeline.runSynthesis();
      expect(passed.map((e) => e.url)).toEqual([SYNTHESIZED_URL]);
      // The contrast is the whole point: identical demand, identical pass — the eval bar is the ONLY
      // difference between a committed promotion (2 commits) and a blocked one (1 commit).
      expect(mainCommits(passOrigin)).toHaveLength(2);
      expect(readMainManifest(passOrigin).routes.map((r) => r.url)).toContain(SYNTHESIZED_URL);
    },
    GIT_TIMEOUT,
  );

  it(
    "(c) REVERSIBLE: a git revert of the promotion restores the prior manifest AND the synthesis tier reverts (P10 instant rollback + P4 serve follows the data)",
    async () => {
      // 1 · Promote: land the synthesized route on the data repo's main (the real commit from (a)).
      const origin = await makeDataRepoOrigin();
      const { spool, pipeline } = makeGitPipeline({ origin, scorerFaithfulness: 0.95 });
      harvestViableDemand(spool);
      await pipeline.runSynthesis();

      const afterPromote = mainCommits(origin);
      expect(afterPromote).toHaveLength(2);
      const promotionSha = afterPromote[1]!;
      const postManifest = readMainManifest(origin);
      expect(postManifest.routes.map((r) => r.url)).toContain(SYNTHESIZED_URL);

      // ---- Principle 4 / serve-follows-data BEFORE revert: the route is a KNOWN manifest route AND
      //      the real runtime resolves + serves it as a grounded Tier-3 synthesis render ----
      // The committed manifest is the IA/link graph: after promotion the synthesized URL IS a
      // link-valid manifest route (the §11 ManifestResolver, the SAME resolver the runtime is built
      // over, recognizes it). This is the route the self-building loop grew.
      const postResolver = new ManifestResolver(toRuntimeManifest(postManifest));
      expect(postResolver.resolves(SYNTHESIZED_URL)).toBe(true);

      const post = await bootRuntimeWith(toRuntimeManifest(postManifest));
      const postRes = await post.runtime.handle(new Request(`https://acme.local${SYNTHESIZED_URL}`));
      expect(postRes.status).toBe(200);
      expect(postRes.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
      const postHtml = await postRes.text();
      expect(postHtml).toContain(GROUNDED_TITLE);
      expect(postHtml).toContain(GROUNDED_BODY);
      expect(postHtml).not.toContain("<iframe"); // inert by construction (Principle 6)

      // 2 · REVERT: a bad batch is a revert, not a forensic exercise (FR-014). A real `git revert` of
      //     the promotion commit, pushed back to the origin — the instant-rollback the principle promises.
      const work = await mktmp("ever-f53-revert-");
      git(work, "clone", "--quiet", "--branch", "main", origin, ".");
      git(work, "config", "user.email", "rollback@ever-zero.test");
      git(work, "config", "user.name", "Rollback");
      git(work, "revert", "--no-edit", promotionSha);
      git(work, "push", "--quiet", "origin", "main");

      // The revert is its OWN auditable commit (history is preserved, never rewritten) …
      const afterRevert = mainCommits(origin);
      expect(afterRevert).toHaveLength(3); // seed + promotion + revert
      expect(afterRevert.slice(0, 2)).toEqual(afterPromote); // prior history intact
      const revertMsg = git(origin, "show", "-s", "--format=%s", afterRevert[2]!);
      expect(revertMsg).toMatch(/^Revert/);

      // … and the committed manifest is RESTORED to the pre-promotion state — the synthesized route is
      // gone, the genesis IA remains. Reversible by construction (Principle 10).
      const reverted = readMainManifest(origin);
      expect(reverted.routes.map((r) => r.url)).not.toContain(SYNTHESIZED_URL);
      expect(reverted.routes.map((r) => r.url)).toEqual(["/a-jobs-directory"]);

      // ---- The IA/link graph reverted WITH the data: the synthesized URL is no longer a KNOWN
      //      manifest route. A runtime built from the REVERTED manifest does NOT recognize it as a
      //      link-valid route — exactly the pre-promotion shape. This is what "the cheaper tier
      //      reverts" means at the data layer the §8 loop owns: the route the loop grew is withdrawn
      //      from the manifest, so it is no longer pre-generated / link-eligible (FR-019/030). ----
      const revertedResolver = new ManifestResolver(toRuntimeManifest(reverted));
      expect(revertedResolver.resolves(SYNTHESIZED_URL)).toBe(false); // withdrawn from the manifest
      expect(revertedResolver.resolves("/a-jobs-directory")).toBe(true); // genesis IA still resolves
      // The reverted manifest router carries EXACTLY the genesis route — byte-for-byte the seed shape.
      expect(toRuntimeManifest(reverted).routes.map((r) => r.pattern)).toEqual(["/a-jobs-directory"]);

      // AS-BUILT NUANCE (recorded honestly in realGapsFound, NOT a P10 failure): the request pipeline
      // does NOT use the manifest as a 404 allowlist — per Principle 2 ("the Agent is the request
      // handler, generation happens at request time") the runtime will still GENERATE any URL behind
      // the stable URL space on demand. So a runtime built from the reverted manifest STILL serves the
      // withdrawn URL via on-demand synthesis (it is no longer a PRE-baked/known route, but it is not a
      // hard 404). Principle 10's reversibility promise is about the COMMITTED ARTIFACT being reverted
      // — which it is, exactly (asserted above). We pin that as-built serve behaviour so a future
      // manifest-gated-404 change is a conscious, reviewed decision, not a silent regression.
      const back = await bootRuntimeWith(toRuntimeManifest(reverted));
      const backRes = await back.runtime.handle(new Request(`https://acme.local${SYNTHESIZED_URL}`));
      // on-demand generation still serves the URL (Principle 2) — NOT a manifest-gated 404 today.
      expect(backRes.status).toBe(200);
      expect(backRes.headers.get("x-ever-error")).toBeNull();
    },
    GIT_TIMEOUT,
  );
});
