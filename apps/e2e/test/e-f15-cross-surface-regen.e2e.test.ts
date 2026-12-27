/**
 * E-F15 · CROSS-SURFACE SINGLE-SCHEMA REGEN + DETERMINISM (P2 CR-5 — 009 FR-015, NFR-005, Acceptance 9).
 *
 * Per-surface regen is unit-tested mechanically (REST `surface.test.ts` adds a collection → new route +
 * OpenAPI path; mcp-apps has byte-identical determinism), but NOTHING took ONE changed schema and
 * asserted ALL surfaces reflect it in a single run, nor pinned cross-surface byte-determinism. This is
 * that consolidation artifact:
 *
 *   1. REGEN — start from a one-collection `dataSchema` (`jobs`) and build REST + MCP + GraphQL +
 *      llms.txt. Then ADD a second collection (`teams`) to the schema and re-build every surface (the
 *      builders are PURE functions of the schema). Assert each surface now exposes the new collection:
 *        - REST: a `/api/teams` route + an OpenAPI `paths["/api/teams"]` entry,
 *        - MCP: a generated `list_teams` tool,
 *        - GraphQL: a `teams` query field that resolves,
 *        - llms.txt: a `teams` entry in the served index.
 *      One schema edit → every surface regenerates (FR-015, Acceptance 9).
 *   2. DETERMINISM — run the SAME `(collection, filter)` request twice through each surface and assert
 *      BYTE-IDENTICAL response bodies (NFR-005). A fixed schema + fixed data + fixed request is a pure
 *      function: the projection never drifts run to run.
 *
 * CREDS-FREE: all surfaces read ONE on-disk data repo over `node:fs` through their own default grounded
 * readers; no model, no network. proto-rest + llms-txt are imported by relative SOURCE path (vendor-light,
 * matching E-F8/E-F14); proto-mcp + proto-graphql are package-name deps.
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { type StandardSchema } from "@ever-zero/core";

import {
  buildRestSurface,
  openApiFromSchema,
  type DataDefinition as RestDataDefinition,
  type FieldDef as RestFieldDef,
  type FetchHandler,
  type Intent as RestIntent,
  type Projection as RestProjection,
  type RestPipeline,
} from "../../../packages/plugins/proto-rest/src/index.js";
import {
  buildLlmsTxtHandler,
  localDataRepoContentSource,
} from "../../../packages/plugins/llms-txt/src/index.js";

import { mcpContribution, localDataRepoResolver, mcpToolsFromSchema } from "@ever-zero/proto-mcp";
import { buildGraphQLSurface } from "@ever-zero/proto-graphql";

/* ------------------------------------------------------------------ ONE on-disk data repo ----- */

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-ef15-regen-"));
  // `jobs` collection — present from the start.
  const jobs = path.join(root, "jobs");
  await fs.mkdir(jobs, { recursive: true });
  await fs.writeFile(
    path.join(jobs, "ml-researcher.md"),
    "---\ntitle: ML Researcher\nteam: ml\nlocation: nyc\n---\n",
    "utf8",
  );
  // `teams` collection — the SECOND collection added at schema-regen time (data present so it serves).
  const teams = path.join(root, "teams");
  await fs.mkdir(teams, { recursive: true });
  await fs.writeFile(
    path.join(teams, "ml.json"),
    JSON.stringify({ name: "ML", focus: "grounded retrieval" }),
    "utf8",
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/* ----------------------------------------------------- schemas (v1 = jobs; v2 = jobs + teams) -- */

function stringField(name: string, opts: { filterable?: boolean } = {}): RestFieldDef {
  const schema = z.string() as unknown as StandardSchema<unknown>;
  return { name, schema: schema as never, ...(opts.filterable ? { filterable: true } : {}) };
}

const jobsCollection = {
  name: "jobs",
  fields: [
    stringField("title"),
    stringField("team", { filterable: true }),
    stringField("location", { filterable: true }),
  ],
};
const teamsCollection = {
  name: "teams",
  fields: [stringField("name", { filterable: true }), stringField("focus")],
};

/** v1: ONE collection. */
const schemaV1: RestDataDefinition = { collections: [jobsCollection], types: [jobsCollection] };
/** v2: the SAME schema with a SECOND collection added (the single schema edit). */
const schemaV2: RestDataDefinition = {
  collections: [jobsCollection, teamsCollection],
  types: [jobsCollection, teamsCollection],
};

/* ------------------------------------------------------------------ REST pipeline (per schema) - */

function makeRestPipeline(dataSchema: RestDataDefinition): RestPipeline {
  const resolver = localDataRepoResolver({ root, dataSchema });
  return {
    async resolve(intent: RestIntent): Promise<unknown> {
      const filter = Object.keys(intent.filters).length > 0 ? intent.filters : undefined;
      return resolver.resolve({ collection: intent.collection, ...(filter ? { filter } : {}) });
    },
    render: {
      project(plan: unknown, audience): RestProjection {
        const p = plan as {
          records?: ReadonlyArray<Record<string, unknown>>;
          provenance?: ReadonlyArray<{ uri: string }>;
        };
        // Stamp each served record with its grounding pointer so the REST provenance guard (FR-014)
        // passes — nothing ungrounded leaves the surface (same pattern as E-F8/E-F14).
        const served = (p.records ?? []).map((rec, i) => ({
          ...rec,
          _source: p.provenance?.[i]?.uri ?? `datarepo:unknown/${String(rec.id ?? i)}`,
        }));
        return { audience, contentType: "application/json", body: JSON.stringify(served) };
      },
    },
  };
}

/* ------------------------------------------------------------------ per-surface builders -------- */

function buildAll(dataSchema: RestDataDefinition): {
  rest: FetchHandler;
  mcp: FetchHandler;
  graphql: FetchHandler;
  llms: FetchHandler;
} {
  return {
    rest: buildRestSurface(dataSchema, { pipeline: makeRestPipeline(dataSchema) }),
    mcp: mcpContribution({ localDataRepo: { root } }).build(dataSchema),
    graphql: buildGraphQLSurface(dataSchema, { localDataRepo: { root } }),
    llms: buildLlmsTxtHandler(dataSchema, localDataRepoContentSource({ root })),
  };
}

async function mcpRpc(handler: FetchHandler, method: string, params: Record<string, unknown>, id: number): Promise<any> {
  const res = await handler(
    new Request("https://acme.local/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }),
  );
  const text = await res.text();
  return JSON.parse(text.startsWith("data:") ? text.slice(text.indexOf("{")) : text);
}

/* ============================================================================================== */

describe("E-F15 · one schema edit → REST + MCP + GraphQL + llms.txt ALL regenerate (FR-015, Acceptance 9)", () => {
  it("v1 exposes only `jobs`; after adding `teams` to the schema, every surface exposes `teams` too", async () => {
    /* ---- v1: one collection. `teams` is absent from every surface. ---- */
    const v1 = buildAll(schemaV1);

    // REST v1: /api/jobs is a route; /api/teams is a 404 and absent from the OpenAPI doc.
    expect((await v1.rest(new Request("https://acme.local/api/jobs"))).status).toBe(200);
    expect((await v1.rest(new Request("https://acme.local/api/teams"))).status).toBe(404);
    const openApiV1 = openApiFromSchema(schemaV1);
    expect(openApiV1.paths?.["/api/jobs"]).toBeDefined();
    expect(openApiV1.paths?.["/api/teams"]).toBeUndefined();

    // MCP v1: list_jobs exists; list_teams does NOT (generated from the schema).
    const toolsV1 = mcpToolsFromSchema(schemaV1).map((t) => t.name);
    expect(toolsV1).toContain("list_jobs");
    expect(toolsV1).not.toContain("list_teams");

    /* ---- v2: the SAME schema with `teams` added. Re-build every surface (pure functions). ---- */
    const v2 = buildAll(schemaV2);

    // REST v2: /api/teams is now a real 200 route AND an OpenAPI path entry (FR-015).
    const teamsRes = await v2.rest(new Request("https://acme.local/api/teams"));
    expect(teamsRes.status).toBe(200);
    const teamRows = JSON.parse(await teamsRes.text()) as Array<Record<string, unknown>>;
    expect(teamRows.length).toBeGreaterThanOrEqual(1);
    const openApiV2 = openApiFromSchema(schemaV2);
    expect(openApiV2.paths?.["/api/teams"]).toBeDefined();
    expect(openApiV2.paths?.["/api/jobs"]).toBeDefined(); // the original surface is unchanged

    // MCP v2: a generated `list_teams` tool now exists alongside `list_jobs`.
    const toolsV2 = mcpToolsFromSchema(schemaV2).map((t) => t.name);
    expect(toolsV2).toContain("list_jobs");
    expect(toolsV2).toContain("list_teams");
    // And it actually answers over JSON-RPC.
    const mcpTeams = await mcpRpc(v2.mcp, "tools/call", { name: "list_teams", arguments: {} }, 1);
    expect(mcpTeams.result?.isError ?? false).toBe(false);

    // GraphQL v2: a `teams` query field now resolves (the Pothos lowering regenerated from the schema).
    const gqlRes = await v2.graphql(
      new Request("https://acme.local/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: `{ teams { name focus } }` }),
      }),
    );
    expect(gqlRes.status).toBe(200);
    const gqlBody = JSON.parse(await gqlRes.text()) as { data?: { teams?: unknown[] }; errors?: unknown };
    expect(gqlBody.errors).toBeUndefined();
    expect((gqlBody.data?.teams ?? []).length).toBeGreaterThanOrEqual(1);

    // llms.txt v2: the served discovery index now references the `teams` collection too.
    const llmsBody = await (await v2.llms(new Request("https://acme.local/llms.txt"))).text();
    expect(llmsBody.toLowerCase()).toContain("jobs");
    expect(llmsBody.toLowerCase()).toContain("teams");
  });
});

describe("E-F15 · cross-surface determinism: the same request twice → byte-identical bodies (NFR-005)", () => {
  it("REST, MCP, GraphQL, and llms.txt each return byte-identical bodies on a repeated request", async () => {
    const s = buildAll(schemaV2);

    // REST: GET /api/jobs?team=ml twice — identical bytes.
    const restReq = () => s.rest(new Request("https://acme.local/api/jobs?team=ml"));
    const rest1 = await (await restReq()).text();
    const rest2 = await (await restReq()).text();
    expect(rest1).toBe(rest2);

    // MCP: tools/call list_jobs{team:ml} twice — identical result content text (ids differ; payload pinned).
    const text1 = JSON.stringify((await mcpRpc(s.mcp, "tools/call", { name: "list_jobs", arguments: { team: "ml" } }, 1)).result?.content);
    const text2 = JSON.stringify((await mcpRpc(s.mcp, "tools/call", { name: "list_jobs", arguments: { team: "ml" } }, 2)).result?.content);
    expect(text1).toBe(text2);

    // GraphQL: the same query twice — identical bytes.
    const gqlReq = () =>
      s.graphql(
        new Request("https://acme.local/graphql", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: `{ jobs(team: "ml") { title team location } }` }),
        }),
      );
    const gql1 = await (await gqlReq()).text();
    const gql2 = await (await gqlReq()).text();
    expect(gql1).toBe(gql2);

    // llms.txt: the static index twice — identical bytes (deterministic generation).
    const llms1 = await (await s.llms(new Request("https://acme.local/llms.txt"))).text();
    const llms2 = await (await s.llms(new Request("https://acme.local/llms.txt"))).text();
    expect(llms1).toBe(llms2);
  });
});
