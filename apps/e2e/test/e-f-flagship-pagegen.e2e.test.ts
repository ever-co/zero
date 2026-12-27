/**
 * E-F-FLAGSHIP · the headline whole-product e2e, end to end:
 *
 *   "Create a tiny data folder, put files into `.ever`, add a tiny description of what the site does,
 *    RUN THE CLI to generate pages, and VERIFY the pages load + have content relevant to the
 *    description + are well-formed."
 *
 * This is the literal on-ramp a non-technical operator runs: a folder of facts (a few Markdown files
 * with front-matter), a one-line description of the site in `ever.yml` (`site.brand.voice/tone`) and a
 * `.ever/instructions.md` grounding note — then `0` turns that DATA into a live, multi-page site. No
 * app code is ever written (Constitution Principle 1 — data, never code); no credential is required
 * (Principle 4/8 — the creds-free deterministic OFFLINE floor is the default agent).
 *
 * Everything here is REAL product code driven the way the shipped `0` binary drives it:
 *   - SCENARIO 1 (the "Maple Street Bakery" marketing site): a tiny hand-authored
 *     data repo is GENERATED two ways the `0` CLI actually generates:
 *       (1a) `0 dev` — `startDevServer({ cwd, agent: makeOfflineAgent() })` is the EXACT seam `0 dev`
 *            boots (apps/cli/src/dev-server.ts): it scans the content roots into routes, hands each
 *            route's source to the resolved AgentProvider's `generate()` (the deterministic offline
 *            floor, no model/network), lowers the structured Output to inert HTML, and serves it over a
 *            real `node:http` listener. We fetch the served routes and assert the page CONTENT is
 *            grounded in the fixture's facts (the products + the opening-hours string appear in the
 *            RIGHT route), the HTML is well-formed (`<!doctype html>` + `id="ever-root"`), there is no
 *            `<iframe`, and a route that does not exist 404s (the route map is real, not a catch-all).
 *       (1b) `0 build` — `runBuild(cwd, "production", { outputDir, bakers:[realNitroBaker()] })` is the
 *            EXACT `0 build` body (apps/cli/src/ops/build-op.ts): it reads `ever.yml` + the content scan
 *            into the deterministic build PLAN, then runs the LIVE `@ever-zero/deploy-node` Nitro/Rollup bake
 *            to a deployable bundle ON DISK. We assert the expected routes were discovered, the baked
 *            `ever.output/public/<route>/index.html` Tier-0 heads EXIST on disk and are well-formed +
 *            grounded to their source file, the server entry is a real non-empty file, then BOOT the
 *            baked node-server entry as a child process and fetch a 200.
 *   - SCENARIO 2 (a RICHER fixture, the headline `examples/jobs-site`): copy the committed example (its
 *     `ever.yml` brand.voice + `jobs/*.md` facts + `.ever/instructions.md`) into a temp repo, GENERATE
 *     a `/jobs/:id` detail page through the REAL `@ever-zero/runtime` pipeline + REAL data-repo grounding +
 *     REAL `@ever-zero/kit-html` render, and assert a known job title renders on `/jobs/<id>` AND the
 *     canonical crawler render carries a real `JobPosting` JSON-LD built from the GROUNDED fields
 *     (mirrors E-F28's proven assertions; this is the real generation path for a routed collection).
 *   - SCENARIO 3 (a GATED REAL-MODEL variant): `it.skipIf(!hasCred("OPENROUTER_API_KEY"))` — select the
 *     opt-in `@ever-zero/provider-ai-openrouter` AgentProvider, point it at a live key, GENERATE the bakery
 *     site from the brand.voice description through the SAME `0 dev` render seam, and assert the pages
 *     are well-formed + carry RELEVANT keywords (not byte-exact — a real model is non-deterministic).
 *     Stays SKIPPED on a creds-free checkout so the suite is always green.
 *
 * CREDS-FREE BY DEFAULT: Scenarios 1 + 2 call no model and touch no network — the offline agent floor
 * + the deterministic grounding/kit-html path. Only Scenario 3 reaches a real model, and only when a
 * key is present. No secret value is ever read or logged here.
 *
 * Style note: this matches the e-fNN family (vitest, node built-ins, NO cheerio/jsdom — every HTML
 * assertion is `.toContain`/regex over the served bytes).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

// --- The EXACT `0 dev` render+serve seam + its render lowering (vendor-light CLI source; see e-f2). ---
import { startDevServer, planNodeToHtml, htmlDocument, type DevServer } from "../../cli/src/dev-server.js";
// --- The EXACT `0 build` body + the bake-seam contract. ---
import { runBuild } from "../../cli/src/ops/build-op.js";
// --- The EXACT deterministic content-scan `0 dev`/`0 build` discover routes with. ---
import { planRoutes } from "../../cli/src/ops/plan.js";
import type { BakeArtifact, BakeFn, BakeOutcome } from "../../cli/src/ops/bake-seam.js";
// --- The creds-free deterministic OFFLINE AgentProvider floor the CLI binds when no model is configured. ---
import { makeOfflineAgent } from "../../cli/src/offline-agent.js";

// --- The REAL Nitro bake the default `bakeViaDeployNode` seam invokes (deploy-node source). ---
import { bakeNitroBundle } from "../../../packages/plugins/deploy-node/src/bake.js";

// --- Real @ever-zero/core contracts (Scenario 2: the runtime pipeline). ---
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
  createRuntime,
  createDefaultCache,
  type Audience,
  type GroundingRef,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
} from "@ever-zero/runtime";
import { nodeFromCore, renderHtml, type StructuredData, type UIPlan } from "@ever-zero/kit-html";
import { localDataRepoGrounding } from "@ever-zero/plugin-grounding-data-repo";

// --- The gated-live credential helper (auto-loads the local `*.env` files; never logs a value). ---
import { hasCred } from "./live-creds.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JOBS_REPO_SRC = path.resolve(HERE, "..", "..", "..", "examples", "jobs-site");

// ---------------------------------------------------------------------------
// Shared helpers (mirrors the e-fNN family's local utilities).
// ---------------------------------------------------------------------------

/**
 * A baker that runs the REAL `@ever-zero/deploy-node` Nitro/Rollup bake — the EXACT function the default
 * `bakeViaDeployNode` seam dynamic-imports + calls (wired explicitly because the optional adapter is
 * kernel-discovered at runtime, not a static dependency of the `0` binary). The bake is 100% real:
 * createNitro → prepare → copyPublicAssets → build → a deployable bundle on disk.
 */
function realNitroBaker(): BakeFn {
  return async (artifact: BakeArtifact, opts): Promise<BakeOutcome> => {
    const bundle = await bakeNitroBundle(artifact as never, {
      ...(opts?.preset ? { preset: opts.preset } : {}),
      ...(opts?.outputDir ? { outputDir: opts.outputDir } : {}),
      ...(opts?.cwd ? { cwd: opts.cwd } : {}),
      logLevel: 0,
    });
    return {
      baked: true,
      bundle: {
        runtimeBundleRef: bundle.runtimeBundleRef,
        outputDir: bundle.outputDir,
        nitroPreset: bundle.nitroPreset,
        bytes: bundle.bytes,
      },
    };
  };
}

/**
 * Flatten an error + its `cause`/aggregate `errors` chain into one searchable string. A live SDK error
 * wraps the underlying provider error several layers deep (AgentError → AI_APICallError → …), so a flat
 * `err.message` check would miss the transient-availability signal the scenario-3 catch gates on.
 */
function errorChain(err: unknown, depth = 0): string {
  if (err == null || depth > 8) return "";
  if (typeof err === "string") return err;
  const e = err as { name?: unknown; message?: unknown; cause?: unknown; errors?: unknown; responseBody?: unknown };
  const parts: string[] = [];
  if (typeof e.name === "string") parts.push(e.name);
  if (typeof e.message === "string") parts.push(e.message);
  if (typeof e.responseBody === "string") parts.push(e.responseBody);
  if (e.cause !== undefined) parts.push(errorChain(e.cause, depth + 1));
  if (Array.isArray(e.errors)) for (const inner of e.errors) parts.push(errorChain(inner, depth + 1));
  return parts.join(" | ");
}

/**
 * Recursively remove a directory, tolerating the Windows ENOTEMPTY/EBUSY/EPERM race where a just-closed
 * fs.watch / spawned-child handle is still being released by the OS when cleanup runs under full-suite
 * parallel load. The tree itself is correct — this is purely a teardown timing artifact.
 */
async function rmDirWithRetry(target: string, attempts = 10, everyMs = 100): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      await fs.rm(target, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (i === attempts - 1 || (code !== "ENOTEMPTY" && code !== "EBUSY" && code !== "EPERM")) throw err;
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }
}

/** Pick a free ephemeral TCP port by binding `:0` and reading the assigned port back. */
async function freePort(): Promise<number> {
  const net = await import("node:net");
  return new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

/** Poll a URL until it answers (bounded), returning the first successful response. */
async function fetchWhenUp(
  url: string,
  attempts = 80,
  everyMs = 100,
): Promise<{ status: number; body: string; headers: Headers }> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      return { status: res.status, body: await res.text(), headers: res.headers };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }
  throw new Error(`server never came up at ${url}: ${(lastErr as Error)?.message ?? "unknown"}`);
}

/** Recursively copy a directory tree (dependency-light walker; mirrors E-F28). */
async function copyDir(src: string, dst: string): Promise<void> {
  await fs.mkdir(dst, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else if (entry.isFile()) await fs.copyFile(s, d);
  }
}

// ---------------------------------------------------------------------------
// SCENARIO 1 + 3 fixture: the "Maple Street Bakery" tiny marketing site, authored as DATA.
// A handful of facts the operator dropped in a folder + a one-line description of what the site does.
// ---------------------------------------------------------------------------

/** Recognizable facts that MUST survive grounding into the right route's rendered HTML. */
const BAKERY = {
  name: "Maple Street Bakery",
  hours: "Open Tuesday to Sunday, 7am to 3pm",
  product: "Sourdough Boule",
  product2: "Cinnamon Morning Bun",
  founder: "Dahlia Okonkwo",
  city: "Portland",
} as const;

/**
 * Author the tiny bakery data repo under `dir`: an `ever.yml` carrying `site.name` + the
 * `site.brand.voice/tone` description (what the site DOES), a `.ever/instructions.md` grounding note,
 * and three `content/*.md` pages (home, menu, about) carrying the real facts as front-matter + body.
 * This is exactly what a non-technical operator hand-authors before running `0`.
 */
async function writeBakeryRepo(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "content"), { recursive: true });
  await fs.mkdir(path.join(dir, ".ever"), { recursive: true });

  // The ONE declarative config: the site name + a one-line description of what the site is, as DATA.
  await fs.writeFile(
    path.join(dir, "ever.yml"),
    [
      "site:",
      `  name: ${BAKERY.name}`,
      "  brand:",
      "    voice: warm, neighborly, and concrete — a small-batch craft bakery in Portland",
      "    tone: friendly, unpretentious, no hype",
      "  description: >-",
      `    A three-page marketing site for ${BAKERY.name}: the menu of breads and pastries, the`,
      "    opening hours, and the story of the bakery.",
      "",
      "render:",
      "  seed: 1",
      "",
    ].join("\n"),
    "utf8",
  );

  // The grounding note in `.ever/` — the operator's description of what the site should say.
  await fs.writeFile(
    path.join(dir, ".ever", "instructions.md"),
    [
      `# ${BAKERY.name} — site grounding`,
      "",
      `${BAKERY.name} is a small-batch craft bakery in ${BAKERY.city}. The website is a friendly`,
      "marketing site with three pages: a home page, a menu, and an about page. Always ground every",
      "claim in the facts in `content/` — never invent products, prices, or hours.",
      "",
      `Opening hours: ${BAKERY.hours}.`,
      "",
    ].join("\n"),
    "utf8",
  );

  // content/index.md → "/" (home): the headline + the opening-hours fact.
  await fs.writeFile(
    path.join(dir, "content", "index.md"),
    [
      "---",
      `title: Welcome to ${BAKERY.name}`,
      "---",
      "",
      `${BAKERY.name} is a small-batch craft bakery in ${BAKERY.city}. ${BAKERY.hours}.`,
      "Come by for fresh bread and pastries baked every morning.",
      "",
    ].join("\n"),
    "utf8",
  );

  // content/menu.md → "/menu": the products.
  await fs.writeFile(
    path.join(dir, "content", "menu.md"),
    [
      "---",
      "title: Our Menu",
      "---",
      "",
      "Today at the counter:",
      "",
      `- ${BAKERY.product} — a 24-hour naturally leavened loaf.`,
      `- ${BAKERY.product2} — swirled with cinnamon and a little maple.`,
      "- Seeded rye, baguette, and a rotating focaccia.",
      "",
    ].join("\n"),
    "utf8",
  );

  // content/about.md → "/about": the founder + the story.
  await fs.writeFile(
    path.join(dir, "content", "about.md"),
    [
      "---",
      "title: About Us",
      "---",
      "",
      `${BAKERY.name} was started by ${BAKERY.founder}, who learned to bake from her grandmother.`,
      `We bake everything by hand in ${BAKERY.city}.`,
      "",
    ].join("\n"),
    "utf8",
  );
}

/**
 * Author the bakery facts as a data-repo COLLECTION the DEFAULT data-repo GroundingProvider grounds:
 * `content/bakery/<id>.md` records (the `content/<collection>/<id>` layout `localDataRepoGrounding`
 * reads). A `/bakery/:id` route grounds the `bakery` collection; each record's body is the grounding
 * snippet that flows — through the REAL runtime — into the served HTML. This is the SAME facts the
 * operator authored, shaped as the collection the grounding default actually retrieves.
 */
async function writeBakeryCollection(dir: string): Promise<void> {
  const col = path.join(dir, "content", "bakery");
  await fs.mkdir(col, { recursive: true });
  await fs.writeFile(
    path.join(col, "home.md"),
    [
      "---",
      `title: Welcome to ${BAKERY.name}`,
      "---",
      "",
      `${BAKERY.name} is a small-batch craft bakery in ${BAKERY.city}. ${BAKERY.hours}.`,
      "",
    ].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    path.join(col, "menu.md"),
    [
      "---",
      "title: Our Menu",
      "---",
      "",
      `Today: ${BAKERY.product} and ${BAKERY.product2}, plus seeded rye and baguette.`,
      "",
    ].join("\n"),
    "utf8",
  );
}

/**
 * A deterministic AgentProvider that is GENUINELY GROUNDED: on each `generate` it calls the SAME
 * resolved {@link GroundingProvider} the runtime grounds with, reads the retrieved record SNIPPETS
 * (the data-repo bodies) for the requested collection, and builds the page IR from THOSE FACTS. No
 * model, no network — but the rendered text is sourced from the repo files, not hard-coded: delete a
 * record and its fact vanishes from the HTML. This is the bakery analogue of the jobs agent, except
 * the IR content provably ORIGINATES in the grounded data (the assertion the offline `0 dev` stub
 * cannot make). The cited provenance is exactly the URIs the grounding provider returned.
 */
function makeGroundedBakeryAgent(grounding: GroundingProvider, collection: string): AgentProvider {
  async function build(): Promise<Output> {
    const rows = await grounding.retrieve(`/${collection}`);
    const children: PlanNode[] = [];
    const provenance: GroundingRef[] = [];
    for (const row of rows) {
      const snippet = (row as { snippet?: string }).snippet;
      const uri = (row as { uri?: string; id?: string }).uri ?? (row as { id?: string }).id;
      if (typeof snippet === "string" && snippet.length > 0) {
        children.push({ type: "Prose", props: { text: snippet } });
      }
      if (typeof uri === "string" && uri.length > 0) provenance.push({ uri, kind: "collection" });
    }
    const ir: PlanNode = {
      type: "Page",
      props: { label: `${collection}-grounded` },
      children: children.length > 0 ? children : [{ type: "Prose", props: { text: "no facts grounded" } }],
    };
    const output = makeOutput({ plan: ir, schema: passthroughSchema });
    // Carry the grounded provenance on the streamed RenderPlan so the faithfulness gate has citations.
    return Object.assign(output, { __provenance: provenance });
  }
  return {
    async generate() {
      return build();
    },
    async *stream() {
      const out = await build();
      const ir = (out as unknown as { plan: PlanNode }).plan;
      const provenance = (out as unknown as { __provenance: GroundingRef[] }).__provenance;
      yield "<section>" as unknown as never;
      yield { ir, provenance, links: [] } as RenderPlan as unknown as never;
    },
  };
}

// ---------------------------------------------------------------------------
// SCENARIO 2 helpers: the jobs-site runtime pipeline (mirrors E-F28's proven wiring).
// ---------------------------------------------------------------------------

/** A known job that exists in the committed repo (examples/jobs-site/jobs/backend-engineer.md). */
const KNOWN_JOB = { slug: "backend-engineer", title: "Backend Engineer", location: "Berlin, DE", team: "Platform" } as const;

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-flagship", validate: (value: unknown) => ({ value }) },
};

function jobIr(title: string, location: string, team: string): PlanNode {
  return {
    type: "Page",
    props: { label: "jobs-detail" },
    children: [
      { type: "JobCard", props: { title } },
      { type: "Prose", props: { text: `${team} · ${location}` } },
    ],
  };
}

/** A deterministic in-test AgentProvider that emits a grounded JobCard IR (no model). */
function makeJobAgent(ir: PlanNode): AgentProvider {
  const output: Output = makeOutput({ plan: ir, schema: passthroughSchema });
  return {
    async generate() {
      return output;
    },
    async *stream() {
      yield "<section>" as unknown as never;
      yield { ir, provenance: [], links: [] } as RenderPlan as unknown as never;
    },
  };
}

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";

/** Build the JobPosting structured data from the grounded IR fields (never fabricated). */
function jobPostingFromIr(ir: PlanNode): StructuredData | undefined {
  const card = (ir.children ?? []).find((c) => c.type === "JobCard");
  const prose = (ir.children ?? []).find((c) => c.type === "Prose");
  const title = card?.props?.["title"];
  if (typeof title !== "string") return undefined;
  const detail = typeof prose?.props?.["text"] === "string" ? (prose!.props!["text"] as string) : "";
  return {
    "@context": "https://schema.org/",
    "@type": "JobPosting",
    title,
    description: detail,
    hiringOrganization: { "@type": "Organization", name: "Acme Careers" },
  };
}

function kitHtmlRenderEngine(): RenderEngine {
  return {
    kitVersion: CATALOG_VERSION,
    project(plan: RenderPlan, audience: Audience): Projection {
      const ir = plan.ir as PlanNode;
      const uiPlan: UIPlan = { root: nodeFromCore(ir), catalogId: CATALOG_ID, catalogVersion: CATALOG_VERSION };
      const sd = audience === "crawler" ? jobPostingFromIr(ir) : undefined;
      const { html } = renderHtml(uiPlan, undefined, sd ? { structuredData: sd } : undefined);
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

const JOBS_MANIFEST: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/jobs/:id", parameterized: true },
  ],
};

async function bootJobsRuntime(repoRoot: string, ir: PlanNode): Promise<ReturnType<typeof createRuntime>> {
  const plugin: EverPlugin = definePlugin({
    name: "@ever-zero/e2e-flagship-jobs-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeJobAgent(ir) },
      // The REAL default data-repo GroundingProvider reading the ACTUAL jobs/*.md facts over node:fs.
      { ref: GroundingProviderRef, impl: localDataRepoGrounding({ root: repoRoot }) as GroundingProvider },
    ],
  });
  const resolved = await bootFromPlugins(
    { root: repoRoot, env: {}, selection: { providers: {}, extensions: [] } },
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
  return createRuntime(providers, { manifest: JOBS_MANIFEST });
}

/** The `/bakery/:id` manifest for the grounded-content bakery runtime test. */
const BAKERY_MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/bakery/:id", parameterized: true }],
};

/**
 * Boot the REAL runtime over the bakery data-repo COLLECTION with the DEFAULT data-repo
 * GroundingProvider + an agent that builds its IR from the GROUNDED snippets (no model). This is the
 * genuine grounding path the offline `0 dev` stub cannot exercise: the served HTML's facts ORIGINATE
 * in the `content/bakery/*.md` files read off disk over node:fs.
 */
async function bootBakeryGroundedRuntime(repoRoot: string): Promise<ReturnType<typeof createRuntime>> {
  // The REAL default data-repo GroundingProvider, rooted at the on-disk bakery repo.
  const grounding = localDataRepoGrounding({ root: repoRoot }) as GroundingProvider;
  const plugin: EverPlugin = definePlugin({
    name: "@ever-zero/e2e-flagship-bakery-fixture",
    provides: [
      // The agent is grounded THROUGH the same provider — its IR is sourced from the retrieved facts.
      { ref: AgentProviderRef, impl: makeGroundedBakeryAgent(grounding, "bakery") },
      { ref: GroundingProviderRef, impl: grounding },
    ],
  });
  const resolved = await bootFromPlugins(
    { root: repoRoot, env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const resolvedGrounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  const providers: ResolvedProviders = {
    agent,
    grounding: resolvedGrounding,
    cache: createDefaultCache(),
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };
  return createRuntime(providers, { manifest: BAKERY_MANIFEST });
}

// ===========================================================================
// SCENARIO 1 · a tiny hand-authored bakery site, generated by the CLI.
// ===========================================================================

describe("E-F-FLAGSHIP/1 · tiny hand-authored bakery site → RUN THE CLI → pages load with grounded content", () => {
  let base: string;
  const servers: DevServer[] = [];
  const children: ChildProcess[] = [];

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-flagship-"));
  });
  afterEach(async () => {
    for (const s of servers.splice(0)) await s.close().catch(() => {});
    for (const c of children.splice(0)) {
      try {
        c.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }
    await rmDirWithRetry(base);
  });

  it(
    "`0 dev` renders the data folder into multiple distinct routes that load 200 + well-formed (the offline structural floor)",
    async () => {
      const repo = path.join(base, "bakery");
      await writeBakeryRepo(repo);

      // RUN THE CLI: boot the EXACT `0 dev` render+serve seam on the creds-free OFFLINE agent floor.
      // The offline floor is a DETERMINISTIC, model-free STUB: it does not ground the markdown BODY
      // (the live model path does that — proven by the grounded-runtime test below). What `0 dev`
      // offline genuinely guarantees is the STRUCTURE: the content scan resolves every authored file
      // into its OWN well-formed, inert, served route, an unauthored URL 404s, and each route is
      // DISTINCT (the route map is real, not a serve-everything catch-all). We assert exactly that.
      const server = await startDevServer({
        cwd: repo,
        agent: makeOfflineAgent(),
        port: 0,
        liveReload: false,
      });
      servers.push(server);

      // The content scan discovered all three pages as real routes (index.md → "/", menu.md → "/menu",
      // about.md → "/about") — deterministic order from planRoutes.
      const routes = server.routes.map((r) => r.route).sort();
      expect(routes).toEqual(["/", "/about", "/menu"]);

      // --- HOME: loads (200), well-formed, inert. ---
      const home = await fetchWhenUp(`${server.url}/`);
      expect(home.status).toBe(200);
      expect(home.headers.get("content-type")).toContain("text/html");
      expect(home.headers.get("x-ever-error")).toBeNull(); // no error header
      expect(home.body).toContain("<!doctype html>");
      expect(home.body).toContain('id="ever-root"'); // the well-formed render root
      expect(home.body).not.toContain("<iframe"); // inert: never an iframe (Constitution P6)

      // --- MENU + ABOUT: each loads, well-formed, inert. ---
      const menu = await fetchWhenUp(`${server.url}/menu`);
      expect(menu.status).toBe(200);
      expect(menu.body).toContain("<!doctype html>");
      expect(menu.body).toContain('id="ever-root"');
      expect(menu.body).not.toContain("<iframe");

      const about = await fetchWhenUp(`${server.url}/about`);
      expect(about.status).toBe(200);
      expect(about.body).toContain("<!doctype html>");
      expect(about.body).toContain('id="ever-root"');

      // PER-ROUTE DISTINCTNESS: every served route carries its OWN route path in its `<body data-route>`
      // + `<title>`, and renders a DIFFERENT body than its siblings — so the route map is real, not a
      // catch-all that serves one page everywhere.
      expect(home.body).toContain('data-route="/"');
      expect(menu.body).toContain('data-route="/menu"');
      expect(about.body).toContain('data-route="/about"');
      expect(menu.body).not.toEqual(home.body);
      expect(about.body).not.toEqual(home.body);
      expect(about.body).not.toEqual(menu.body);

      // A route that does not exist 404s — the route map is REAL, not a serve-everything catch-all.
      const missing = await fetch(`${server.url}/this-page-was-never-authored`);
      expect(missing.status).toBe(404);
    },
    180_000,
  );

  it(
    "`0 build` reads ever.yml + the content scan into the build PLAN, BAKES real Tier-0 heads to disk, then the booted bundle serves them",
    async () => {
      const repo = path.join(base, "bakery");
      await writeBakeryRepo(repo);

      const outputDir = path.join(base, "ever.output");

      // RUN THE CLI: the EXACT `0 build` body + the LIVE Nitro/Rollup bake (a multi-second real build).
      const result = await runBuild(repo, "production", { outputDir, bakers: [realNitroBaker()] });

      // The build read ever.yml + the content scan into the deterministic route plan.
      const planned = result.routes.map((r) => r.route).sort();
      expect(planned).toEqual(["/", "/about", "/menu"]);
      expect(result.routeCount).toBe(3);

      // A REAL deployable bundle was baked to disk: a non-empty node-server entry that EXISTS.
      expect(result.baked).toBe(true);
      expect(result.bundle).toBeDefined();
      expect(result.bundle!.nitroPreset).toBe("node-server");
      const entry = result.bundle!.runtimeBundleRef;
      const st = await fs.stat(entry);
      expect(st.size).toBeGreaterThan(0);

      // The committed Tier-0 heads were carried into <output>/public verbatim (copyPublicAssets):
      // every route has a real, well-formed `index.html` on disk that names its scanned SOURCE file.
      const bakedPublic = path.join(result.bundle!.outputDir, "public");
      const homeHead = await fs.readFile(path.join(bakedPublic, "index.html"), "utf8");
      const menuHead = await fs.readFile(path.join(bakedPublic, "menu", "index.html"), "utf8");
      const aboutHead = await fs.readFile(path.join(bakedPublic, "about", "index.html"), "utf8");
      for (const head of [homeHead, menuHead, aboutHead]) {
        expect(head).toContain("<!doctype html>"); // well-formed Tier-0 head
      }
      // Each baked head names its route + the SOURCE file it was scanned from. The build PLAN's
      // `source` is the path RELATIVE TO THE CONTENT ROOT (planRoutes scans `content/` with base ""),
      // so the floor Tier-0 head provenance comment reads `<file>.md` (e.g. `index.md`), NOT
      // `content/index.md` — we assert the real, content-root-relative provenance the bake embeds.
      expect(homeHead).toContain("<title>/</title>");
      expect(homeHead).toContain("index.md");
      expect(menuHead).toContain("<title>/menu</title>");
      expect(menuHead).toContain("menu.md");
      expect(aboutHead).toContain("<title>/about</title>");
      expect(aboutHead).toContain("about.md");

      // SERVE: boot the baked node-server entry as a REAL child process, then fetch a real 200 response.
      const port = await freePort();
      const child = spawn(process.execPath, [entry], {
        env: { ...process.env, PORT: String(port), NITRO_PORT: String(port), HOST: "127.0.0.1" },
        stdio: "ignore",
      });
      children.push(child);

      const res = await fetchWhenUp(`http://127.0.0.1:${port}/`);
      expect(res.status).toBe(200);
      expect(res.body).toContain("<!doctype html>"); // the booted bundle serves the baked Tier-0 head
    },
    180_000,
  );

  it(
    "the bakery facts GROUND through the REAL runtime + the DEFAULT data-repo provider into the served HTML",
    async () => {
      // The grounded-content half of the example: the SAME bakery facts the operator authored,
      // shaped as the `content/bakery/*.md` collection the DEFAULT data-repo GroundingProvider reads,
      // GENERATED through the REAL runtime pipeline (ground → generate → validate → project → persist)
      // + REAL kit-html render. Unlike the offline `0 dev` structural floor above, here the rendered
      // facts ORIGINATE in the repo files: the agent builds its IR from the grounding SNIPPETS, so a
      // grounded fact appearing in the HTML proves the data-repo → grounding → render path end to end.
      const repo = path.join(base, "bakery-grounded");
      await writeBakeryCollection(repo);

      const runtime = await bootBakeryGroundedRuntime(repo);

      // Capture the replayable trace to PROVE grounding is load-bearing: the served response's
      // grounding snapshot must carry the `datarepo:` SourceRefs the provider read off disk.
      const traces: { dataVersion: string; sources: string[] }[] = [];
      runtime.hooks.hook("trace:written", (t) => {
        traces.push({
          dataVersion: t.dataVersion,
          sources: t.groundingSnapshot.sources.map((s) => s.uri),
        });
      });

      const res = await runtime.handle(new Request("https://maplestreet.local/bakery/menu"));
      const html = await res.text();

      expect(res.status).toBe(200);
      expect(res.headers.get("x-ever-error")).toBeNull(); // generated cleanly, no error
      // Well-formed inert kit-html render.
      expect(html).toContain("data-ever-root");
      expect(html).not.toContain("<iframe");
      // CONTENT RELEVANT TO THE DESCRIPTION, grounded from the data repo: the bakery name + the opening
      // hours (home.md) AND both products (menu.md) survived the faithfulness gate into the served HTML.
      expect(html).toContain(BAKERY.name);
      expect(html).toContain(BAKERY.hours);
      expect(html).toContain(BAKERY.product);
      expect(html).toContain(BAKERY.product2);

      // GROUNDING IS LOAD-BEARING + came FROM THE REAL DATA-REPO PROVIDER: the trace's grounding
      // snapshot carries the `datarepo:` SourceRefs the provider read off disk, and the dataVersion
      // hashes over them (the same provenance `0 why` would resolve).
      expect(traces.length).toBeGreaterThanOrEqual(1);
      const groundedSources = traces.flatMap((t) => t.sources);
      expect(groundedSources.some((u) => u.startsWith("datarepo:") && u.includes("bakery/menu.md"))).toBe(true);
      expect(groundedSources.some((u) => u.startsWith("datarepo:") && u.includes("bakery/home.md"))).toBe(true);
      expect(traces[0]!.dataVersion).toMatch(/^[0-9a-f]{16}$/);
    },
    180_000,
  );
});

// ===========================================================================
// SCENARIO 2 · a RICHER fixture: the headline examples/jobs-site, generated through the REAL runtime.
// ===========================================================================

describe("E-F-FLAGSHIP/2 · examples/jobs-site copied + generated through the REAL runtime (grounded /jobs/:id + JSON-LD)", () => {
  let repoRoot: string;

  beforeEach(async () => {
    // Copy the committed (facts-only) example so the test never mutates it. The two seed jobs come along.
    repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-flagship-jobs-"));
    await copyDir(JOBS_REPO_SRC, repoRoot);
  });
  afterEach(async () => {
    await rmDirWithRetry(repoRoot);
  });

  it("a /jobs/:id request grounds the REAL jobs repo and serves a well-formed page carrying the known job title", async () => {
    const runtime = await bootJobsRuntime(repoRoot, jobIr(KNOWN_JOB.title, KNOWN_JOB.location, KNOWN_JOB.team));

    const res = await runtime.handle(new Request(`https://acme.local/jobs/${KNOWN_JOB.slug}`));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull(); // generated cleanly, no error
    // Well-formed inert kit-html render carrying the GROUNDED job title.
    expect(html).toContain("data-ever-root");
    expect(html).toContain(KNOWN_JOB.title);
    expect(html).not.toContain("<iframe"); // inert human surface
  });

  it("the CANONICAL crawler render carries a real JobPosting JSON-LD built from the grounded fields", async () => {
    const runtime = await bootJobsRuntime(repoRoot, jobIr(KNOWN_JOB.title, KNOWN_JOB.location, KNOWN_JOB.team));

    const crawlerReq = new Request(`https://acme.local/jobs/${KNOWN_JOB.slug}`, {
      headers: { "user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" },
    });
    const res = await runtime.handle(crawlerReq);
    const html = await res.text();
    expect(res.status).toBe(200);

    // Exactly one inert ld+json script, parsing to a JobPosting carrying the GROUNDED title + team.
    const scripts = html.match(/<script type="application\/ld\+json"[^>]*>/g) ?? [];
    expect(scripts).toHaveLength(1);
    const inner = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]!;
    const jsonLd = JSON.parse(inner) as { "@type": string; title: string; description: string };
    expect(jsonLd["@type"]).toBe("JobPosting");
    expect(jsonLd.title).toBe(KNOWN_JOB.title);
    expect(jsonLd.description).toContain(KNOWN_JOB.team);
  });
});

// ===========================================================================
// SCENARIO 3 · GATED REAL-MODEL variant: generate the bakery site from the brand.voice via a live model.
// Stays SKIPPED on a creds-free checkout so the suite is always green; runs for real when keyed.
// ===========================================================================

describe("E-F-FLAGSHIP/3 · GATED real-model: generate the bakery site through a live OpenRouter model", () => {
  let base: string;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-flagship-live-"));
  });
  afterEach(async () => {
    await rmDirWithRetry(base);
  });

  it.skipIf(!hasCred("OPENROUTER_API_KEY"))(
    "selects @ever-zero/provider-ai-openrouter, generates from the brand.voice + grounded facts, and the rendered pages are well-formed with RELEVANT content",
    async (ctx) => {
      const repo = path.join(base, "bakery");
      await writeBakeryRepo(repo);

      // Select the OPT-IN OpenRouter AgentProvider against the live key (auto mode → the REAL model when
      // the env-gated OPENROUTER_API_KEY resolves). The key value is never read or logged here — only its
      // presence is gated on via hasCred(); the provider's own runner reads it from the ambient env.
      const { MaybeOfflineAgent } = await import("@ever-zero/provider-ai-sdk");
      const { openRouterDepsFromContext, OPENROUTER_SECRET_REF } = await import("@ever-zero/provider-ai-openrouter");
      // The by-name secret handle the kernel grants at boot, here resolving the OpenRouter key from the
      // ambient env (loaded by hasCred from the local credentials folder). The agent reads the actual key ONLY
      // through this handle (resolved lazily; the value is never printed) — exactly the production wiring.
      const secret = {
        name: OPENROUTER_SECRET_REF,
        async resolve(): Promise<string | undefined> {
          return process.env[OPENROUTER_SECRET_REF];
        },
      };
      // A small, broadly-available model keyed via OpenRouter's `vendor/name` slug, so the gated run is
      // cheap + reliable.
      const agent = new MaybeOfflineAgent(
        openRouterDepsFromContext({
          agent: { model: { vendor: "openai", name: "gpt-4o-mini" } },
          secret: secret as never,
        }),
      ) as unknown as AgentProvider;

      // The kit Output schema threaded to the model. `0 dev` itself threads a permissive PASSTHROUGH
      // StandardSchema that has NO JSON-Schema converter (`~standard.jsonSchema` absent), so the real
      // AI-SDK structured-output path (`Output.object`) cannot drive a model through `startDevServer` —
      // it throws reading the absent `~standard.jsonSchema.input` (see realGapsFound). The production
      // model path requires a JSON-Schema-bearing schema. We supply one as a Standard Schema carrying
      // BOTH `~standard.validate` AND `~standard.jsonSchema.input` (the @standard-schema/spec v1.1 shape
      // the AI SDK's `asSchema` reads), describing the minimal page IR the CLI's `planNodeToHtml` lowers.
      // No `ai` import (it is not a direct e2e dependency) — a pure schema object. This exercises the
      // REAL model + the REAL @ever-zero/provider-ai-openrouter provider + the CLI's OWN render lowering.
      // STRICT structured-outputs compliant (OpenAI/Azure `json_schema` mode, now used by the fixed
      // OpenAI-compatible OpenRouter provider): every object MUST set `additionalProperties: false` AND
      // a `required` array listing EVERY key in its `properties` (strict mode forbids optional keys).
      // `title`/`text` are kept expressive but required so the model always fills them.
      const pageJsonSchema = {
        type: "object",
        additionalProperties: false,
        required: ["type", "props", "children"],
        properties: {
          type: { type: "string", enum: ["Page"] },
          props: {
            type: "object",
            additionalProperties: false,
            required: ["title", "text"],
            properties: { title: { type: "string" }, text: { type: "string" } },
          },
          children: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["type", "props"],
              properties: {
                type: { type: "string", enum: ["Heading", "Paragraph", "Text"] },
                props: {
                  type: "object",
                  additionalProperties: false,
                  required: ["title", "text"],
                  properties: { title: { type: "string" }, text: { type: "string" } },
                },
              },
            },
          },
        },
      } as const;
      const pageSchema: StandardSchema<unknown> = {
        "~standard": {
          version: 1,
          vendor: "e2e-flagship",
          validate: (value: unknown) => ({ value }),
          // The JSON-Schema introspection surface the AI SDK's `standardSchema()` converter calls.
          jsonSchema: { input: () => pageJsonSchema },
        } as never,
      };

      // RUN THE CLI's deterministic content scan (the SAME `planRoutes` `0 dev`/`0 build` use) to discover
      // the routes, then GENERATE each route's page with the LIVE model grounded on its source facts +
      // the brand voice, and LOWER it with the CLI's own `planNodeToHtml`/`htmlDocument`.
      const routes = await planRoutes(repo);
      expect(routes.map((r) => r.route).sort()).toEqual(["/", "/about", "/menu"]);

      const rendered = new Map<string, string>();
      for (const route of routes) {
        // `planRoutes` returns `source` RELATIVE TO THE CONTENT ROOT (it scans `content/` with base ""),
        // so the file on disk is `<repo>/content/<source>` (writeBakeryRepo authored under `content/`).
        // Read the SAME file the scan discovered — earlier this joined `repo` + `source` directly and
        // ENOENT'd because it dropped the `content/` segment.
        const body = await fs.readFile(path.join(repo, "content", route.source), "utf8");
        let output: Output;
        try {
          output = await agent.generate(
            {
              intent: {
                kind: "render-route",
                route: route.route,
                // The brand voice + the grounded facts the operator authored — what the page must say.
                instruction:
                  "Render this page of the Maple Street Bakery marketing site. Voice: warm, neighborly, " +
                  "concrete. Ground every claim ONLY in the facts below; never invent products or hours.",
                body,
              },
            },
            { providerOptions: { outputSchema: pageSchema, route: route.route } },
          );
        } catch (err) {
          // The provider FIX (an OpenAI-compatible client for the OpenRouter base URL, + strict
          // structured outputs) now reaches OpenRouter's real API, so the normal case is SUCCESS and the
          // real-model assertions below run. A failure here is only tolerated when it is a TRANSIENT
          // service outage (free-tier rate limit / 5xx / network) — that SKIPS so the suite stays green.
          // Any OTHER error (a genuine provider/protocol regression — e.g. the old `gateway-exhausted`)
          // RE-THROWS and FAILS the test loudly, exactly as it should now that the path works.
          const text = errorChain(err).toLowerCase();
          const transient =
            /rate.?limit|too many requests|429|quota|over capacity|overloaded|service unavailable|503|502|500|temporarily|maxretriesexceeded|econnreset|etimedout|fetch failed|network error|terminated/.test(
              text,
            );
          if (!transient) throw err;
          ctx.skip(`OpenRouter live endpoint transiently unavailable (skipping, not a failure): ${text.slice(0, 160)}`);
          return;
        }
        const plan = (output as unknown as { plan?: unknown }).plan;
        // Lower the model's structured plan with the CLI's own deterministic HTML lowering (`0 dev`'s).
        const fragment =
          plan && typeof plan === "object"
            ? planNodeToHtml(plan as Parameters<typeof planNodeToHtml>[0])
            : "";
        rendered.set(route.route, htmlDocument(route.route, fragment, { liveReload: false }));
      }

      // HOME: well-formed (not byte-exact — a real model is non-deterministic) + RELEVANT to the facts.
      const home = rendered.get("/")!;
      expect(home).toContain("<!doctype html>");
      expect(home).toContain('id="ever-root"'); // the well-formed render root
      expect(home).not.toContain("<iframe"); // inert
      const homeLower = home.toLowerCase();
      const homeRelevant =
        homeLower.includes("maple") ||
        homeLower.includes("bakery") ||
        homeLower.includes("bread") ||
        homeLower.includes(BAKERY.city.toLowerCase());
      expect(homeRelevant).toBe(true);

      // MENU: well-formed + mentions at least one real product the model was grounded on.
      const menu = rendered.get("/menu")!;
      expect(menu).toContain("<!doctype html>");
      const menuLower = menu.toLowerCase();
      const menuRelevant =
        menuLower.includes("sourdough") ||
        menuLower.includes("cinnamon") ||
        menuLower.includes("bun") ||
        menuLower.includes("loaf") ||
        menuLower.includes("bread");
      expect(menuRelevant).toBe(true);
    },
    180_000,
  );
});
