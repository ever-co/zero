/**
 * Additive coverage for the flagship-hardening pass on @ever-zero/proto-rest.
 *
 * Every test here exercises a NEW, optional capability that defaults to the historical behavior:
 *   - OpenAPI: Zod-aware JSON-Schema lowering (boolean/integer/number/enum/const), `servers`,
 *     `info.description`, operation `description` from collection guidance, and a custom
 *     `operationId` deriver — all additive, with the unknown-schema default still `string`.
 *   - validate: the new optional `code`/`path` diagnostics, the shared `filterableFieldMap`, and
 *     the shared `unknownParamMessage`.
 *   - contribution: the repeated-param policy, the extra-headers option, and malformed-URL hardening.
 *   - normalizeIntent: an unset (`undefined`) filter is dropped, not stringified to "undefined".
 *   - conflict: the opt-in capability-reporting mode.
 *
 * No existing assertion is changed or removed; these are purely additional.
 */

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { openApiFromSchema } from "../src/openapi-from-schema.js";
import { buildRestSurface, toRestH3App, type RestPipeline } from "../src/contribution.js";
import {
  validateQuery,
  filterableFieldMap,
  unknownParamMessage,
} from "../src/validate.js";
import { normalizeIntent } from "../src/projection.js";
import { resolveContributions, ProtocolConflictError } from "../src/conflict.js";
import { jobsDefinition, stringSchema, booleanSchema } from "./fixtures.js";
import type { CollectionDef, DataDefinition, FieldDef } from "../src/data-definition.js";

const jobs = jobsDefinition.collections[0]!;

/** A data definition whose field schemas are REAL Zod instances (carry the `_def` hint). */
function zodDefinition(): DataDefinition {
  const fields: FieldDef[] = [
    { name: "title", schema: z.string() as unknown as FieldDef["schema"] },
    {
      name: "remote",
      schema: z.boolean() as unknown as FieldDef["schema"],
      filterable: true,
      description: "remote-eligible",
    },
    {
      name: "headcount",
      schema: z.number().int() as unknown as FieldDef["schema"],
      filterable: true,
    },
    { name: "salary", schema: z.number() as unknown as FieldDef["schema"] },
    {
      name: "level",
      schema: z.enum(["junior", "senior"]) as unknown as FieldDef["schema"],
      filterable: true,
    },
    { name: "kind", schema: z.literal("job") as unknown as FieldDef["schema"] },
  ];
  const collections: CollectionDef[] = [{ name: "jobs", fields, guidance: "Open roles." }];
  return { collections, types: collections };
}

describe("openApiFromSchema — Zod-aware JSON-Schema lowering (additive precision)", () => {
  it("lowers boolean/integer/number/enum/const fields to precise JSON-Schema types", () => {
    const doc = openApiFromSchema(zodDefinition());
    const props = (
      doc.components.schemas["jobs"] as { properties: Record<string, Record<string, unknown>> }
    ).properties;
    expect(props["title"]).toEqual({ type: "string" });
    expect(props["remote"]).toEqual({ type: "boolean", description: "remote-eligible" });
    expect(props["headcount"]).toEqual({ type: "integer" });
    expect(props["salary"]).toEqual({ type: "number" });
    expect(props["level"]).toEqual({ type: "string", enum: ["junior", "senior"] });
    expect(props["kind"]).toEqual({ const: "job" });
  });

  it("still defaults an unknown (non-Zod) schema to a plain string param (unchanged behavior)", () => {
    const doc = openApiFromSchema(jobsDefinition);
    const op = (
      doc.paths["/api/jobs"] as {
        get: { parameters: Array<{ name: string; schema: { type: string } }> };
      }
    ).get;
    const team = op.parameters.find((p) => p.name === "team")!;
    expect(team.schema.type).toBe("string");
  });

  it("unwraps optional/default wrappers to the inner JSON-Schema type", () => {
    const fields: FieldDef[] = [
      {
        name: "active",
        schema: z.boolean().optional() as unknown as FieldDef["schema"],
        filterable: true,
      },
      {
        name: "count",
        schema: z.number().int().default(0) as unknown as FieldDef["schema"],
        filterable: true,
      },
    ];
    const collections: CollectionDef[] = [{ name: "things", fields }];
    const doc = openApiFromSchema({ collections, types: collections });
    const params = (
      doc.paths["/api/things"] as {
        get: { parameters: Array<{ name: string; schema: Record<string, unknown> }> };
      }
    ).get.parameters;
    expect(params.find((p) => p.name === "active")!.schema).toEqual({ type: "boolean" });
    expect(params.find((p) => p.name === "count")!.schema).toEqual({ type: "integer" });
  });

  it("emits info.description, servers, and a custom operationId when supplied (omitted otherwise)", () => {
    const doc = openApiFromSchema(jobsDefinition, {
      description: "The Acme machine surface.",
      servers: [{ url: "https://acme.example", description: "prod" }],
      operationId: (name) => `acme_${name}_list`,
    });
    expect(doc.info.description).toBe("The Acme machine surface.");
    expect(doc.servers).toEqual([{ url: "https://acme.example", description: "prod" }]);
    expect((doc.paths["/api/jobs"] as { get: { operationId: string } }).get.operationId).toBe(
      "acme_jobs_list",
    );

    const bare = openApiFromSchema(jobsDefinition);
    expect(bare.info.description).toBeUndefined();
    expect(bare.servers).toBeUndefined();
    // Default operationId is preserved exactly.
    expect((bare.paths["/api/jobs"] as { get: { operationId: string } }).get.operationId).toBe(
      "list_jobs",
    );
  });

  it("carries the collection guidance onto the operation description when present", () => {
    const doc = openApiFromSchema(jobsDefinition);
    const op = doc.paths["/api/jobs"] as { get: { description?: string } };
    expect(op.get.description).toBe(jobsDefinition.collections[0]!.guidance);
  });
});

describe("openApiFromSchema — portable jsonSchema hint (non-Zod vendors no longer flatten to string)", () => {
  /** A hand-rolled (vendor:'test') Standard-Schema carrying no Zod `_def` — like Valibot/ArkType. */
  function nonZod(): FieldDef["schema"] {
    return {
      "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) },
    };
  }

  /** Read the component-schema property map for a single-collection definition. */
  function props(def: DataDefinition): Record<string, Record<string, unknown>> {
    const doc = openApiFromSchema(def);
    return (
      doc.components.schemas[def.collections[0]!.name] as {
        properties: Record<string, Record<string, unknown>>;
      }
    ).properties;
  }

  it("lowers a non-Zod field by its explicit jsonSchema hint (boolean/number/array/object/enum)", () => {
    const fields: FieldDef[] = [
      { name: "remote", schema: nonZod(), jsonSchema: { type: "boolean" } },
      { name: "salary", schema: nonZod(), jsonSchema: { type: "number" } },
      { name: "headcount", schema: nonZod(), jsonSchema: { type: "integer" } },
      { name: "tags", schema: nonZod(), jsonSchema: { type: "array", items: { type: "string" } } },
      { name: "level", schema: nonZod(), jsonSchema: { enum: ["junior", "senior"] } },
      {
        name: "meta",
        schema: nonZod(),
        jsonSchema: { type: "object", properties: { region: { type: "string" } } },
      },
      { name: "kind", schema: nonZod(), jsonSchema: { const: "job" } },
    ];
    const collections: CollectionDef[] = [{ name: "jobs", fields }];
    const p = props({ collections, types: collections });
    expect(p["remote"]).toEqual({ type: "boolean" });
    expect(p["salary"]).toEqual({ type: "number" });
    expect(p["headcount"]).toEqual({ type: "integer" });
    expect(p["tags"]).toEqual({ type: "array", items: { type: "string" } });
    expect(p["level"]).toEqual({ type: "string", enum: ["junior", "senior"] });
    expect(p["meta"]).toEqual({ type: "object", properties: { region: { type: "string" } } });
    expect(p["kind"]).toEqual({ const: "job" });
  });

  it("attaches the field description alongside the portable hint", () => {
    const fields: FieldDef[] = [
      { name: "remote", schema: nonZod(), jsonSchema: { type: "boolean" }, description: "remote-eligible" },
    ];
    const collections: CollectionDef[] = [{ name: "jobs", fields }];
    expect(props({ collections, types: collections })["remote"]).toEqual({
      type: "boolean",
      description: "remote-eligible",
    });
  });

  it("the shared fixture's hand-rolled boolean field now emits {type:'boolean'} (was string)", () => {
    // `jobsDefinition.remote` uses a vendor:'test' boolean schema + a portable jsonSchema hint.
    const remote = props(jobsDefinition)["remote"];
    expect(remote).toEqual({ type: "boolean" });
  });

  it("a non-Zod field WITHOUT a hint still lowers to the conservative string default", () => {
    const fields: FieldDef[] = [{ name: "mystery", schema: nonZod() }];
    const collections: CollectionDef[] = [{ name: "jobs", fields }];
    expect(props({ collections, types: collections })["mystery"]).toEqual({ type: "string" });
  });
});

describe("openApiFromSchema — broadened Zod sniffing (array/object/native-enum)", () => {
  it("lowers a Zod array to {type:'array', items:<element>} and an object to its properties", () => {
    const fields: FieldDef[] = [
      { name: "tags", schema: z.array(z.string()) as unknown as FieldDef["schema"] },
      { name: "counts", schema: z.array(z.number().int()) as unknown as FieldDef["schema"] },
      {
        name: "meta",
        schema: z.object({ region: z.string(), open: z.boolean() }) as unknown as FieldDef["schema"],
      },
    ];
    const collections: CollectionDef[] = [{ name: "jobs", fields }];
    const doc = openApiFromSchema({ collections, types: collections });
    const p = (
      doc.components.schemas["jobs"] as { properties: Record<string, Record<string, unknown>> }
    ).properties;
    expect(p["tags"]).toEqual({ type: "array", items: { type: "string" } });
    expect(p["counts"]).toEqual({ type: "array", items: { type: "integer" } });
    expect(p["meta"]).toEqual({
      type: "object",
      properties: { region: { type: "string" }, open: { type: "boolean" } },
    });
  });

  it("lowers a Zod native enum to {type:'string', enum:[...members]}", () => {
    enum Level {
      Junior = "junior",
      Senior = "senior",
    }
    const fields: FieldDef[] = [
      { name: "level", schema: z.nativeEnum(Level) as unknown as FieldDef["schema"] },
    ];
    const collections: CollectionDef[] = [{ name: "jobs", fields }];
    const doc = openApiFromSchema({ collections, types: collections });
    const p = (
      doc.components.schemas["jobs"] as { properties: Record<string, Record<string, unknown>> }
    ).properties;
    expect(p["level"]).toEqual({ type: "string", enum: ["junior", "senior"] });
  });
});

describe("validate — additive diagnostics + shared helpers", () => {
  it("tags an unknown param with code 'unknown_param' and the canonical message", async () => {
    const result = await validateQuery(jobs, { title: "x" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const issue = result.issues.find((i) => i.field === "title")!;
      expect(issue.code).toBe("unknown_param");
      expect(issue.message).toBe(unknownParamMessage("title", "jobs"));
    }
  });

  it("tags a schema rejection with code 'invalid_value'", async () => {
    const result = await validateQuery(jobs, { remote: "maybe" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i) => i.field === "remote" && i.code === "invalid_value")).toBe(
        true,
      );
    }
  });

  it("filterableFieldMap exposes exactly the filterable fields by name", () => {
    const map = filterableFieldMap(jobs);
    expect([...map.keys()].sort()).toEqual(["remote", "team"]);
    expect(map.get("title")).toBeUndefined();
  });

  it("validates known fields and is deterministic across async settle order", async () => {
    // A schema that resolves asynchronously and out of order still yields a stable result.
    const slow = (delay: number): FieldDef["schema"] => ({
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value: unknown) =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ value: String(value) }), delay),
          ),
      },
    });
    const collection: CollectionDef = {
      name: "c",
      fields: [
        { name: "a", schema: slow(20), filterable: true },
        { name: "b", schema: slow(1), filterable: true },
      ],
    };
    const result = await validateQuery(collection, { a: "1", b: "2" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ a: "1", b: "2" });
  });
});

describe("buildRestSurface — repeated-param policy (default 'last' unchanged)", () => {
  function pipelineCapturing(records: { intent?: unknown }): RestPipeline {
    return {
      resolve: vi.fn((intent: unknown) => {
        records.intent = intent;
        // Grounded plan: even an empty result set is backed by the query source it was read from,
        // so the provenance guard (FR-014) admits the empty `[]` projection below.
        return { catalogId: "jobs", intent, provenance: [{ id: "query:jobs" }] };
      }),
      render: {
        project: (_p, audience) => ({
          audience,
          contentType: "application/json",
          body: "[]",
        }),
      },
    };
  }

  it("defaults to last-value collapse (?team=a&team=b -> b)", async () => {
    const records: { intent?: unknown } = {};
    const handler = buildRestSurface(jobsDefinition, { pipeline: pipelineCapturing(records) });
    await handler(new Request("http://localhost/api/jobs?team=a&team=b"));
    expect(records.intent).toEqual({ collection: "jobs", filters: { team: "b" } });
  });

  it("'first' keeps the first repeated value", async () => {
    const records: { intent?: unknown } = {};
    const handler = buildRestSurface(jobsDefinition, {
      pipeline: pipelineCapturing(records),
      repeatedParams: "first",
    });
    await handler(new Request("http://localhost/api/jobs?team=a&team=b"));
    expect(records.intent).toEqual({ collection: "jobs", filters: { team: "a" } });
  });

  it("'array' passes the full array, which a scalar field schema rejects as a 400", async () => {
    const handler = buildRestSurface(jobsDefinition, {
      pipeline: pipelineCapturing({}),
      repeatedParams: "array",
    });
    const res = await handler(new Request("http://localhost/api/jobs?team=a&team=b"));
    expect(res.status).toBe(400);
  });
});

describe("buildRestSurface — extra headers + malformed-URL hardening (additive)", () => {
  it("merges host-supplied headers onto every response without overriding content-type", async () => {
    const handler = buildRestSurface(jobsDefinition, {
      headers: { "access-control-allow-origin": "*" },
    });
    const res = await handler(new Request("http://localhost/api/openapi.json"));
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("content-type")).toBe("application/json");
  });

  it("404s an unknown path while still carrying the extra headers", async () => {
    const handler = buildRestSurface(jobsDefinition, { headers: { "x-ever": "1" } });
    const res = await handler(new Request("http://localhost/api/nope"));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-ever")).toBe("1");
  });
});

describe("toRestH3App — real h3 mount serves identically to the bare Fetch handler", () => {
  it("serves the OpenAPI document through the h3 app (same route set, FR-004)", async () => {
    const { app, fetch } = toRestH3App(jobsDefinition);
    expect(typeof app.use).toBe("function"); // a real h3 app is returned for further middleware
    const res = await fetch(new Request("http://localhost/api/openapi.json"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { openapi: string };
    expect(body.openapi).toBe("3.1.0");
  });

  it("404s an unknown path and 400s a non-conforming query, exactly like the bare handler", async () => {
    const { fetch } = toRestH3App(jobsDefinition);
    const miss = await fetch(new Request("http://localhost/api/nope"));
    expect(miss.status).toBe(404);
    const bad = await fetch(new Request("http://localhost/api/jobs?title=oops"));
    expect(bad.status).toBe(400);
  });

  it("503s a resolved request when no pipeline is wired (never fabricates output, Principle 5)", async () => {
    const { fetch } = toRestH3App(jobsDefinition);
    const res = await fetch(new Request("http://localhost/api/jobs"));
    expect(res.status).toBe(503);
  });
});

describe("normalizeIntent — drops unset filters (additive correctness)", () => {
  it("never stringifies an undefined filter value to the literal 'undefined'", () => {
    const intent = normalizeIntent("jobs", { team: "robotics", level: undefined });
    expect(intent).toEqual({ collection: "jobs", filters: { team: "robotics" } });
  });
});

describe("resolveContributions — opt-in capability reporting (default off)", () => {
  it("reports the shared capability on the conflict when reportCapability is set", () => {
    try {
      resolveContributions(
        [
          { plugin: "@ever-zero/proto-rest", contribution: { path: "/api", capabilities: ["read"] } },
          { plugin: "@ever-zero/other", contribution: { path: "/api", capabilities: ["read", "act"] } },
        ],
        { reportCapability: true },
      );
      expect.unreachable("should have thrown");
    } catch (e) {
      const err = e as ProtocolConflictError;
      expect(err.report.capability).toBe("read");
      expect(err.message).toContain("capability 'read'");
    }
  });

  it("default mode leaves the report path-only (capability undefined)", () => {
    try {
      resolveContributions([
        { plugin: "@ever-zero/proto-rest", contribution: { path: "/api", capabilities: ["read"] } },
        { plugin: "@ever-zero/other", contribution: { path: "/api", capabilities: ["read"] } },
      ]);
      expect.unreachable("should have thrown");
    } catch (e) {
      expect((e as ProtocolConflictError).report.capability).toBeUndefined();
    }
  });

  it("reportCapability with NO shared capability leaves it undefined (sharedCapability empty arm)", () => {
    // Same path, disjoint capability sets -> sharedCapability finds nothing -> returns undefined
    // (conflict.ts the `shared.length > 0 ? ... : undefined` false branch).
    try {
      resolveContributions(
        [
          { plugin: "@ever-zero/proto-rest", contribution: { path: "/api", capabilities: ["read"] } },
          { plugin: "@ever-zero/other", contribution: { path: "/api", capabilities: ["act"] } },
        ],
        { reportCapability: true },
      );
      expect.unreachable("should have thrown");
    } catch (e) {
      const err = e as ProtocolConflictError;
      expect(err.report.capability).toBeUndefined();
      expect(err.message).not.toContain("capability '");
    }
  });
});

/** Keep the unused booleanSchema/stringSchema imports meaningful (used to assert filterability). */
describe("fixtures sanity (no-op guard against accidental fixture drift)", () => {
  it("the shared jobs fixture still exposes team + remote as filterable", () => {
    expect([...filterableFieldMap(jobs).keys()].sort()).toEqual(["remote", "team"]);
    expect(typeof stringSchema).toBe("function");
    expect(typeof booleanSchema).toBe("function");
  });
});
