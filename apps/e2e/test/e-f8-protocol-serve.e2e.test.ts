/**
 * E-F8 · PROTOCOL SERVE — one data repo, three machine surfaces, REAL request → REAL response.
 *
 * F7 (`f7-cross-surface.e2e.test.ts`) proved the bi-modal invariant at the READER level: MCP's
 * `localDataRepoResolver` and GraphQL's `localDataRepoReader` read byte-identical grounded records
 * from ONE on-disk repo, and kit-html projects the same records to HTML. It stops at the readers.
 *
 * This test takes the SAME idea the last mile: it drives a genuine HTTP-style `Request` through the
 * REAL Fetch handler each protocol plugin actually mounts on the Nitro/h3 server, and asserts each
 * surface SERVES the grounded records in a real `Response`:
 *
 *   1. REST  — `@ever-zero/proto-rest`'s `buildRestSurface(...)` returns `(Request) => Response`. We GET
 *      `/api/jobs` and `/api/jobs?team=ml`, asserting a 200 JSON body carrying the grounded rows,
 *      the published OpenAPI doc at `/api/openapi.json`, the 404 for an unknown path, and the 400 the
 *      generated query validator returns for an unknown filter param (FR-002/004/013). The provenance
 *      guard (FR-014) runs on every served body — each served record cites a real `datarepo:` source.
 *   2. MCP   — `@ever-zero/proto-mcp`'s contribution `build(dataSchema)` returns the REAL Streamable-HTTP
 *      Fetch handler. We POST a JSON-RPC `tools/list` then `tools/call list_jobs{team:"ml"}` and parse
 *      the JSON-RPC envelope, asserting the generated tool exists and its result carries the SAME
 *      grounded record the REST `?team=ml` query returned (§65.1 "the agent path is the human path
 *      minus the lowering").
 *   3. GraphQL — `@ever-zero/proto-graphql`'s `buildGraphQLSurface(...)` returns the graphql-yoga Fetch
 *      handler. We POST `{ jobs(team:"ml") { title team location } }` and assert a 200 `data.jobs`
 *      carrying the same grounded row.
 *
 * Then the cross-surface knot: the records REST serves over HTTP, MCP serves over JSON-RPC, and
 * GraphQL serves over a query are the SAME grounded truth, byte-identical after normalization — an
 * agent over MCP, an app over GraphQL, and a client over REST all see one truth (Principle 7, FR-010).
 *
 * CREDS-FREE: every surface reads the one on-disk data repo over `node:fs` through its own default
 * grounded reader/resolver; no model, no network, no DB (Principle 4/5). The REST `h3` vendor resolves
 * from proto-rest's own node_modules, so we import its vendor-light SOURCE by relative path (the same
 * pattern E-F2 uses for the deploy-node bake); MCP + GraphQL are package-name deps of this app.
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

// --- REST surface: the REAL Fetch handler the h3 server mounts (vendor-light proto-rest SOURCE) ---
import {
  buildRestSurface,
  type DataDefinition as RestDataDefinition,
  type FieldDef as RestFieldDef,
  type Intent as RestIntent,
  type Projection as RestProjection,
  type RestPipeline,
} from "../../../packages/plugins/proto-rest/src/index.js";

// --- MCP surface: the REAL Streamable-HTTP Fetch handler + the creds-free fs resolver (name dep) ---
import { mcpContribution, localDataRepoResolver } from "@ever-zero/proto-mcp";

// --- GraphQL surface: the REAL graphql-yoga Fetch handler + the creds-free fs reader (name dep) ---
import { buildGraphQLSurface, localDataRepoReader } from "@ever-zero/proto-graphql";

import { makeSourceRef, type StandardSchema } from "@ever-zero/core";
import { z } from "zod";

/* ------------------------------------------------------------------ ONE on-disk data repo ----- */

let root: string;

/** The grounded fact set every surface serves from (the §11 list shape over `jobs`). */
const ROBOTICS = { title: "Robotics Engineer", team: "robotics", location: "remote" } as const;
const ML = { title: "ML Researcher", team: "ml", location: "nyc" } as const;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-ef8-serve-"));
  const jobs = path.join(root, "jobs");
  await fs.mkdir(jobs, { recursive: true });
  // Two records, two on-disk encodings (JSON + Markdown front-matter) — the same data-repo
  // convention every Ever Zero surface agrees on. The file STEM is the record id the resolvers stamp.
  await fs.writeFile(
    path.join(jobs, "robotics-engineer.json"),
    JSON.stringify(ROBOTICS),
    "utf8",
  );
  await fs.writeFile(
    path.join(jobs, "ml-researcher.md"),
    `---\ntitle: ${ML.title}\nteam: ${ML.team}\nlocation: ${ML.location}\n---\nWork on grounded retrieval.\n`,
    "utf8",
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/* ----------------------------------------------------- the ONE Standard-Schema data definition - */

/** A Zod-via-Standard-Schema string field (the validator every surface reuses). */
function stringField(name: string, opts: { filterable?: boolean } = {}): RestFieldDef {
  const schema = z.string() as unknown as StandardSchema<unknown>;
  return { name, schema: schema as never, ...(opts.filterable ? { filterable: true } : {}) };
}

/**
 * The single data definition every surface projects from (FR-001). `jobs` carries the three grounded
 * fields; `team` + `location` are filterable (REST query params / MCP filter args / GraphQL filter
 * args). `types` aliases `collections` for the GraphQL Pothos lowering.
 */
const dataSchema: RestDataDefinition = (() => {
  const jobs = {
    name: "jobs",
    fields: [
      stringField("title"),
      stringField("team", { filterable: true }),
      stringField("location", { filterable: true }),
    ],
  };
  return { collections: [jobs], types: [jobs] };
})();

/* ------------------------------------------------ the REST pipeline (cache-first seam, real read) */

/**
 * The REST surface lowers ONE shared plan to `agent-json`; the middle band (resolve/ground/cache) is
 * the runtime, consumed through a `RestPipeline`. Here the resolve step reads the REAL grounded
 * records from the on-disk repo via proto-mcp's `localDataRepoResolver` (the SAME creds-free fs
 * resolver the MCP surface defaults to), so REST and MCP resolve the identical records + provenance.
 *
 * The projection lowers each grounded record to JSON, stamping `_source` with the matching
 * `datarepo:<collection>/<id>` pointer so the surface's provenance guard (FR-014) can trace every
 * served record to a real SourceRef in the plan's provenance — nothing ungrounded leaves the surface.
 */
function makeRestPipeline(): RestPipeline {
  const resolver = localDataRepoResolver({ root, dataSchema });
  return {
    async resolve(intent: RestIntent): Promise<unknown> {
      // The REST Intent is `{ collection, filters }`; the resolver's Intent is `{ collection, filter }`.
      const filter = Object.keys(intent.filters).length > 0 ? intent.filters : undefined;
      const plan = await resolver.resolve({ collection: intent.collection, ...(filter ? { filter } : {}) });
      return plan;
    },
    render: {
      project(plan: unknown, audience): RestProjection {
        const p = plan as {
          records?: ReadonlyArray<Record<string, unknown>>;
          provenance?: ReadonlyArray<{ uri: string; dataVersion?: string }>;
        };
        const records = p.records ?? [];
        const provenance = p.provenance ?? [];
        // Stamp each served record with the `_source` pointer the guard traces. The pointer is the
        // record's own `datarepo:<collection>/<id>` uri (provenance[i].uri), so the served claim is
        // grounded in the plan's provenance (Principle 5, FR-014).
        const served = records.map((rec, i) => ({
          ...rec,
          _source: provenance[i]?.uri ?? `datarepo:jobs/${String(rec.id)}`,
        }));
        return {
          audience,
          contentType: "application/json",
          body: JSON.stringify(served),
        };
      },
    },
  };
}

/* --------------------------------------------------------------------- JSON-RPC helpers (MCP) --- */

/** POST a single JSON-RPC message to the MCP Fetch handler and parse the JSON envelope it returns. */
async function mcpRpc(
  handler: (req: Request) => Response | Promise<Response>,
  method: string,
  params: Record<string, unknown>,
  id: number,
): Promise<{ status: number; json: any }> {
  const res = await handler(
    new Request("https://acme.local/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // The Streamable-HTTP transport negotiates a single-shot JSON response when the caller
        // accepts both JSON and the SSE stream content types.
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }),
  );
  const text = await res.text();
  // Stateless JSON mode returns a JSON-RPC object; be tolerant of an SSE-framed `data:` line too.
  const jsonText = text.startsWith("data:") ? text.slice(text.indexOf("{")) : text;
  return { status: res.status, json: JSON.parse(jsonText) };
}

/** Pull the text payload out of an MCP `tools/call` result envelope. */
function mcpToolText(rpc: any): string {
  const content = rpc?.result?.content;
  if (!Array.isArray(content)) throw new Error(`no MCP tool content: ${JSON.stringify(rpc)}`);
  return content.map((c: { text?: string }) => c.text ?? "").join("");
}

/** Normalize an arbitrary record set to the shared grounded fields, order-stable (cf. F7). */
const normalize = (records: ReadonlyArray<Record<string, unknown>>): string =>
  JSON.stringify(
    records
      .map((r) => ({ title: r.title, team: r.team, location: r.location }))
      .sort((a, b) => String(a.title).localeCompare(String(b.title))),
  );

/* ============================================================================================== */

describe("E-F8 · one data repo → REST + MCP + GraphQL each SERVE the grounded records (request→response)", () => {
  it("REST: GET /api/jobs serves the grounded rows; ?team=ml narrows; openapi + 404 + 400 are real", async () => {
    const rest = buildRestSurface(dataSchema, { pipeline: makeRestPipeline() });

    // (a) The published OpenAPI 3.1 document (FR-004) — a real generated spec, served as JSON.
    const openapi = await rest(new Request("https://acme.local/api/openapi.json"));
    expect(openapi.status).toBe(200);
    const spec = JSON.parse(await openapi.text());
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.paths?.["/api/jobs"]).toBeDefined();

    // (b) GET /api/jobs — a real 200 carrying BOTH grounded rows, traced to their datarepo sources.
    const list = await rest(new Request("https://acme.local/api/jobs"));
    expect(list.status).toBe(200);
    expect(list.headers.get("content-type")).toContain("application/json");
    const rows = JSON.parse(await list.text()) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(normalize(rows)).toBe(normalize([ROBOTICS, ML]));
    // Every served record is grounded: it cites a `datarepo:jobs/<id>` source (the guard passed it).
    for (const r of rows) expect(String(r._source)).toMatch(/^datarepo:jobs\//);

    // (c) GET /api/jobs?team=ml — the generated query validator accepts the filterable param and the
    // resolver narrows to the single ML record (FR-010 — same intent a human GET and an MCP call share).
    const filtered = await rest(new Request("https://acme.local/api/jobs?team=ml"));
    expect(filtered.status).toBe(200);
    const filteredRows = JSON.parse(await filtered.text()) as Array<Record<string, unknown>>;
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0]!.title).toBe(ML.title);

    // (d) An unknown path is a real 404 (FR-002 exact-path matching).
    const missing = await rest(new Request("https://acme.local/api/nope"));
    expect(missing.status).toBe(404);

    // (e) An unknown filter param is REJECTED with 400 by the generated validator (FR-013) — the
    // surface never silently drops or fabricates; the validation issue is structured.
    const bad = await rest(new Request("https://acme.local/api/jobs?bogus=x"));
    expect(bad.status).toBe(400);
    const badBody = JSON.parse(await bad.text());
    expect(badBody.error).toBe("validation_failed");
  });

  it("MCP: a JSON-RPC tools/list + tools/call list_jobs{team:ml} serves the SAME grounded record", async () => {
    // The REAL Streamable-HTTP MCP handler, wired to the creds-free fs resolver over the same repo.
    const mcp = mcpContribution({ localDataRepo: { root } }).build(dataSchema);

    // GET is the crawlable capability-discovery surface (NFR-006) — it advertises MCP-over-HTTP here.
    const discovery = await mcp(new Request("https://acme.local/mcp"));
    expect(discovery.status).toBe(200);
    const disco = JSON.parse(await discovery.text());
    expect(disco.protocol).toBe("mcp");
    // Two read tools per collection (list_/get_) — generated from the one data definition (FR-002).
    expect(disco.capabilities.tools).toBe(2);

    // tools/list over JSON-RPC: the generated `list_jobs` / `get_jobs` tools are advertised.
    const listed = await mcpRpc(mcp, "tools/list", {}, 1);
    expect(listed.status).toBe(200);
    const toolNames = (listed.json.result?.tools ?? []).map((t: { name: string }) => t.name);
    expect(toolNames).toContain("list_jobs");
    expect(toolNames).toContain("get_jobs");

    // tools/call list_jobs{ team: "ml" }: a real JSON-RPC call → a grounded MCP tool result. The
    // result text is the lowered agent-json the human GET serves minus the lowering (§65.1).
    const called = await mcpRpc(mcp, "tools/call", { name: "list_jobs", arguments: { team: "ml" } }, 2);
    expect(called.status).toBe(200);
    expect(called.json.result?.isError ?? false).toBe(false);
    const payload = JSON.parse(mcpToolText(called.json)) as {
      records?: Array<Record<string, unknown>>;
    };
    const mcpRecords = payload.records ?? [];
    expect(mcpRecords).toHaveLength(1);
    expect(mcpRecords[0]!.title).toBe(ML.title);
    // The MCP result is GROUNDED — it carries the datarepo provenance the guard asserted (FR-014).
    expect(JSON.stringify(payload)).toContain("datarepo:jobs/ml-researcher");
  });

  it("GraphQL: a POST query serves the SAME grounded record from the shared repo", async () => {
    const graphql = buildGraphQLSurface(dataSchema, { localDataRepo: { root } });

    const res = await graphql(
      new Request("https://acme.local/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: `{ jobs(team: "ml") { title team location } }` }),
      }),
    );
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text()) as { data?: { jobs?: Array<Record<string, unknown>> } };
    const gqlRows = body.data?.jobs ?? [];
    expect(gqlRows).toHaveLength(1);
    expect(gqlRows[0]).toMatchObject({ title: ML.title, team: ML.team, location: ML.location });
  });

  it("CROSS-SURFACE: REST (HTTP) + MCP (JSON-RPC) + GraphQL (query) serve byte-identical truth", async () => {
    // Drive the SAME `team=ml` request through all three REAL surfaces and assert the served records
    // are byte-identical after normalization — one source, every audience (Principle 7, FR-010).
    const rest = buildRestSurface(dataSchema, { pipeline: makeRestPipeline() });
    const mcp = mcpContribution({ localDataRepo: { root } }).build(dataSchema);
    const graphql = buildGraphQLSurface(dataSchema, { localDataRepo: { root } });

    const restRows = JSON.parse(
      await (await rest(new Request("https://acme.local/api/jobs?team=ml"))).text(),
    ) as Array<Record<string, unknown>>;

    const mcpCall = await mcpRpc(mcp, "tools/call", { name: "list_jobs", arguments: { team: "ml" } }, 9);
    const mcpRows = (JSON.parse(mcpToolText(mcpCall.json)).records ?? []) as Array<Record<string, unknown>>;

    const gqlBody = JSON.parse(
      await (
        await graphql(
          new Request("https://acme.local/graphql", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ query: `{ jobs(team: "ml") { title team location } }` }),
          }),
        )
      ).text(),
    ) as { data?: { jobs?: Array<Record<string, unknown>> } };
    const gqlRows = gqlBody.data?.jobs ?? [];

    // The grounded truth is identical across the three transports.
    const want = normalize([ML]);
    expect(normalize(restRows)).toBe(want);
    expect(normalize(mcpRows)).toBe(want);
    expect(normalize(gqlRows)).toBe(want);
  });

  it("makeSourceRef is the shared provenance primitive the surfaces carry (sanity on the grounding seam)", () => {
    // A tiny guard the REST projection relies on: the datarepo pointer it stamps is a well-formed
    // SourceRef the surface's provenance guard accepts (the same primitive across surfaces).
    const ref = makeSourceRef({ id: "datarepo:jobs/ml-researcher", uri: "datarepo:jobs/ml-researcher" });
    expect((ref as { id: string }).id).toBe("datarepo:jobs/ml-researcher");
  });
});
