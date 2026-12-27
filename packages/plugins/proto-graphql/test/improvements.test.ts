/**
 * Additive coverage for the flagship-hardening pass on @ever-zero/proto-graphql.
 *
 * Each test exercises a NEW, optional capability that defaults to the historical behavior:
 *   - scalarForField: the explicit `scalarHint` override (vendor-agnostic, lets a number be Float),
 *     optional/default/nullable unwrapping, and enum/literal -> String.
 *   - the lowering: explicit per-field `nullable:false` opts into a non-null GraphQL field.
 *   - buildGraphQLSurface: a custom `graphqlEndpoint`, opt-in `graphiql`, and the `yoga` passthrough
 *     (which can never detach the surface from its generated schema / stable endpoint).
 *
 * No existing assertion is changed or removed; these are purely additional. graphql-yoga runs
 * fully in-process over a `Request` — no socket is opened.
 */

import { describe, expect, it, vi } from "vitest";
import type { StandardSchemaV1 } from "@standard-schema/spec";

import {
  scalarForField,
  schemaToPothos,
  type CollectionReader,
} from "../src/schema-to-pothos.js";
import { buildGraphQLSurface, emptyGroundedReader } from "../src/contribution.js";
import { withTypesAlias } from "../src/data-definition.js";
import type { CollectionDef, DataDefinition, FieldDef } from "../src/data-definition.js";

/** A Standard-Schema field carrying an optional Zod-style private `_def.typeName` hint. */
function field(
  name: string,
  typeName: string | undefined,
  extra: Partial<FieldDef> = {},
): FieldDef {
  const schema = {
    "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) },
    _def: typeName ? { typeName } : {},
  } as unknown as StandardSchemaV1;
  return { name, schema, ...extra };
}

/**
 * A field whose `_def` wraps an inner kind (optional/default/nullable), to exercise unwrapping.
 * `innerChecks` lets the wrapped number carry Zod's `.int()` refinement so the Int/Float
 * distinction survives unwrapping (a wrapped `z.number().int()` still lowers to `Int`).
 */
function wrappedField(
  name: string,
  wrapper: string,
  innerTypeName: string,
  extra: Partial<FieldDef> = {},
  innerChecks?: ReadonlyArray<{ kind?: string }>,
): FieldDef {
  const innerDef: Record<string, unknown> = { typeName: innerTypeName };
  if (innerChecks !== undefined) innerDef["checks"] = innerChecks;
  const schema = {
    "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) },
    _def: { typeName: wrapper, innerType: { _def: innerDef } },
  } as unknown as StandardSchemaV1;
  return { name, schema, ...extra };
}

describe("scalarForField — explicit scalarHint override (additive, vendor-agnostic)", () => {
  it("an explicit scalarHint wins over auto-detection (Float for a number, etc.)", () => {
    expect(scalarForField(field("salary", "ZodNumber", { scalarHint: "Float" }))).toBe("Float");
    expect(scalarForField(field("flag", undefined, { scalarHint: "Boolean" }))).toBe("Boolean");
    expect(scalarForField(field("n", undefined, { scalarHint: "Int" }))).toBe("Int");
  });

  it("auto-detection maps an unconstrained number to Float, an .int() number to Int, bool to Boolean", () => {
    // A bare `z.number()` is fractional -> Float; the `scalarHint` remains the way to force Int.
    expect(scalarForField(field("salary", "ZodNumber"))).toBe("Float");
    expect(scalarForField(field("headcount", "ZodNumber", { scalarHint: "Int" }))).toBe("Int");
    expect(scalarForField(field("remote", "ZodBoolean"))).toBe("Boolean");
    expect(scalarForField(field("title", "ZodString"))).toBe("String");
    expect(scalarForField(field("mystery", undefined))).toBe("String");
  });

  it("reads the schema's own .int() check to map an integer-constrained number to Int", () => {
    const headcount: FieldDef = {
      name: "headcount",
      schema: {
        "~standard": { version: 1, vendor: "test", validate: (v: unknown) => ({ value: v }) },
        _def: { typeName: "ZodNumber", checks: [{ kind: "int" }] },
      } as unknown as StandardSchemaV1,
    };
    expect(scalarForField(headcount)).toBe("Int");
  });

  it("maps Zod enum/literal/native-enum to the String scalar (still expressible)", () => {
    expect(scalarForField(field("level", "ZodEnum"))).toBe("String");
    expect(scalarForField(field("kind", "ZodLiteral"))).toBe("String");
    expect(scalarForField(field("color", "ZodNativeEnum"))).toBe("String");
  });

  it("unwraps optional/default/nullable wrappers to the inner scalar", () => {
    expect(scalarForField(wrappedField("active", "ZodOptional", "ZodBoolean"))).toBe("Boolean");
    // A wrapped bare number is fractional -> Float; a wrapped `.int()` number stays Int.
    expect(scalarForField(wrappedField("ratio", "ZodDefault", "ZodNumber"))).toBe("Float");
    expect(
      scalarForField(wrappedField("count", "ZodDefault", "ZodNumber", {}, [{ kind: "int" }])),
    ).toBe("Int");
    expect(scalarForField(wrappedField("note", "ZodNullable", "ZodString"))).toBe("String");
  });
});

describe("schemaToPothos — explicit non-null fields (additive nullable:false)", () => {
  function objectFieldTypes(
    schema: ReturnType<typeof schemaToPothos>,
    typeName: string,
  ): Record<string, string> {
    const type = schema.getType(typeName) as {
      getFields(): Record<string, { type: { toString(): string } }>;
    };
    const out: Record<string, string> = {};
    for (const [name, f] of Object.entries(type.getFields())) out[name] = f.type.toString();
    return out;
  }

  it("renders a non-null GraphQL field for nullable:false, nullable otherwise", () => {
    const def: DataDefinition = withTypesAlias({
      collections: [
        {
          name: "jobs",
          fields: [
            field("title", "ZodString", { nullable: false }),
            field("team", "ZodString"),
          ],
        },
      ],
    });
    const types = objectFieldTypes(schemaToPothos(def, emptyGroundedReader), "Jobs");
    expect(types["title"]).toBe("String!"); // explicit non-null
    expect(types["team"]).toBe("String"); // default nullable preserved
  });
});

describe("buildGraphQLSurface — endpoint + yoga passthrough (defaults unchanged)", () => {
  const jobsDef: DataDefinition = withTypesAlias({
    collections: [
      { name: "jobs", fields: [field("title", "ZodString")] } as CollectionDef,
    ],
  });

  async function post(
    handler: (req: Request) => Response | Promise<Response>,
    path: string,
    query: string,
  ): Promise<Response> {
    return handler(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ query }),
      }),
    );
  }

  it("serves at a custom graphqlEndpoint while 404ing the default path", async () => {
    const handler = buildGraphQLSurface(jobsDef, { graphqlEndpoint: "/api/graphql" });
    const ok = await post(handler, "/api/graphql", `{ jobs { title } }`);
    expect(ok.status).toBe(200);
    const json = (await ok.json()) as { data?: unknown };
    expect(json.data).toEqual({ jobs: [] });

    const miss = await post(handler, "/graphql", `{ jobs { title } }`);
    expect(miss.status).toBe(404);
  });

  it("the yoga passthrough cannot detach the surface from its generated schema / endpoint", async () => {
    // Even when a host tries to override schema/endpoint via `yoga`, the load-bearing fields win.
    const reader: CollectionReader = { read: vi.fn(() => [{ title: "Real Role" }]) };
    const handler = buildGraphQLSurface(jobsDef, {
      reader,
      yoga: { graphqlEndpoint: "/evil", schema: undefined },
    });
    const res = await post(handler, "/graphql", `{ jobs { title } }`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data?: unknown; errors?: unknown };
    expect(json.errors).toBeUndefined();
    expect(json.data).toEqual({ jobs: [{ title: "Real Role" }] });
    expect(reader.read).toHaveBeenCalledTimes(1);
  });

  it("defaults keep GraphiQL/landing page off (machine surface, Principle 6)", async () => {
    const handler = buildGraphQLSurface(jobsDef);
    // A browser-style GET for the GraphiQL UI is NOT served as HTML by default.
    const res = await handler(
      new Request("http://localhost/graphql", {
        method: "GET",
        headers: { accept: "text/html" },
      }),
    );
    const contentType = res.headers.get("content-type") ?? "";
    expect(contentType).not.toContain("text/html");
  });
});
