/**
 * ops/serve-surfaces — the bundled BI-MODAL default surfaces the `0` binary serves (Constitution P7
 * "one source, every audience"; specs 009 FR-001/FR-002/FR-006/FR-008/FR-017).
 *
 * These tests pin the REAL wiring `apps/cli/src/dev-server.ts` + `apps/cli/src/ops/bake-seam.ts` lean
 * on: from a code-free data repo (facts only — P1), {@link buildDefaultSurfaces} derives ONE data
 * definition from the SAME content scan `planRoutes`/`scanCollections` use, builds the FIRST-PARTY OSS
 * surfaces (proto-rest `/api`, llms-txt `/llms.txt`+`/llms-full.txt`, proto-mcp `/mcp`) from it, runs
 * the EXISTING conflict gate over their paths, and exposes a content-negotiation helper. Every surface
 * reads the local data repo over `node:fs` — no model, no network, no credential (Principle 1/4).
 *
 * We assert: (1) the surface map carries the three day-0 agent surfaces (no longer 404); (2) those
 * surfaces serve the SAME grounded fact in DIFFERENT shapes (JSON / Markdown / MCP discovery); (3)
 * `negotiate` maps Accept → the right agent surface (and HTML/`*\/*` stays the human path); (4) an
 * empty/codeless repo yields an EMPTY surface map (the human-HTML default is preserved); (5) the
 * conflict gate is honored. proto-graphql is intentionally NOT bundled (OSS-only-defaults: it stays
 * opt-in) — we assert it is absent from the default surface map.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import {
  buildDefaultSurfaces,
  deriveDataDefinition,
  preferredAudience,
  bakeSurfaceBodies,
} from "../../src/ops/serve-surfaces.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

const ORIGIN = "http://ever.local";
const TITLE = "Staff Software Engineer";
const TEAM = "robotics";
const BODY = "Lead our robotics platform team and own the core runtime.";
const DECOY_TITLE = "Product Designer";

/** Seed a routed `jobs/` collection (two records) — a code-free data repo (facts only, P1). */
async function seedJobsRepo(dir: string): Promise<void> {
  await fs.writeFile(path.join(dir, "ever.yml"), "site:\n  name: Acme Careers\n", "utf8");
  await fs.mkdir(path.join(dir, "jobs"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "jobs", ".ever.yml"),
    ["use: collection", "route: /jobs/:id"].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "jobs", "staff-eng.md"),
    ["---", `title: ${TITLE}`, `team: ${TEAM}`, "---", "", BODY].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "jobs", "designer.md"),
    ["---", `title: ${DECOY_TITLE}`, "team: design", "---", "", "Design the console."].join("\n"),
    "utf8",
  );
}

/** Drive a surface handler for `path` and return status + content-type + body. */
async function get(
  handler: ((req: Request) => Response | Promise<Response>) | undefined,
  surfacePath: string,
  accept = "*/*",
): Promise<{ status: number; contentType: string | null; body: string }> {
  if (handler === undefined) throw new Error(`no handler for ${surfacePath}`);
  const res = await handler(new Request(`${ORIGIN}${surfacePath}`, { headers: { accept } }));
  return { status: res.status, contentType: res.headers.get("content-type"), body: await res.text() };
}

describe("ops/serve-surfaces — bi-modal default surfaces (P7)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-serve-surfaces-");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("derives ONE data definition with the routed `jobs` collection + its scalar fields", async () => {
    await seedJobsRepo(dir);
    const def = await deriveDataDefinition(dir);
    const jobs = def.collections.find((c) => c.name === "jobs");
    expect(jobs).toBeDefined();
    const fieldNames = jobs!.fields.map((f) => f.name);
    // The record's scalar keys became filterable fields, and `id` is always present.
    expect(fieldNames).toContain("title");
    expect(fieldNames).toContain("team");
    expect(fieldNames).toContain("id");
    // `types` aliases `collections` for parity with the §74.1 lowering.
    expect(def.types).toEqual(def.collections);
  });

  it("bundles the three day-0 agent surfaces so /api, /llms.txt, /mcp no longer 404", async () => {
    await seedJobsRepo(dir);
    const surfaces = await buildDefaultSurfaces(dir);
    const paths = [...surfaces.handlers.keys()];
    expect(paths).toContain("/api");
    expect(paths).toContain("/api/openapi.json");
    expect(paths).toContain("/api/jobs"); // the routed collection's REST route
    expect(paths).toContain("/llms.txt");
    expect(paths).toContain("/llms-full.txt");
    expect(paths).toContain("/mcp");
    // proto-graphql stays OPT-IN (OSS-only-defaults) — it is NOT bundled by default.
    expect(paths).not.toContain("/graphql");
  });

  it("the surfaces serve the SAME grounded fact in DIFFERENT shapes (JSON / Markdown / MCP)", async () => {
    await seedJobsRepo(dir);
    const surfaces = await buildDefaultSurfaces(dir);

    // JSON (REST): the grounded record narrowed by id, with a datarepo provenance pointer.
    const json = await get(surfaces.handlers.get("/api/jobs"), "/api/jobs?id=staff-eng");
    expect(json.status).toBe(200);
    expect(json.contentType).toContain("application/json");
    const rows = JSON.parse(json.body) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toBe(TITLE);
    expect(String(rows[0]!._source)).toBe("datarepo:jobs/staff-eng");
    expect(json.body).not.toContain(DECOY_TITLE);

    // Markdown (llms-full): the grounded fact inlined as Markdown at its stable route.
    const md = await get(surfaces.handlers.get("/llms-full.txt"), "/llms-full.txt");
    expect(md.status).toBe(200);
    expect(md.contentType).toContain("text/plain"); // llms.txt artifacts are text/plain markdown
    expect(md.body).toContain(TITLE);
    expect(md.body).toContain(BODY);

    // MCP discovery (GET /mcp): the generated surface advertised over JSON, deterministically.
    const mcp = await get(surfaces.handlers.get("/mcp"), "/mcp");
    expect(mcp.status).toBe(200);
    expect(mcp.contentType).toContain("application/json");
    const disc = JSON.parse(mcp.body) as { protocol: string; capabilities: { tools: number } };
    expect(disc.protocol).toBe("mcp");
    expect(disc.capabilities.tools).toBeGreaterThan(0);
  });

  it("negotiate maps Accept → the right agent surface; HTML / */* stays the human path", async () => {
    await seedJobsRepo(dir);
    const surfaces = await buildDefaultSurfaces(dir);

    // A browser (text/html,...) and a bare */* both keep the HTML human path (undefined = serve HTML).
    expect(surfaces.negotiate("/jobs/staff-eng", "text/html,application/xhtml+xml")).toBeUndefined();
    expect(surfaces.negotiate("/jobs/staff-eng", "*/*")).toBeUndefined();
    expect(surfaces.negotiate("/jobs/staff-eng", null)).toBeUndefined();

    // JSON → the REST surface, rewritten to the record-narrowed URL.
    const json = surfaces.negotiate("/jobs/staff-eng", "application/json");
    expect(json?.audience).toBe("json");
    expect(json?.url).toBe("/api/jobs?id=staff-eng");

    // The collection index route → the list URL (no id filter).
    expect(surfaces.negotiate("/jobs", "application/json")?.url).toBe("/api/jobs");

    // Markdown → the full llms index (the grounded fact inlined per route).
    const md = surfaces.negotiate("/jobs/staff-eng", "text/markdown");
    expect(md?.audience).toBe("markdown");
    expect(md?.url).toBe("/llms-full.txt");

    // An unknown collection route prefers JSON but has no surface → undefined (serve HTML/404).
    expect(surfaces.negotiate("/unknown/x", "application/json")).toBeUndefined();
  });

  it("preferredAudience parses the canonical media types (table)", () => {
    expect(preferredAudience(null)).toBe("html");
    expect(preferredAudience("application/json;q=0")).toBe("html");
    expect(preferredAudience("text/markdown;q=0.00")).toBe("html");
    expect(preferredAudience("text/html;q=0, application/json")).toBe("json");
    expect(preferredAudience("text/html,application/json")).toBe("html"); // explicit html wins
    expect(preferredAudience("application/json")).toBe("json");
    expect(preferredAudience("text/markdown")).toBe("markdown");
    expect(preferredAudience("text/x-markdown")).toBe("markdown");
    expect(preferredAudience("*/*")).toBe("html");
    expect(preferredAudience("application/octet-stream")).toBe("html");
  });

  it("an empty/codeless repo yields an EMPTY surface map (the human-HTML default is preserved)", async () => {
    // No collections, no content — just an ever.yml. The bundled surfaces are absent (HTML-only).
    await fs.writeFile(path.join(dir, "ever.yml"), "site:\n  name: Empty\n", "utf8");
    const surfaces = await buildDefaultSurfaces(dir);
    expect(surfaces.handlers.size).toBe(0);
    expect(surfaces.collections).toEqual([]);
    expect(surfaces.negotiate("/", "application/json")).toBeUndefined();
  });

  it("the content roots become a synthesized `pages` collection when they hold fact files", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "site:\n  name: Site\n", "utf8");
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "content", "about.md"),
      ["---", "title: About Us", "---", "", "We build robots."].join("\n"),
      "utf8",
    );
    const surfaces = await buildDefaultSurfaces(dir);
    expect(surfaces.collections).toContain("pages");
    // The synthesized collection gets a REST route so a content-only repo is still bi-modal.
    expect([...surfaces.handlers.keys()]).toContain("/api/pages");
  });

  // ---------------------------------------------------------------------------
  // PLAIN, no-front-matter facts (what `0 fact` writes) — the residual bi-modal gap this fix closes.
  // ---------------------------------------------------------------------------

  /** Seed exactly what `0 fact "<text>"` writes: a content fact file with NO YAML front-matter. */
  async function seedPlainFactRepo(repo: string, slug: string, fact: string): Promise<void> {
    await fs.writeFile(path.join(repo, "ever.yml"), "site:\n  name: Acme\n", "utf8");
    await fs.mkdir(path.join(repo, "content"), { recursive: true });
    // The exact projection `0 fact` emits: a verb-stamped Markdown section, NO front-matter block.
    await fs.writeFile(
      path.join(repo, "content", `${slug}.md`),
      `## fact — 2026-06-28T00:00:00.000Z\n\n${fact}\n`,
      "utf8",
    );
  }

  it("a repo with ONLY a plain no-front-matter content fact yields a NON-EMPTY surface map", async () => {
    await seedPlainFactRepo(dir, "acme-ships-to-23-countries", "Acme ships to 23 countries.");
    const surfaces = await buildDefaultSurfaces(dir);
    // The bi-modal gap: a plain fact USED to produce an empty map (/api, /llms.txt, /mcp all 404).
    expect(surfaces.handlers.size).toBeGreaterThan(0);
    expect(surfaces.collections).toContain("pages");
    const keys = [...surfaces.handlers.keys()];
    expect(keys).toContain("/api/pages");
    expect(keys).toContain("/llms.txt");
    expect(keys).toContain("/mcp");
  });

  it("/api lists the plain page WITH its text (the fact reaches the REST audience)", async () => {
    await seedPlainFactRepo(dir, "acme-ships-to-23-countries", "Acme ships to 23 countries.");
    const surfaces = await buildDefaultSurfaces(dir);
    const list = await get(surfaces.handlers.get("/api/pages"), "/api/pages");
    expect(list.status).toBe(200);
    expect(list.contentType).toContain("application/json");
    const rows = JSON.parse(list.body) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("acme-ships-to-23-countries");
    // The plain markdown's body became the record's `body` field — the fact text the agent reads.
    expect(String(rows[0]!.body)).toContain("23 countries");
  });

  it("/llms.txt includes the plain page (the fact reaches the Markdown audience)", async () => {
    await seedPlainFactRepo(dir, "acme-ships-to-23-countries", "Acme ships to 23 countries.");
    const surfaces = await buildDefaultSurfaces(dir);
    const llms = await get(surfaces.handlers.get("/llms.txt"), "/llms.txt", "text/markdown");
    expect(llms.status).toBe(200);
    // The concise index lists the page (its title is derived from the slug → "23 Countries").
    expect(llms.body).toContain("/pages/acme-ships-to-23-countries");
    // The full index inlines the grounded fact verbatim.
    const full = await get(surfaces.handlers.get("/llms-full.txt"), "/llms-full.txt");
    expect(full.body).toContain("23 countries");
  });

  it("the MCP handler is content-root-aware: a plain content/<slug>.md record reaches /mcp WITH provenance (no refusal)", async () => {
    // This is the LAST bi-modal gap: the MCP handler used to be built with a bare `localDataRepo:
    // { root: cwd }`, so a `pages` intent resolved `<cwd>/pages/` — which a plain `0 fact` (it writes
    // `content/<slug>.md`) never creates — yielding ZERO records + ZERO provenance, and proto-mcp's
    // provenance guard correctly REFUSED ("refusing to project ungrounded agent-json output"). With the
    // content-root-aware MCP data repo the SAME content dir REST/llms read flows to MCP too.
    await seedPlainFactRepo(dir, "acme-ships-to-23-countries", "Acme ships to 23 countries.");
    const surfaces = await buildDefaultSurfaces(dir);
    const mcp = surfaces.handlers.get("/mcp");
    expect(mcp).toBeDefined();

    // A single-shot stateless JSON-RPC `tools/call get_pages` (no prior initialize) — the same call an
    // MCP client makes. The reply must carry the grounded fact, NOT the ungrounded refusal.
    const res = await mcp!(
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "get_pages", arguments: { id: "acme-ships-to-23-countries" } },
        }),
      }),
    );
    expect(res.status).toBe(200);
    const raw = await res.text();
    let payload: { result?: { isError?: boolean; content?: Array<{ text?: string }> } } = {};
    try {
      payload = JSON.parse(raw) as typeof payload;
    } catch {
      const dataLine = raw.split(/\r?\n/).find((l) => l.startsWith("data:"));
      if (dataLine) payload = JSON.parse(dataLine.slice("data:".length).trim()) as typeof payload;
    }
    const text = (payload.result?.content ?? []).map((c) => c.text ?? "").join("\n");
    // The provenance refusal would surface as isError + the refusal message; the fix makes it grounded.
    expect(payload.result?.isError ?? false).toBe(false);
    expect(text).toContain("23 countries");
    expect(text.toLowerCase()).not.toContain("refusing to project ungrounded");
  });

  it("negotiate('/<slug>','application/json') returns the agent body for a plain content page", async () => {
    await seedPlainFactRepo(dir, "acme-ships-to-23-countries", "Acme ships to 23 countries.");
    const surfaces = await buildDefaultSurfaces(dir);
    // A plain fact routes at `/<slug>` (NOT `/<collection>/<slug>`); JSON narrows the `pages` surface.
    const json = surfaces.negotiate("/acme-ships-to-23-countries", "application/json");
    expect(json?.audience).toBe("json");
    expect(json?.url).toBe("/api/pages?id=acme-ships-to-23-countries");
    const res = await get(surfaces.handlers.get("/api/pages"), json!.url);
    expect(res.status).toBe(200);
    expect(res.body).toContain("23 countries");
    // The default human path is untouched: HTML / */* / missing Accept all stay HTML (undefined).
    expect(surfaces.negotiate("/acme-ships-to-23-countries", "text/html")).toBeUndefined();
    expect(surfaces.negotiate("/acme-ships-to-23-countries", "*/*")).toBeUndefined();
  });

  it("the routed-collection `.ever.yml` marker is NOT a record in /api/<collection>", async () => {
    await seedJobsRepo(dir);
    const surfaces = await buildDefaultSurfaces(dir);
    const list = await get(surfaces.handlers.get("/api/jobs"), "/api/jobs");
    expect(list.status).toBe(200);
    const rows = JSON.parse(list.body) as Array<Record<string, unknown>>;
    // The folder marker (`jobs/.ever.yml`) used to surface as a phantom `.ever` record — it must not.
    expect(rows.some((r) => r.id === ".ever")).toBe(false);
    expect(rows.every((r) => String(r.id) !== ".ever")).toBe(true);
    // Only the two real records remain.
    expect(rows.map((r) => r.id).sort()).toEqual(["designer", "staff-eng"]);
  });

  it("the conflict gate is honored: the three default paths are all distinct (no ProtocolConflictError)", async () => {
    await seedJobsRepo(dir);
    // buildDefaultSurfaces runs resolveContributions internally; it must NOT throw for the distinct
    // canonical paths (/api, /llms.txt, /mcp). A throw here would surface as a rejected promise.
    await expect(buildDefaultSurfaces(dir)).resolves.toBeDefined();
  });

  it("bakeSurfaceBodies renders static agent bodies + per-route audience routing for the bake (P7)", async () => {
    await seedJobsRepo(dir);
    const baked = await bakeSurfaceBodies(dir, ["/jobs", "/jobs/staff-eng"]);
    // The stable surface paths are captured with real bodies.
    expect(baked.surfaces["/llms-full.txt"]?.body).toContain(TITLE);
    for (const key of ["/llms.txt", "/llms-full.txt", "/api/openapi.json", "/mcp"]) {
      expect(baked.surfaces[key]?.ignoreSearch).toBe(true);
    }
    expect(baked.surfaces["/api/jobs"]?.ignoreSearch).toBeUndefined();
    expect(baked.surfaces["/api/openapi.json"]?.contentType).toContain("application/json");
    expect(baked.surfaces["/mcp"]?.body).toContain("mcp");
    // The record route carries its narrowed REST body + the per-route audience routing.
    expect(baked.surfaces["/api/jobs?id=staff-eng"]?.body).toContain(TITLE);
    expect(baked.routeAudiences["/jobs/staff-eng"]?.json).toBe("/api/jobs?id=staff-eng");
    expect(baked.routeAudiences["/jobs/staff-eng"]?.markdown).toBe("/llms-full.txt");
  });

  it("bakeSurfaceBodies returns empty maps for a codeless repo (the bake stays HTML-only)", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "site:\n  name: Empty\n", "utf8");
    const baked = await bakeSurfaceBodies(dir, ["/"]);
    expect(Object.keys(baked.surfaces)).toEqual([]);
    expect(Object.keys(baked.routeAudiences)).toEqual([]);
  });
});
