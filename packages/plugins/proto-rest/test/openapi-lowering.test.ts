/**
 * E2E for the B12 OpenAPI lowering: the SAME data definition -> a REAL JSON-Schema/OpenAPI 3.1
 * document, where non-Zod portable-hint fields AND Zod-backed fields both lower to precise schema
 * nodes (enums, formats, number/boolean/array types, numeric/string/array bounds) — never the M2
 * permissive `{type:'string'}` stub for a field whose hint declares a real type/constraint.
 *
 * No creds. No new dependency: `ajv` is not a dependency of this package and pnpm's strict layout
 * does not expose it to this package's resolver (probed — `import('ajv/dist/2020')` fails here), so
 * per the task fallback we VALIDATE the emitted document STRUCTURALLY in-test with a focused
 * OpenAPI-3.1 / JSON-Schema-2020-12 well-formedness walker defined below. It asserts:
 *   - the document is a well-formed OpenAPI 3.1 object (version, info, paths, components);
 *   - every schema node uses ONLY keywords valid for its declared `type` (no `format` on a number,
 *     no `multipleOf` on a string, etc.) — i.e. nothing the validator would not enforce;
 *   - enums are present where declared, formats are the correct JSON-Schema tokens, and numeric /
 *     string / array bounds are carried through; and crucially
 *   - NO typed field degrades to a bare permissive `{type:'string'}` when its hint/`_def` declared a
 *     real type, enum, format, or bound (the exact stub this change removes).
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { openApiFromSchema, type OpenApiDocument } from "../src/openapi-from-schema.js";
import type { CollectionDef, DataDefinition, FieldDef } from "../src/data-definition.js";

/* ---------------------------------------------------------------- structural OAS-3.1 validator */

/** The JSON-Schema 2020-12 scalar/composite types OpenAPI 3.1 permits for a field node. */
const VALID_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object", "null"]);

/** Keywords that are only meaningful for a given base `type` — used to reject mis-applied keywords. */
const TYPE_SCOPED: Record<string, ReadonlySet<string>> = {
  string: new Set(["format", "minLength", "maxLength", "pattern"]),
  number: new Set(["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]),
  integer: new Set(["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]),
  array: new Set(["items", "minItems", "maxItems", "uniqueItems"]),
  object: new Set(["properties", "required", "additionalProperties"]),
};

/** Keywords valid on ANY schema node regardless of type. */
const TYPE_AGNOSTIC = new Set([
  "type",
  "enum",
  "const",
  "description",
  "default",
  "example",
  "title",
  "$ref",
]);

/** The well-known JSON-Schema string `format` tokens this lowering is allowed to emit. */
const KNOWN_FORMATS = new Set([
  "date-time",
  "date",
  "time",
  "duration",
  "email",
  "hostname",
  "ipv4",
  "ipv6",
  "uri",
  "uri-reference",
  "uuid",
  "regex",
  "byte",
  "binary",
]);

/** A structural error found while walking the emitted document (path + message). */
interface StructuralError {
  path: string;
  message: string;
}

/** The normalized set of base types for a node (handles the 3.1 `[t, "null"]` tuple form). */
function baseTypes(node: Record<string, unknown>): string[] {
  const t = node["type"];
  if (typeof t === "string") return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === "string");
  return [];
}

/**
 * Recursively validate a JSON-Schema node embedded in the OpenAPI document. A `$ref` node is a
 * leaf (assumed resolvable against `components/schemas`). Pushes any structural violations found.
 */
function validateSchemaNode(node: unknown, path: string, errs: StructuralError[]): void {
  if (node === null || typeof node !== "object") {
    errs.push({ path, message: "schema node is not an object" });
    return;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj["$ref"] === "string") return; // a reference; resolved elsewhere.

  const types = baseTypes(obj);
  for (const t of types) {
    if (!VALID_TYPES.has(t)) errs.push({ path, message: `invalid JSON-Schema type '${t}'` });
  }

  // Every keyword must be type-agnostic OR scoped to one of this node's declared types.
  const allowed = new Set<string>(TYPE_AGNOSTIC);
  for (const t of types) for (const k of TYPE_SCOPED[t] ?? []) allowed.add(k);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errs.push({
        path,
        message: `keyword '${key}' is not valid for type [${types.join(",") || "<none>"}]`,
      });
    }
  }

  // A declared `format` must be a recognized JSON-Schema token (and only on a string).
  if (obj["format"] !== undefined) {
    if (!types.includes("string")) {
      errs.push({ path, message: `'format' present on non-string type [${types.join(",")}]` });
    } else if (!KNOWN_FORMATS.has(obj["format"] as string)) {
      errs.push({ path, message: `unknown format '${String(obj["format"])}'` });
    }
  }

  // `enum`, if present, must be a non-empty array.
  if (obj["enum"] !== undefined) {
    if (!Array.isArray(obj["enum"]) || obj["enum"].length === 0) {
      errs.push({ path, message: "'enum' must be a non-empty array" });
    }
  }

  // Numeric bounds must be numbers.
  for (const k of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]) {
    if (obj[k] !== undefined && typeof obj[k] !== "number") {
      errs.push({ path, message: `'${k}' must be a number` });
    }
  }

  // Recurse into composite children.
  if (obj["items"] !== undefined) validateSchemaNode(obj["items"], `${path}/items`, errs);
  if (obj["properties"] !== undefined && typeof obj["properties"] === "object") {
    for (const [k, v] of Object.entries(obj["properties"] as Record<string, unknown>)) {
      validateSchemaNode(v, `${path}/properties/${k}`, errs);
    }
  }
}

/**
 * Validate the whole emitted OpenAPI 3.1 document structurally. Returns the list of violations
 * (empty == valid). Checks the envelope (version/info/paths/components), every operation's
 * parameter schemas and response `$ref`s, and every component schema node.
 */
function validateOpenApi31(doc: OpenApiDocument): StructuralError[] {
  const errs: StructuralError[] = [];
  if (doc.openapi !== "3.1.0") errs.push({ path: "/openapi", message: "must be '3.1.0'" });
  if (!doc.info || typeof doc.info.title !== "string" || typeof doc.info.version !== "string") {
    errs.push({ path: "/info", message: "info.title and info.version are required strings" });
  }
  if (!doc.paths || typeof doc.paths !== "object") {
    errs.push({ path: "/paths", message: "paths object required" });
  }
  if (!doc.components || typeof doc.components.schemas !== "object") {
    errs.push({ path: "/components/schemas", message: "components.schemas object required" });
  }

  for (const [p, item] of Object.entries(doc.paths)) {
    const get = (item as { get?: Record<string, unknown> }).get;
    if (get === undefined) continue;
    if (typeof get["operationId"] !== "string") {
      errs.push({ path: `/paths${p}/get/operationId`, message: "operationId must be a string" });
    }
    const params = (get["parameters"] as Array<Record<string, unknown>>) ?? [];
    params.forEach((param, i) => {
      const base = `/paths${p}/get/parameters/${i}`;
      if (typeof param["name"] !== "string") errs.push({ path: base, message: "name required" });
      if (param["in"] !== "query") errs.push({ path: base, message: "parameter `in` must be query" });
      validateSchemaNode(param["schema"], `${base}/schema`, errs);
    });
  }

  for (const [name, schema] of Object.entries(doc.components.schemas)) {
    validateSchemaNode(schema, `/components/schemas/${name}`, errs);
  }
  return errs;
}

/* ------------------------------------------------------------------------------- the fixtures */

/** A hand-rolled (vendor:'test') Standard-Schema carrying no Zod `_def` — like Valibot/ArkType. */
function nonZod(): FieldDef["schema"] {
  return { "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) } };
}

/** A collection that exercises EVERY portable-hint shape (formats, bounds, enums, arrays, nullable). */
function portableHintDefinition(): DataDefinition {
  const fields: FieldDef[] = [
    // A typed string WITH a real format — previously a bare permissive string.
    { name: "createdAt", schema: nonZod(), jsonSchema: { type: "string", format: "date-time" } },
    { name: "contact", schema: nonZod(), jsonSchema: { type: "string", format: "email" }, filterable: true },
    { name: "id", schema: nonZod(), jsonSchema: { type: "string", format: "uuid" } },
    { name: "homepage", schema: nonZod(), jsonSchema: { type: "string", format: "uri" } },
    // A string with length + pattern bounds.
    {
      name: "slug",
      schema: nonZod(),
      jsonSchema: { type: "string", minLength: 3, maxLength: 40, pattern: "^[a-z0-9-]+$" },
      filterable: true,
    },
    // Numeric fields with real bounds.
    { name: "salary", schema: nonZod(), jsonSchema: { type: "number", minimum: 0, multipleOf: 1000 } },
    {
      name: "headcount",
      schema: nonZod(),
      jsonSchema: { type: "integer", minimum: 1, exclusiveMaximum: 10000 },
      filterable: true,
    },
    // An enum (no explicit type -> string).
    { name: "level", schema: nonZod(), jsonSchema: { enum: ["junior", "mid", "senior"] }, filterable: true },
    // An array with element schema + length bounds + uniqueness.
    {
      name: "tags",
      schema: nonZod(),
      jsonSchema: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 8, uniqueItems: true },
    },
    // A nullable typed field -> [type, 'null'] (3.1 form, not the 3.0 `nullable` keyword).
    { name: "note", schema: nonZod(), jsonSchema: { type: "string", nullable: true } },
    // A literal const.
    { name: "kind", schema: nonZod(), jsonSchema: { const: "job" } },
  ];
  const collections: CollectionDef[] = [{ name: "jobs", fields, guidance: "Open roles." }];
  return { collections, types: collections };
}

/** A collection of REAL Zod fields carrying formats/bounds the sniffer must lower from `_def`. */
function zodConstraintDefinition(): DataDefinition {
  const fields: FieldDef[] = [
    { name: "email", schema: z.string().email() as unknown as FieldDef["schema"], filterable: true },
    { name: "createdAt", schema: z.string().datetime() as unknown as FieldDef["schema"] },
    { name: "id", schema: z.string().uuid() as unknown as FieldDef["schema"] },
    { name: "homepage", schema: z.string().url() as unknown as FieldDef["schema"] },
    { name: "slug", schema: z.string().min(3).max(40).regex(/^[a-z0-9-]+$/) as unknown as FieldDef["schema"] },
    { name: "salary", schema: z.number().min(0).multipleOf(1000) as unknown as FieldDef["schema"] },
    { name: "headcount", schema: z.number().int().positive() as unknown as FieldDef["schema"], filterable: true },
    // `.lt(100)` is an EXCLUSIVE max -> the Zod-number sniffer emits `exclusiveMaximum` (347).
    { name: "score", schema: z.number().lt(100) as unknown as FieldDef["schema"] },
    // `.max(5)` is an INCLUSIVE max -> the Zod-number sniffer emits `maximum` (line 348).
    { name: "rating", schema: z.number().max(5) as unknown as FieldDef["schema"] },
    // `z.string().length(8)` -> both minLength + maxLength emitted (zodStringKeywords 329-331).
    { name: "code", schema: z.string().length(8) as unknown as FieldDef["schema"] },
    // A real `z.enum([...])` -> the ZodEnum array arm lowers to `{ type:'string', enum:[...] }`.
    { name: "stage", schema: z.enum(["open", "closed"]) as unknown as FieldDef["schema"], filterable: true },
    // A real `z.nativeEnum(...)` with members -> the ZodNativeEnum array arm (members.length > 0).
    {
      name: "priority",
      schema: z.nativeEnum({ LOW: "low", HIGH: "high" }) as unknown as FieldDef["schema"],
    },
    // The remaining Zod string FORMATS the sniffer maps (zodStringFormat date/time/duration/ip/cidr).
    { name: "day", schema: z.string().date() as unknown as FieldDef["schema"] },
    { name: "clock", schema: z.string().time() as unknown as FieldDef["schema"] },
    { name: "span", schema: z.string().duration() as unknown as FieldDef["schema"] },
    { name: "addr", schema: z.ipv4() as unknown as FieldDef["schema"] },
    { name: "subnet", schema: z.cidrv4() as unknown as FieldDef["schema"] },
    // `z.optional().nullable()` -> ZodNullable is the OUTER wrapper, so isOptionalField descends
    // through it (149-151) to find the inner ZodOptional and return true.
    { name: "maybe", schema: z.string().optional().nullable() as unknown as FieldDef["schema"] },
    // A real `z.object({...})` -> the ZodObject arm reads the shape thunk + lowers nested props.
    {
      name: "address",
      schema: z.object({ city: z.string(), zip: z.number().int() }) as unknown as FieldDef["schema"],
    },
    { name: "tags", schema: z.array(z.string()).min(1).max(8) as unknown as FieldDef["schema"] },
  ];
  const collections: CollectionDef[] = [{ name: "jobs", fields }];
  return { collections, types: collections };
}

/** Read the component-schema property map for a single-collection definition. */
function props(doc: OpenApiDocument, collection: string): Record<string, Record<string, unknown>> {
  return (
    doc.components.schemas[collection] as { properties: Record<string, Record<string, unknown>> }
  ).properties;
}

/* ----------------------------------------------------------------------------------- the tests */

describe("openApiFromSchema E2E — emitted document is a well-formed OpenAPI 3.1 / 2020-12 schema", () => {
  it("the portable-hint document passes the structural OpenAPI 3.1 validator (no violations)", () => {
    const doc = openApiFromSchema(portableHintDefinition(), { title: "Jobs", version: "1.0.0" });
    const errs = validateOpenApi31(doc);
    expect(errs).toEqual([]);
  });

  it("the Zod-constraint document passes the structural OpenAPI 3.1 validator (no violations)", () => {
    const doc = openApiFromSchema(zodConstraintDefinition(), { title: "Jobs", version: "1.0.0" });
    const errs = validateOpenApi31(doc);
    expect(errs).toEqual([]);
  });
});

describe("openApiFromSchema E2E — portable hints lower to REAL JSON Schema (B12 stub removed)", () => {
  const doc = openApiFromSchema(portableHintDefinition());
  const p = props(doc, "jobs");

  it("typed string fields carry their FORMAT (not a bare permissive string)", () => {
    expect(p["createdAt"]).toEqual({ type: "string", format: "date-time" });
    expect(p["contact"]).toEqual({ type: "string", format: "email" });
    expect(p["id"]).toEqual({ type: "string", format: "uuid" });
    expect(p["homepage"]).toEqual({ type: "string", format: "uri" });
  });

  it("string length + pattern bounds are emitted", () => {
    expect(p["slug"]).toEqual({ type: "string", minLength: 3, maxLength: 40, pattern: "^[a-z0-9-]+$" });
  });

  it("numeric bounds (minimum / exclusiveMaximum / multipleOf) are emitted on the right type", () => {
    expect(p["salary"]).toEqual({ type: "number", minimum: 0, multipleOf: 1000 });
    expect(p["headcount"]).toEqual({ type: "integer", minimum: 1, exclusiveMaximum: 10000 });
  });

  it("an enum hint yields {type:'string', enum:[...]} (typed, not a bare string)", () => {
    expect(p["level"]).toEqual({ type: "string", enum: ["junior", "mid", "senior"] });
  });

  it("array hints carry items + length bounds + uniqueItems", () => {
    expect(p["tags"]).toEqual({
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: 8,
      uniqueItems: true,
    });
  });

  it("a nullable typed field widens to the 3.1 [type,'null'] tuple (never the 3.0 `nullable` keyword)", () => {
    expect(p["note"]).toEqual({ type: ["string", "null"] });
    expect(p["note"]).not.toHaveProperty("nullable");
  });

  it("a const literal still lowers to {const}", () => {
    expect(p["kind"]).toEqual({ const: "job" });
  });

  it("NO typed field is a bare permissive {type:'string'} — every declared field carries its constraint", () => {
    // The exact M2 stub this change removes: a field whose hint declared a real type/format/enum/
    // bound must NOT collapse to a lone {type:'string'} with no further keywords.
    for (const name of ["createdAt", "contact", "id", "homepage", "slug", "level"]) {
      const node = p[name]!;
      const keys = Object.keys(node);
      const bare = keys.length === 1 && node["type"] === "string";
      expect(bare, `${name} degraded to a bare permissive string`).toBe(false);
    }
  });
});

describe("openApiFromSchema E2E — Zod `_def` formats/bounds are sniffed into REAL JSON Schema", () => {
  const doc = openApiFromSchema(zodConstraintDefinition());
  const p = props(doc, "jobs");

  it("Zod string formats (.email/.datetime/.uuid/.url) lower to JSON-Schema formats", () => {
    expect(p["email"]).toEqual({ type: "string", format: "email" });
    expect(p["createdAt"]).toEqual({ type: "string", format: "date-time" });
    expect(p["id"]).toEqual({ type: "string", format: "uuid" });
    expect(p["homepage"]).toEqual({ type: "string", format: "uri" });
  });

  it("Zod string length + regex lower to minLength/maxLength/pattern", () => {
    expect(p["slug"]).toEqual({
      type: "string",
      minLength: 3,
      maxLength: 40,
      pattern: "^[a-z0-9-]+$",
    });
  });

  it("Zod numeric bounds lower to minimum/exclusiveMinimum/multipleOf on the right type", () => {
    // .min(0) is inclusive -> minimum; .multipleOf(1000) -> multipleOf.
    expect(p["salary"]).toEqual({ type: "number", minimum: 0, multipleOf: 1000 });
    // .int() -> integer; .positive() is .gt(0) -> exclusiveMinimum:0.
    expect(p["headcount"]).toEqual({ type: "integer", exclusiveMinimum: 0 });
  });

  it("a Zod array with length bounds lowers items + minItems/maxItems", () => {
    expect(p["tags"]).toEqual({
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: 8,
    });
  });

  it("the filterable Zod fields surface their constrained schema as query parameters too", () => {
    const op = (doc.paths["/api/jobs"] as { get: { parameters: Array<{ name: string; schema: Record<string, unknown> }> } }).get;
    const email = op.parameters.find((x) => x.name === "email")!;
    const headcount = op.parameters.find((x) => x.name === "headcount")!;
    expect(email.schema).toEqual({ type: "string", format: "email" });
    expect(headcount.schema).toEqual({ type: "integer", exclusiveMinimum: 0 });
  });
});

describe("openApiFromSchema E2E — additive guarantee: untyped fields still default to plain string", () => {
  it("a non-Zod field WITHOUT a hint, and a plain Zod string, both stay {type:'string'}", () => {
    const fields: FieldDef[] = [
      { name: "mystery", schema: nonZod() },
      { name: "plain", schema: z.string() as unknown as FieldDef["schema"] },
    ];
    const collections: CollectionDef[] = [{ name: "jobs", fields }];
    const doc = openApiFromSchema({ collections, types: collections });
    const p = props(doc, "jobs");
    expect(p["mystery"]).toEqual({ type: "string" });
    expect(p["plain"]).toEqual({ type: "string" });
    // And the whole doc is still structurally valid.
    expect(validateOpenApi31(doc)).toEqual([]);
  });
});
