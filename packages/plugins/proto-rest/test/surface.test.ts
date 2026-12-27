/**
 * End-to-end behavior of the REST Fetch handler + regeneration + conflict + OpenAPI shape.
 *
 * Acceptance scenario 1: an HTTP request against '/api' returns a response projected from the data
 * definition, and a corresponding OpenAPI spec describes the routes. All IO is mocked: the
 * "runtime" is a vi.fn() fake pipeline returning a canned plan/projection — no network, no LLM.
 */

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildRestSurface, type RestPipeline } from "../src/contribution.js";
import {
  openApiFromSchema,
  type OpenApiDocument,
} from "../src/openapi-from-schema.js";
import {
  routesFromSchema,
  querySchemaForCollection,
} from "../src/routes-from-schema.js";
import { isSchemaSuccess } from "@ever-zero/core";
import {
  resolveContributions,
  ProtocolConflictError,
} from "../src/conflict.js";
import { jobsDefinition, stringSchema, booleanSchema } from "./fixtures.js";
import type { CollectionDef, DataDefinition, FieldDef } from "../src/data-definition.js";

const jobs = jobsDefinition.collections[0]!;

/**
 * A canned fake pipeline: records the intent it was resolved with, returns a GROUNDED plan +
 * projection. The plan carries `provenance: SourceRef[]` (the source the served record traces to)
 * and the projected record cites that source via `_source`, so the default provenance guard
 * (FR-014) admits it — exactly as a real grounded serve would.
 */
function fakePipeline(records: { intent?: unknown } = {}): RestPipeline {
  return {
    resolve: vi.fn((intent: unknown) => {
      records.intent = intent;
      return {
        catalogId: "jobs",
        dataVersion: "v1",
        intent,
        provenance: [{ id: "jobs/robotics-engineer", uri: "datarepo:jobs/robotics-engineer.md" }],
      };
    }),
    render: {
      project: vi.fn((_plan, audience) => ({
        audience,
        contentType: "application/json",
        body: JSON.stringify([
          {
            title: "Robotics Engineer",
            team: "robotics",
            remote: true,
            _source: "jobs/robotics-engineer",
          },
        ]),
      })),
    },
  };
}

describe("acceptance scenario 1: GET /api projects from the data definition", () => {
  it("resolves the validated intent through the pipeline and serves the agent-json projection", async () => {
    const records: { intent?: unknown } = {};
    const pipeline = fakePipeline(records);
    const handler = buildRestSurface(jobsDefinition, { pipeline });

    const res = await handler(new Request("http://localhost/api/jobs?team=robotics&remote=true"));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    const body = (await res.json()) as Array<{ team: string }>;
    expect(body[0]?.team).toBe("robotics");

    // The pipeline saw the SHARED, normalized intent (booleans stringified, keys sorted).
    expect(pipeline.resolve).toHaveBeenCalledTimes(1);
    expect(records.intent).toEqual({
      collection: "jobs",
      filters: { remote: "true", team: "robotics" },
    });
    // The plan was lowered to the agent audience exactly once.
    expect(pipeline.render.project).toHaveBeenCalledWith(expect.anything(), "agent-json");
  });

  it("serves an OpenAPI document describing exactly the generated route (scenario 1, FR-004)", async () => {
    const handler = buildRestSurface(jobsDefinition);
    const res = await handler(new Request("http://localhost/api/openapi.json"));
    expect(res.status).toBe(200);
    const doc = (await res.json()) as OpenApiDocument;
    expect(doc.openapi).toBe("3.1.0");
    const routePaths = routesFromSchema(jobsDefinition).map((r) => r.path);
    for (const p of routePaths) {
      expect(doc.paths[p]).toBeDefined();
    }
  });
});

describe("REST handler edge cases (FR-013, NFR-006)", () => {
  it("404s an unknown path that no route matches", async () => {
    const handler = buildRestSurface(jobsDefinition, { pipeline: fakePipeline() });
    const res = await handler(new Request("http://localhost/api/unknown"));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toBe("not_found");
  });

  it("405s a non-GET method on a generated read route", async () => {
    const handler = buildRestSurface(jobsDefinition, { pipeline: fakePipeline() });
    const res = await handler(
      new Request("http://localhost/api/jobs", { method: "POST" }),
    );
    expect(res.status).toBe(405);
    expect((await res.json() as { allow: string }).allow).toBe("GET");
  });

  it("400s an array-valued param the field schema refuses, listing the offending field", async () => {
    // ?team=a&team=b collapses to the last value 'b' (a string) which IS accepted; but a value the
    // schema refuses (empty string) is rejected. Use the boolean field with a bad value.
    const handler = buildRestSurface(jobsDefinition, { pipeline: fakePipeline() });
    const res = await handler(new Request("http://localhost/api/jobs?remote=maybe"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; issues: Array<{ field: string }> };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.some((i) => i.field === "remote")).toBe(true);
  });

  it("rejects an unknown/non-filterable param before reaching the pipeline (never serves unvalidated)", async () => {
    const pipeline = fakePipeline();
    const handler = buildRestSurface(jobsDefinition, { pipeline });
    // `title` is a field but NOT filterable.
    const res = await handler(new Request("http://localhost/api/jobs?title=oops"));
    expect(res.status).toBe(400);
    expect(pipeline.resolve).not.toHaveBeenCalled();
  });

  it("503s (never fabricates) when built without a runtime pipeline (constitution §5)", async () => {
    const handler = buildRestSurface(jobsDefinition);
    const res = await handler(new Request("http://localhost/api/jobs?team=robotics"));
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; intent: unknown };
    expect(body.error).toBe("pipeline_unavailable");
    // It still surfaces the normalized intent it WOULD have resolved — but invents no data.
    expect(body.intent).toEqual({ collection: "jobs", filters: { team: "robotics" } });
  });
});

describe("FR-015: a schema change flows to routes AND the OpenAPI doc with no hand-editing", () => {
  function defWithCollections(names: string[]): DataDefinition {
    const collections = names.map((name) => ({
      name,
      fields: [
        { name: "title", schema: stringSchema() },
        { name: "open", schema: booleanSchema(), filterable: true },
      ],
    }));
    return { collections, types: collections };
  }

  it("adding a collection adds its route and its OpenAPI path on regeneration", () => {
    const before = defWithCollections(["jobs"]);
    const after = defWithCollections(["jobs", "events"]);

    expect(routesFromSchema(before).map((r) => r.path)).toEqual(["/api/jobs"]);
    expect(routesFromSchema(after).map((r) => r.path).sort()).toEqual([
      "/api/events",
      "/api/jobs",
    ]);

    const docAfter = openApiFromSchema(after);
    expect(docAfter.paths["/api/events"]).toBeDefined();
    expect(docAfter.components.schemas["events"]).toBeDefined();
  });

  it("a newly-filterable field becomes an accepted query param after regeneration", async () => {
    const after = defWithCollections(["jobs"]);
    const eventsCollection = after.collections[0]!;
    const schema = querySchemaForCollection(eventsCollection);
    // `open` is filterable, so a valid boolean string is accepted...
    const ok = await schema["~standard"].validate({ open: "true" });
    expect(isSchemaSuccess(ok)).toBe(true);
    // ...but `title` (non-filterable) is rejected as an unknown query param.
    const bad = await schema["~standard"].validate({ title: "x" });
    expect(isSchemaSuccess(bad)).toBe(false);
  });
});

describe("querySchemaForCollection (FR-013 — object-shape + unknown-key rejection)", () => {
  it("rejects a non-object query input", async () => {
    const schema = querySchemaForCollection(jobs);
    const res = await schema["~standard"].validate("team=robotics");
    expect(isSchemaSuccess(res)).toBe(false);
  });

  it("accepts a conforming object and returns the coerced value", async () => {
    const schema = querySchemaForCollection(jobs);
    const res = await schema["~standard"].validate({ remote: "true" });
    expect(isSchemaSuccess(res)).toBe(true);
    if (isSchemaSuccess(res)) expect(res.value).toEqual({ remote: true });
  });

  it("preserves a field's own issue path, prefixed with the field key (withPath path arm)", async () => {
    // A filterable field whose validator rejects WITH a structured path -> the querySchema loop
    // prefixes the field key (routes-from-schema.ts 88-92 + withPath path-present arm).
    const withPathField: FieldDef = {
      name: "team",
      filterable: true,
      schema: {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: () => ({ issues: [{ message: "nested fail", path: ["sub"] }] }),
        },
      } as unknown as (typeof jobs.fields)[number]["schema"],
    };
    const collection: CollectionDef = { name: "jobs", fields: [withPathField] };
    const res = await querySchemaForCollection(collection)["~standard"].validate({ team: "x" });
    expect(isSchemaSuccess(res)).toBe(false);
    if (isSchemaSuccess(res)) throw new Error("expected failure");
    expect(res.issues).toEqual([{ message: "nested fail", path: ["team", "sub"] }]);
  });

  it("carries a field issue WITHOUT a path through unchanged (withPath undefined arm)", async () => {
    // A filterable field that rejects WITHOUT a path -> withPath returns just `{ message }`, but the
    // querySchema loop still prefixes with the field key (so path = [key]).
    const noPathField: FieldDef = {
      name: "team",
      filterable: true,
      schema: {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: () => ({ issues: [{ message: "flat fail" }] }),
        },
      } as unknown as (typeof jobs.fields)[number]["schema"],
    };
    const collection: CollectionDef = { name: "jobs", fields: [noPathField] };
    const res = await querySchemaForCollection(collection)["~standard"].validate({ team: "x" });
    if (isSchemaSuccess(res)) throw new Error("expected failure");
    expect(res.issues).toEqual([{ message: "flat fail", path: ["team"] }]);
  });
});

describe("conflict resolution determinism (FR-017)", () => {
  it("names BOTH claimants sorted in the error message, regardless of registration order", () => {
    const callWith = (order: string[]) =>
      resolveContributions(
        order.map((plugin) => ({
          plugin,
          contribution: { path: "/api", capabilities: ["read"] as const },
        })),
      );

    let msgA = "";
    let msgB = "";
    try {
      callWith(["@ever-zero/proto-rest", "@ever-zero/other"]);
    } catch (e) {
      msgA = (e as ProtocolConflictError).message;
      expect((e as ProtocolConflictError).report.claimants).toEqual([
        "@ever-zero/other",
        "@ever-zero/proto-rest",
      ]);
    }
    try {
      callWith(["@ever-zero/other", "@ever-zero/proto-rest"]);
    } catch (e) {
      msgB = (e as ProtocolConflictError).message;
    }
    // Byte-stable regardless of order.
    expect(msgA).toBe(msgB);
    expect(msgA).toMatch(/FR-017/);
  });

  it("does NOT conflict when two plugins claim DIFFERENT paths", () => {
    const { live } = resolveContributions([
      { plugin: "@ever-zero/proto-rest", contribution: { path: "/api", capabilities: ["read"] } },
      { plugin: "@ever-zero/proto-graphql", contribution: { path: "/graphql", capabilities: ["read"] } },
    ]);
    expect(live).toHaveLength(2);
  });
});

describe("openApiFromSchema M2 — component schemas carry REAL JSON Schema (enums/formats/required)", () => {
  it("still emits the conservative string default for a non-Zod field WITHOUT a hint (additive)", () => {
    const doc = openApiFromSchema(jobsDefinition);
    const op = (doc.paths["/api/jobs"] as {
      get: { parameters: Array<{ name: string; schema: { type: string }; description?: string }> };
    }).get;
    const team = op.parameters.find((p) => p.name === "team")!;
    // `team` is a hand-rolled (vendor:'test') string with no portable hint -> stays a plain string.
    expect(team.schema.type).toBe("string");
    expect(team.description).toBe("owning team");
  });

  it("M2 realized: a Zod-backed collection lowers component properties to type/enum/format + a required array", () => {
    // The exact precondition the deferred TODO named — "once fields are guaranteed Zod". With real
    // Zod field schemas the component schema is REAL JSON Schema: a `z.enum` -> `enum`, a
    // `z.string().url()` -> `format`, scalar types are precise, and non-omittable fields appear in
    // `required` while a `.optional()` field is excluded.
    const fields: FieldDef[] = [
      { name: "title", schema: z.string() as unknown as FieldDef["schema"] },
      {
        name: "level",
        schema: z.enum(["junior", "mid", "senior"]) as unknown as FieldDef["schema"],
      },
      { name: "homepage", schema: z.string().url() as unknown as FieldDef["schema"] },
      { name: "remote", schema: z.boolean() as unknown as FieldDef["schema"] },
      // An optional field MUST NOT appear in `required`.
      { name: "note", schema: z.string().optional() as unknown as FieldDef["schema"] },
    ];
    const collections: CollectionDef[] = [{ name: "jobs", fields }];
    const doc = openApiFromSchema({ collections, types: collections });

    const component = doc.components.schemas["jobs"] as {
      type: string;
      properties: Record<string, Record<string, unknown>>;
      required?: string[];
    };

    // A `z.enum` field carries its `enum` (no longer a flat permissive string).
    expect(component.properties["level"]).toEqual({
      type: "string",
      enum: ["junior", "mid", "senior"],
    });
    // A url-format string carries its JSON-Schema `format`.
    expect(component.properties["homepage"]).toEqual({ type: "string", format: "uri" });
    // Scalars stay precise.
    expect(component.properties["remote"]).toEqual({ type: "boolean" });

    // The `required` array lists the non-omittable fields in declared order; the optional one is out.
    expect(component.required).toEqual(["title", "level", "homepage", "remote"]);
    expect(component.required).not.toContain("note");
    expect(component.properties["note"]).toEqual({ type: "string" });
  });
});
