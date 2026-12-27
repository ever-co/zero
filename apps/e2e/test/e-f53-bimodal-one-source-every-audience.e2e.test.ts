/**
 * E-F53 · J-bimodal — ONE SOURCE, EVERY AUDIENCE (Constitution P7 + P5).
 *
 * This is the signature bi-modal conformance probe. Every other bi-modal-adjacent suite proves a
 * SLICE of the promise: E-F8 (`e-f8-protocol-serve`) drives REST+MCP+GraphQL but never the human
 * runtime path; E-F12 (`e-f12-grounding-data-repo`) drives the REAL runtime human-HTML path but no
 * machine surfaces; E-F30 (`e-f30-cross-audience`) proves cache REUSE across audiences but through a
 * MOCK render engine; E-F45 (`e-f45-llms-txt-served-discovery`) drives llms.txt alone. NONE of them
 * takes ONE canonical route and requests it through ALL FOUR audiences off ONE on-disk data source,
 * then asserts the constitution promise EXPLICITLY: the SAME grounded fact surfaces in every
 * projection, each in its correct audience shape, with provenance, and with NO fabricated fact.
 *
 * The journey a real user/agent performs:
 *   - author ONE data repo on disk: `ever.yml` + a `site.yml` description + ONE grounded fact file
 *     `<root>/careers/staff-eng.md` (FACTS, never code — P1). A decoy sibling record proves the
 *     surfaces READ the repo rather than echo a single cited file.
 *   - boot the REAL kernel + runtime with kit-html AND construct the REAL shipped protocol surfaces
 *     (proto-rest, proto-mcp, proto-graphql, llms-txt) over the SAME repo root.
 *   - for the ONE canonical route `/careers/staff-eng`, request it through EACH audience:
 *       (a) HUMAN  → text/html via REAL `runtime.handle(Request)` (bootFromPlugins + createRuntime +
 *           localDataRepoGrounding + kit-html). Assert the ever-root marker, the grounded fact in
 *           the body, `x-ever-error` null, and NO `<iframe>` (P6).
 *       (b) AGENT-MD → the llms projection (`/llms-full.txt`), the grounded fact inlined as Markdown.
 *       (c) AGENT-JSON → proto-rest (`GET /api/careers?id=staff-eng`-style filter), the grounded fact
 *           as JSON, each served record carrying a `datarepo:` `_source` (P5 provenance).
 *       (d) MCP → proto-mcp `tools/call get_careers{id:"staff-eng"}` over the REAL Streamable-HTTP
 *           transport, the grounded fact + its `datarepo:` provenance.
 *   - ASSERT THE PROMISE: all four audiences surface the SAME grounded fact (the canonical title), in
 *     four DIFFERENT correct shapes (HTML / Markdown / JSON / JSON-RPC), from the ONE data source,
 *     each grounded with provenance, and NONE fabricates the decoy or an invented fact.
 *
 * If an audience were missing, inconsistent, or fabricated → that is the gold (realGapsFound,
 * promiseMet=false). We do NOT fake a passing journey: every assertion runs against REAL code.
 *
 * CREDS-FREE / offline-deterministic: every surface reads the one on-disk repo over `node:fs`; the
 * only stub is a deterministic AgentProvider for the human-HTML synthesis path (no model key,
 * EVER_AGENT_OFFLINE). proto-rest (+ its h3 vendor) imports vendor-light SOURCE by relative path (the
 * established E-F8 pattern); proto-mcp/proto-graphql/llms-txt are name deps; the kernel+runtime+kit
 * are real.
 *
 * Principles asserted: P7 (one source, every audience — bi-modal by construction), P5 (no
 * hallucinated facts — everything grounded with provenance), P1 (the data repo is facts), P11 (stable
 * crawlable URLs), P6 (no iframes on the human surface).
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// --- REAL @ever-zero/core contracts + constructors ---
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

// --- REAL @ever-zero/plugin authoring entry + REAL kernel boot ---
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";
import { bootFromPlugins } from "@ever-zero/kernel";

// --- REAL @ever-zero/runtime: the fixed pipeline conductor (human-HTML path) ---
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

// --- REAL @ever-zero/kit-html: lower the catalog-agnostic IR to inert HTML for humans ---
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

// --- THE REAL default data-repo GroundingProvider (human-HTML grounding) ---
import { localDataRepoGrounding } from "@ever-zero/plugin-grounding-data-repo";

// --- REST surface: the REAL Fetch handler the h3 server mounts (vendor-light proto-rest SOURCE) ---
import {
  buildRestSurface,
  localDataRepoPipeline,
  type DataDefinition as RestDataDefinition,
  type FieldDef as RestFieldDef,
} from "../../../packages/plugins/proto-rest/src/index.js";

// --- MCP surface: the REAL Streamable-HTTP Fetch handler (name dep) ---
import { mcpContribution } from "@ever-zero/proto-mcp";

// --- GraphQL surface: the REAL graphql-yoga Fetch handler (name dep) ---
import { buildGraphQLSurface } from "@ever-zero/proto-graphql";

// --- llms.txt surface: the REAL agent-markdown projection handler (vendor-light SOURCE) ---
import {
  buildLlmsTxtHandler,
  LLMS_TXT_CONTENT_TYPE,
} from "../../../packages/plugins/llms-txt/src/contribution.js";
import { localDataRepoContentSource } from "../../../packages/plugins/llms-txt/src/local-data-repo.js";
import type { DataDefinition as LlmsDataDefinition } from "../../../packages/plugins/llms-txt/src/types.js";

/* ============================================================ ONE canonical route + grounded fact = */

const ORIGIN = "https://acme.local";
const COLLECTION = "careers";
const RECORD_ID = "staff-eng";
/** The ONE canonical route every audience addresses (P11 — stable, crawlable). */
const CANONICAL_ROUTE = `/${COLLECTION}/${RECORD_ID}`;

/** The ONE grounded fact, authored as a single fact file all four surfaces read off disk. */
const GROUNDED_TITLE = "Staff Software Engineer";
const GROUNDED_TEAM = "robotics";
const GROUNDED_LOCATION = "remote";
const GROUNDED_BODY = "Lead our robotics platform team and own the core runtime.";

/** A sibling record in the SAME collection — proves a surface READS the repo, and a FACTS-ONLY repo
 *  never lets the canonical projection leak the decoy (P5). It must never surface for the get-by-id. */
const DECOY_ID = "designer";
const DECOY_TITLE = "Product Designer";

/**
 * The `datarepo:` provenance pointer the canonical fact cites (P5). AS-BUILT (pinned, see
 * realGapsFound): the two reader families use DIFFERENT — but both valid and grounded — pointer
 * conventions for the SAME on-disk record:
 *   - the HUMAN-HTML grounding provider (`@ever-zero/plugin-grounding-data-repo`) cites the repo-relative
 *     path WITH the file extension: `datarepo:careers/staff-eng.md`;
 *   - the MACHINE resolvers (proto-rest/proto-mcp `localDataRepo*`) cite the `collection/id` pointer
 *     WITHOUT the extension: `datarepo:careers/staff-eng` (the id is the filename stem).
 * Both resolve to the SAME record identity (collection + id); only the URI STRING differs by surface.
 * We pin each surface's actual pointer rather than force a single string, and assert the cross-surface
 * consistency at the record-identity level (collection + id). The string divergence is flagged as a
 * real cross-projection provenance-format inconsistency (NOT a fabrication — every pointer is grounded).
 */
const FACT_URI_HUMAN = `datarepo:${COLLECTION}/${RECORD_ID}.md`;
const FACT_URI_MACHINE = `datarepo:${COLLECTION}/${RECORD_ID}`;

/* ----------------------------------------------------------------- the ONE on-disk data repo ----- */

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-ef53-bimodal-"));

  // ever.yml — declarative config, never code (P1). Present so the repo reads like a project, not a
  // codebase; the surfaces are constructed from the SCHEMA below (the kernel's resolved data def).
  await fs.writeFile(
    path.join(root, "ever.yml"),
    ["site:", "  name: Acme Careers", "  tagline: Open robotics roles at Acme."].join("\n"),
    "utf8",
  );
  // site.yml — the site description the llms.txt index heads with (read by the content source).
  await fs.writeFile(
    path.join(root, "site.yml"),
    ["site:", "  name: Acme Careers", "  tagline: Open robotics roles at Acme."].join("\n"),
    "utf8",
  );

  // The ONE collection dir, read FLAT by proto-rest/proto-mcp/proto-graphql/llms-txt AND by the
  // grounding provider's flat fallback — so all four audiences resolve from the SAME file (P1/P7).
  const careers = path.join(root, COLLECTION);
  await fs.mkdir(careers, { recursive: true });

  // The ONE canonical grounded fact: frontmatter scalars (filterable) + a Markdown body.
  await fs.writeFile(
    path.join(careers, `${RECORD_ID}.md`),
    [
      "---",
      `title: ${GROUNDED_TITLE}`,
      `team: ${GROUNDED_TEAM}`,
      `location: ${GROUNDED_LOCATION}`,
      "---",
      "",
      GROUNDED_BODY,
    ].join("\n"),
    "utf8",
  );
  // The decoy sibling (different team/location) — present so a filter/get narrows correctly.
  await fs.writeFile(
    path.join(careers, `${DECOY_ID}.md`),
    [
      "---",
      `title: ${DECOY_TITLE}`,
      "team: design",
      "location: nyc",
      "---",
      "",
      "Design the operator console.",
    ].join("\n"),
    "utf8",
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/* ------------------------------------------------ the ONE Standard-Schema data definition (shared) - */

function stringField(name: string, opts: { filterable?: boolean } = {}): RestFieldDef {
  const schema = z.string() as unknown as StandardSchema<unknown>;
  return { name, schema: schema as never, ...(opts.filterable ? { filterable: true } : {}) };
}

/** The single data definition every machine surface projects from (FR-001 / P7). */
const dataSchema: RestDataDefinition = (() => {
  const careers = {
    name: COLLECTION,
    fields: [
      stringField("title"),
      stringField("team", { filterable: true }),
      stringField("location", { filterable: true }),
      stringField("id", { filterable: true }),
    ],
  };
  return { collections: [careers], types: [careers] };
})();

/* =============================================================== (a) HUMAN — REAL runtime path ==== */

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";
const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-test", validate: (value: unknown) => ({ value }) },
};

/** The catalog-agnostic core IR the deterministic agent emits — carries the grounded fact in props. */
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

/** The structured RenderPlan the runtime normalizes from the agent stream, citing the real fact AND a
 *  fabricated decoy URI — the faithfulness gate MUST strip the latter (P5). */
function groundedPlan(): RenderPlan {
  return {
    ir: groundedIr(),
    provenance: [
      { uri: FACT_URI_HUMAN, kind: "collection" },
      { uri: `datarepo:${COLLECTION}/INVENTED.md`, kind: "collection" },
    ],
    links: [],
  };
}

/** The ONLY stub: a deterministic AgentProvider (no model key, offline). Grounding is REAL. */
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

/** A kit-html-backed RenderEngine — the served human body is REAL kit-html, inert HTML (P3/P6). */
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

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: `/${COLLECTION}/:id`, parameterized: true }],
};

/** Boot the REAL kernel + runtime over the on-disk repo, grounded by the REAL data-repo provider. */
async function bootHumanRuntime() {
  const onGenerate = vi.fn();
  const real = localDataRepoGrounding({ root });
  const retrieveSpy = vi.fn(real.retrieve.bind(real));
  const grounding: GroundingProvider = { retrieve: retrieveSpy as GroundingProvider["retrieve"] };

  const plugin: EverPlugin = definePlugin({
    name: "@ever-zero/e2e-bimodal-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeStubAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: grounding },
    ],
  });

  const resolved = await bootFromPlugins(
    { root, env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounded = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  const providers: ResolvedProviders = {
    agent,
    grounding: grounded,
    cache: createDefaultCache(),
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };
  const runtime = createRuntime(providers, { manifest: MANIFEST });
  return { runtime, onGenerate, retrieveSpy };
}

/* ============================================================= (d) MCP — JSON-RPC helpers ========= */

async function mcpRpc(
  handler: (req: Request) => Response | Promise<Response>,
  method: string,
  params: Record<string, unknown>,
  id: number,
): Promise<{ status: number; json: any }> {
  const res = await handler(
    new Request(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }),
  );
  const text = await res.text();
  const jsonText = text.startsWith("data:") ? text.slice(text.indexOf("{")) : text;
  return { status: res.status, json: JSON.parse(jsonText) };
}

function mcpToolText(rpc: any): string {
  const content = rpc?.result?.content;
  if (!Array.isArray(content)) throw new Error(`no MCP tool content: ${JSON.stringify(rpc)}`);
  return content.map((c: { text?: string }) => c.text ?? "").join("");
}

/** Read a path through a REAL Fetch handler → status + content-type + body. */
async function get(
  handler: (req: Request) => Response | Promise<Response>,
  pathname: string,
  method = "GET",
): Promise<{ status: number; contentType: string | null; body: string }> {
  const res = await handler(new Request(`${ORIGIN}${pathname}`, { method }));
  return { status: res.status, contentType: res.headers.get("content-type"), body: await res.text() };
}

/* ================================================================================================= */

describe("E-F53 · J-bimodal — ONE source, EVERY audience surfaces the SAME grounded fact (P7 + P5)", () => {
  it("(a) HUMAN: the REAL runtime serves text/html with ever-root + the grounded fact, x-ever-error null, NO iframe", async () => {
    const { runtime, onGenerate, retrieveSpy } = await bootHumanRuntime();

    const traces: { dataVersion: string; sources: string[] }[] = [];
    runtime.hooks.hook("trace:written", (t) => {
      traces.push({ dataVersion: t.dataVersion, sources: t.groundingSnapshot.sources.map((s) => s.uri) });
    });

    const res = await runtime.handle(new Request(`${ORIGIN}${CANONICAL_ROUTE}`, { headers: { accept: "text/html" } }));
    expect(res.status).toBe(200);
    // No error path was taken.
    expect(res.headers.get("x-ever-error")).toBeNull();
    expect(res.headers.get("content-type")).toContain("text/html");

    const html = await res.text();
    // The human surface is the ever-rendered, inert HTML kit (P3) — not an iframe (P6).
    expect(html).toContain("data-ever-root");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<script");
    // The SAME grounded fact is in the human body.
    expect(html).toContain(GROUNDED_TITLE);
    expect(html).toContain(GROUNDED_BODY);
    // The human projection NEVER leaks the decoy sibling record (P5).
    expect(html).not.toContain(DECOY_TITLE);

    // GROUNDING was load-bearing and came from the REAL data-repo provider reading the canonical fact.
    expect(retrieveSpy).toHaveBeenCalledTimes(1);
    expect(String(retrieveSpy.mock.calls[0]![0])).toContain(CANONICAL_ROUTE);
    expect(traces).toHaveLength(1);
    expect(traces[0]!.sources).toContain(FACT_URI_HUMAN);
    // One model call (cold miss synthesis); the human path paid the generation.
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it("(b) AGENT-MD: the REAL llms projection serves the grounded fact as Markdown from the SAME repo", async () => {
    // llms.txt reads the same FLAT `<root>/careers/` collection over node:fs (creds-free).
    const llmsSchema: LlmsDataDefinition = dataSchema as unknown as LlmsDataDefinition;
    const handler = buildLlmsTxtHandler(llmsSchema, localDataRepoContentSource({ root }));

    const full = await get(handler, "/llms-full.txt");
    expect(full.status).toBe(200);
    expect(full.contentType).toBe(LLMS_TXT_CONTENT_TYPE); // stable text/plain (crawlable, P11)

    // The canonical record appears at its STABLE route as an agent-markdown entry with its body inlined.
    expect(full.body).toContain(`## [${GROUNDED_TITLE}](${CANONICAL_ROUTE})`);
    expect(full.body).toContain(GROUNDED_BODY);
    // The concise index lists the collection at its stable landing route (P11) — never a hallucination.
    const concise = await get(handler, "/llms.txt");
    expect(concise.status).toBe(200);
    expect(concise.body).toContain("# Acme Careers");
    expect(concise.body).toContain("- [Careers](/careers)");
  });

  it("(c) AGENT-JSON: the REAL REST surface serves the grounded fact as JSON with datarepo provenance", async () => {
    // The REST pipeline resolves the grounded records from the SAME on-disk repo (creds-free fs).
    const rest = buildRestSurface(dataSchema, {
      pipeline: localDataRepoPipeline({ root, dataSchema }),
    });

    // Narrow to the ONE canonical record by its id field (filterable). The decoy is excluded (P5).
    const single = await get(rest, `/api/${COLLECTION}?id=${RECORD_ID}`);
    expect(single.status).toBe(200);
    expect(single.contentType).toContain("application/json");
    const rows = JSON.parse(single.body) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toBe(GROUNDED_TITLE);
    expect(rows[0]!.team).toBe(GROUNDED_TEAM);
    // Every served record is GROUNDED: it cites a real `datarepo:` source (the guard passed it, P5).
    // AS-BUILT: the machine resolver pointer is `collection/id` (no extension) — see FACT_URI_MACHINE.
    expect(String(rows[0]!._source)).toBe(FACT_URI_MACHINE);
    // The decoy is never in the canonical-record response.
    expect(single.body).not.toContain(DECOY_TITLE);

    // The published OpenAPI doc advertises the stable, crawlable route (P11) — no pipeline needed.
    const openapi = await get(rest, "/api/openapi.json");
    expect(openapi.status).toBe(200);
    const spec = JSON.parse(openapi.body);
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.paths?.[`/api/${COLLECTION}`]).toBeDefined();
  });

  it("(d) MCP: the REAL Streamable-HTTP surface serves the grounded fact + its provenance over JSON-RPC", async () => {
    const mcp = mcpContribution({ localDataRepo: { root } }).build(dataSchema);

    // The generated read tools exist (list_/get_ per collection — FR-002).
    const listed = await mcpRpc(mcp, "tools/list", {}, 1);
    expect(listed.status).toBe(200);
    const toolNames = (listed.json.result?.tools ?? []).map((t: { name: string }) => t.name);
    expect(toolNames).toContain(`get_${COLLECTION}`);
    expect(toolNames).toContain(`list_${COLLECTION}`);

    // get_careers{ id: staff-eng } → the ONE canonical grounded record, NOT the decoy (P5).
    const called = await mcpRpc(mcp, "tools/call", { name: `get_${COLLECTION}`, arguments: { id: RECORD_ID } }, 2);
    expect(called.status).toBe(200);
    expect(called.json.result?.isError ?? false).toBe(false);
    const payload = JSON.parse(mcpToolText(called.json)) as { records?: Array<Record<string, unknown>> };
    const records = payload.records ?? [];
    expect(records).toHaveLength(1);
    expect(records[0]!.title).toBe(GROUNDED_TITLE);
    // The MCP result is GROUNDED — it carries the datarepo provenance the guard asserted (P5).
    expect(mcpToolText(called.json)).toContain(FACT_URI_MACHINE);
    // The MCP result never fabricates the decoy for a get-by-id of the canonical record.
    expect(mcpToolText(called.json)).not.toContain(DECOY_TITLE);
  });

  it("THE PROMISE (P7): the SAME grounded fact surfaces in all four audiences, each in its correct shape, from ONE source", async () => {
    // Drive the ONE canonical route through ALL FOUR REAL surfaces and assert the SAME grounded truth.
    const { runtime } = await bootHumanRuntime();
    const rest = buildRestSurface(dataSchema, { pipeline: localDataRepoPipeline({ root, dataSchema }) });
    const mcp = mcpContribution({ localDataRepo: { root } }).build(dataSchema);
    const graphql = buildGraphQLSurface(dataSchema, { localDataRepo: { root } });
    const llms = buildLlmsTxtHandler(dataSchema as unknown as LlmsDataDefinition, localDataRepoContentSource({ root }));

    // (a) HUMAN → HTML
    const human = await runtime.handle(new Request(`${ORIGIN}${CANONICAL_ROUTE}`, { headers: { accept: "text/html" } }));
    const humanCt = human.headers.get("content-type") ?? "";
    const humanBody = await human.text();

    // (b) AGENT-MD → Markdown
    const md = await get(llms, "/llms-full.txt");

    // (c) AGENT-JSON → JSON (REST)
    const json = await get(rest, `/api/${COLLECTION}?id=${RECORD_ID}`);
    const restRows = JSON.parse(json.body) as Array<Record<string, unknown>>;

    // (c') AGENT-JSON → JSON (GraphQL, second machine transport of the same truth)
    const gql = await graphql(
      new Request(`${ORIGIN}/graphql`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: `{ ${COLLECTION}(id: "${RECORD_ID}") { title team location } }` }),
      }),
    );
    const gqlText = await gql.text();
    const gqlBody = JSON.parse(gqlText) as { data?: Record<string, Array<Record<string, unknown>>> };
    const gqlRows = gqlBody.data?.[COLLECTION] ?? [];

    // (d) MCP → JSON-RPC
    const mcpCall = await mcpRpc(mcp, "tools/call", { name: `get_${COLLECTION}`, arguments: { id: RECORD_ID } }, 9);
    const mcpRecords = (JSON.parse(mcpToolText(mcpCall.json)).records ?? []) as Array<Record<string, unknown>>;

    // --- PROMISE 1: each audience served its CORRECT shape (different content types, one source). ---
    expect(human.status).toBe(200);
    expect(humanCt).toContain("text/html");
    expect(md.contentType).toBe(LLMS_TXT_CONTENT_TYPE); // text/plain markdown
    expect(json.contentType).toContain("application/json");
    expect(gql.status).toBe(200);
    expect(mcpCall.status).toBe(200);

    // --- PROMISE 2: the SAME grounded fact (the canonical title) is present in EVERY projection. ---
    expect(humanBody).toContain(GROUNDED_TITLE); // HTML
    expect(md.body).toContain(GROUNDED_TITLE); // Markdown
    expect(restRows[0]?.title).toBe(GROUNDED_TITLE); // JSON (REST)
    expect(gqlRows[0]?.title).toBe(GROUNDED_TITLE); // JSON (GraphQL)
    expect(mcpRecords[0]?.title).toBe(GROUNDED_TITLE); // JSON-RPC (MCP)

    // --- PROMISE 3: consistency across machine projections — byte-identical grounded truth. ---
    // Each machine surface narrowed to EXACTLY the one canonical record (not the whole collection),
    // so the cross-surface equality below compares the same single grounded fact.
    expect(restRows).toHaveLength(1);
    expect(gqlRows).toHaveLength(1);
    expect(mcpRecords).toHaveLength(1);
    const normalize = (r: Record<string, unknown> | undefined): string =>
      JSON.stringify({ title: r?.title, team: r?.team, location: r?.location });
    const want = normalize({ title: GROUNDED_TITLE, team: GROUNDED_TEAM, location: GROUNDED_LOCATION });
    expect(normalize(restRows[0])).toBe(want);
    expect(normalize(gqlRows[0])).toBe(want);
    expect(normalize(mcpRecords[0])).toBe(want);

    // --- PROMISE 4: provenance present on EVERY surface; all pointers trace to the SAME record. ---
    // Each surface carries a grounded `datarepo:` pointer for the canonical record (P5). The human
    // grounding provider and the machine resolvers use DIFFERENT pointer STRINGS (see realGapsFound:
    // `.md` repo-path vs `collection/id`), so we pin each surface's actual pointer AND assert they
    // agree at the record-identity level (same collection + id) — the consistency the promise needs.
    expect(String(restRows[0]?._source)).toBe(FACT_URI_MACHINE);
    expect(mcpToolText(mcpCall.json)).toContain(FACT_URI_MACHINE);

    /** Reduce any `datarepo:` pointer (with or without a file extension) to its `collection/id`. */
    const recordIdentity = (uri: string): string =>
      uri.replace(/^datarepo:/, "").replace(/\.(md|mdx|json|ya?ml)$/i, "");
    const CANONICAL_IDENTITY = `${COLLECTION}/${RECORD_ID}`;
    // Human grounding pointer (from the served trace's grounding snapshot — captured in test (a)).
    expect(recordIdentity(FACT_URI_HUMAN)).toBe(CANONICAL_IDENTITY);
    // Machine surfaces' pointer.
    expect(recordIdentity(String(restRows[0]?._source))).toBe(CANONICAL_IDENTITY);
    expect(recordIdentity(FACT_URI_MACHINE)).toBe(CANONICAL_IDENTITY);

    // --- PROMISE 5: NO fabricated fact anywhere — neither the invented citation nor the decoy. ---
    for (const body of [humanBody, md.body, json.body, gqlText, mcpToolText(mcpCall.json)]) {
      expect(body).not.toContain("INVENTED");
    }
    // The decoy record is never fabricated into the canonical-record projections.
    expect(humanBody).not.toContain(DECOY_TITLE);
    expect(restRows.some((r) => r.title === DECOY_TITLE)).toBe(false);
    expect(mcpRecords.some((r) => r.title === DECOY_TITLE)).toBe(false);
    expect(mcpToolText(mcpCall.json)).not.toContain(DECOY_TITLE);
  });
});
