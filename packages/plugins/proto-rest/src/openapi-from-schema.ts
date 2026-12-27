/**
 * @ever-zero/proto-rest — the SAME data definition -> a published OpenAPI 3.1 document (FR-004).
 *
 * The OpenAPI doc describes EXACTLY the generated routes (see ./routes-from-schema) and
 * regenerates when the definition changes — no hand-edit (FR-002, FR-015). Served at
 * `/api/openapi.json` so agents can discover the surface (quickstart §2).
 *
 * Substrate note (§36 Table 18, impl ref 17): the planned path is "h3 + zod-openapi". Rather than
 * hard-depend on `zod-openapi`'s document-builder API (and force every field schema to be a Zod
 * instance), we derive the document deterministically from the data definition's FieldDefs. The
 * type of a field is resolved in precedence order:
 *   1. an EXPLICIT, portable `field.jsonSchema` hint (works for ANY vendor — Valibot/ArkType/a
 *      hand-rolled Standard-Schema — so a non-Zod field is no longer flattened to `string`);
 *   2. otherwise Zod's private `_def`, read WITHOUT importing zod, to emit a precise JSON-Schema
 *      type (boolean/integer/number/enum/const/array/object);
 *   3. otherwise the conservative, always-correct `{type:'string'}` default.
 *
 * Each collection's component schema lowers EVERY field this way (type/enum/format/bounds) and adds
 * the JSON-Schema `required` array of its non-omittable fields — a field is omittable only when its
 * Zod schema is `.optional()`/`.default()` or its portable hint declares a `default`. `required` is
 * emitted only when non-empty, so an all-optional collection keeps its prior `{type, properties}`.
 *
 * The lowering NEVER claims a constraint the validator does not enforce: an unknown schema with no
 * portable hint lowers to plain `string` exactly as before. The portable hint, the broadened Zod
 * sniffing, and the `required` array are additive precision upgrades only.
 */

import type {
  CollectionDef,
  DataDefinition,
  FieldDef,
  JsonSchemaHint,
  JsonSchemaType,
} from "./data-definition.js";
import { API_PREFIX } from "./routes-from-schema.js";
import { filterableFields } from "./validate.js";

/** The published machine-readable contract — OpenAPI 3.1 (FR-004). */
export interface OpenApiDocument {
  readonly openapi: "3.1.0";
  readonly info: {
    readonly title: string;
    readonly version: string;
    readonly description?: string;
  };
  readonly servers?: ReadonlyArray<{ readonly url: string; readonly description?: string }>;
  readonly paths: Record<string, unknown>;
  readonly components: { readonly schemas: Record<string, unknown> };
}

/** A single declared server entry for the emitted document (additive; OpenAPI `servers`). */
export interface OpenApiServer {
  readonly url: string;
  readonly description?: string;
}

/** Options for the emitted document (title/version come from the site, not invented here). */
export interface OpenApiOptions {
  readonly title?: string;
  /** The spec version string. Bumped on a breaking schema change (FR-015; D12 back-compat policy). */
  readonly version?: string;
  /** Optional top-level `info.description` (additive — omitted when unset, exactly as before). */
  readonly description?: string;
  /** Optional `servers` list so agents can resolve the surface's base URL (additive). */
  readonly servers?: readonly OpenApiServer[];
  /**
   * Override how a collection's list `operationId` is derived. Defaults to `list_<collection>`
   * (the established id). Additive: unset preserves current ids exactly.
   */
  readonly operationId?: (collectionName: string) => string;
}

/**
 * One element of a Zod `_def.checks` array. Modeled loosely (every field optional) because the
 * shape varies by `kind`: a number `min` carries `{value, inclusive}`, a string `regex` carries
 * `{regex}`, a string `datetime` carries `{offset}`, etc. Sniffed structurally; zod is NOT imported.
 */
interface ZodCheck {
  kind?: string;
  value?: number;
  inclusive?: boolean;
  regex?: RegExp;
  /** `z.string().datetime({offset:true})` allows a timezone offset (still a `date-time` format). */
  offset?: boolean;
}

/** Zod's private definition shape — sniffed structurally; zod is NOT imported (mirrors §74.1). */
interface ZodDefLike {
  typeName?: string;
  /** `ZodOptional` / `ZodDefault` / `ZodNullable` wrap an inner schema. */
  innerType?: { _def?: ZodDefLike };
  /**
   * Allowed values: a `ZodEnum` stores an array of string literals; a `ZodNativeEnum` stores an
   * object map of member name -> value (and, for numeric TS enums, the reverse name<->value pairs).
   */
  values?: readonly unknown[] | Record<string, unknown>;
  /** `ZodLiteral` carries its single allowed value. */
  value?: unknown;
  /**
   * `ZodString` and `ZodNumber` carry refinement checks. For a string: `kind` is a format
   * (`email`/`uuid`/`url`/`datetime`/...) or a length bound (`min`/`max`/`regex`). For a number:
   * `kind === 'int'` => integer, and `min`/`max`/`multipleOf` carry numeric bounds.
   */
  checks?: ReadonlyArray<ZodCheck>;
  /** `ZodArray` carries its element type as `type._def`. */
  type?: { _def?: ZodDefLike };
  /** `ZodArray` length bounds (`z.array(...).min(n)` / `.max(n)`). */
  minLength?: { value: number } | null;
  maxLength?: { value: number } | null;
  /** `ZodArray.length(n)`: both bounds at once. */
  exactLength?: { value: number } | null;
  /** `ZodObject` exposes its property schemas through a `shape()` thunk (or a `shape` object). */
  shape?: (() => Record<string, { _def?: ZodDefLike }>) | Record<string, { _def?: ZodDefLike }>;
}

/** One element of a Zod 4 `_def.checks` array: the bound or format sits in `_zod.def`. */
interface Zod4Check {
  _zod?: { def?: Zod4CheckDef };
}

interface Zod4CheckDef {
  check?: string;
  value?: unknown;
  inclusive?: boolean;
  minimum?: number;
  maximum?: number;
  length?: number;
  format?: string;
  pattern?: RegExp;
}

/** The subset of a Zod 4 `_def` this module reads. Its `type` is a string such as `"number"`. */
interface Zod4DefLike extends Zod4CheckDef {
  type: string;
  innerType?: { _def?: ZodDefLike };
  element?: { _def?: ZodDefLike };
  entries?: Record<string, unknown>;
  values?: readonly unknown[];
  checks?: ReadonlyArray<Zod4Check>;
  shape?: Record<string, { _def?: ZodDefLike }>;
}

/** Zod 4 names of the string formats that Zod 3 called something else. */
const ZOD4_FORMAT_KINDS: Record<string, string> = { ipv4: "ip", cidrv4: "cidr" };

/** Translate one Zod 4 check to the Zod 3 shape. */
function fromZod4Check(c: Zod4CheckDef): ZodCheck[] {
  const value = typeof c.value === "number" ? c.value : undefined;
  switch (c.check) {
    case "greater_than":
      return [{ kind: "min", value, inclusive: c.inclusive }];
    case "less_than":
      return [{ kind: "max", value, inclusive: c.inclusive }];
    case "multiple_of":
      return [{ kind: "multipleOf", value }];
    case "number_format":
      return c.format?.includes("int") ? [{ kind: "int" }] : [];
    case "min_length":
      return [{ kind: "min", value: c.minimum }];
    case "max_length":
      return [{ kind: "max", value: c.maximum }];
    case "length_equals":
      return [{ kind: "length", value: c.length }];
    case "string_format":
      return c.format === "regex"
        ? [{ kind: "regex", regex: c.pattern }]
        : [{ kind: ZOD4_FORMAT_KINDS[c.format ?? ""] ?? c.format }];
    default:
      return [];
  }
}

/** Translate a Zod 4 `_def` to the Zod 3 shape the lowering below reads. */
function fromZod4(def: Zod4DefLike): ZodDefLike {
  // `z.email()` and `z.int()` are their own check; `.email()` and `.int()` add one to the list.
  const own = def.check !== undefined ? fromZod4Check(def) : [];
  const checks = [...own, ...(def.checks ?? []).flatMap((c) => fromZod4Check(c._zod?.def ?? {}))];
  switch (def.type) {
    case "optional":
      return { typeName: "ZodOptional", innerType: def.innerType };
    case "default":
    case "prefault":
      return { typeName: "ZodDefault", innerType: def.innerType };
    case "nullable":
      return { typeName: "ZodNullable", innerType: def.innerType };
    case "string":
      return { typeName: "ZodString", checks };
    case "number":
      return { typeName: "ZodNumber", checks };
    case "boolean":
      return { typeName: "ZodBoolean" };
    case "enum":
      // Zod 4 has one enum type: `z.enum([...])` and `z.nativeEnum(E)` both keep an entries map.
      return { typeName: "ZodNativeEnum", values: def.entries };
    case "literal":
      // Zod 4 lets one literal accept several values; that is an enum in JSON Schema.
      return (def.values?.length ?? 0) > 1
        ? { typeName: "ZodEnum", values: def.values }
        : { typeName: "ZodLiteral", value: def.values?.[0] };
    case "array": {
      const bound = (kind: string): { value: number } | null => {
        const value = checks.find((c) => c.kind === kind || c.kind === "length")?.value;
        return value !== undefined ? { value } : null;
      };
      return { typeName: "ZodArray", type: def.element, minLength: bound("min"), maxLength: bound("max") };
    }
    case "object":
      return { typeName: "ZodObject", shape: def.shape };
    default:
      return {};
  }
}

/** Read a schema's private Zod `_def`, in the Zod 3 shape for either major version. */
function zodDefOf(schema: unknown): ZodDefLike | undefined {
  const def = (schema as { _def?: ZodDefLike | Zod4DefLike } | undefined)?._def;
  return typeof def?.type === "string" ? fromZod4(def as Zod4DefLike) : (def as ZodDefLike | undefined);
}

/** Read a field schema's optional Zod `_def`, unwrapping optional/default/nullable wrappers. */
function unwrapZodDef(field: FieldDef): ZodDefLike | undefined {
  let def = zodDefOf(field.schema);
  // Unwrap a bounded number of wrapper layers (optional(default(...)) etc.) without recursion risk.
  for (let i = 0; def !== undefined && i < 8; i++) {
    const tn = def.typeName;
    if (
      (tn === "ZodOptional" || tn === "ZodDefault" || tn === "ZodNullable") &&
      def.innerType?._def !== undefined
    ) {
      def = zodDefOf(def.innerType);
      continue;
    }
    break;
  }
  return def;
}

/**
 * Whether a field is OPTIONAL for the purpose of the component schema's `required` array — i.e. an
 * input may legitimately omit it. Mirrors `unwrapZodDef` but inspects the OUTERMOST wrapper(s):
 *   - a Zod `ZodOptional` (`.optional()`) or `ZodDefault` (`.default(x)`) makes the key omittable;
 *   - a portable {@link JsonSchemaHint} that declares a `default` mirrors `ZodDefault` (omittable);
 * `ZodNullable` alone does NOT make a field optional (the key is still required, its VALUE may be
 * null). Any other field — including a plain Zod type or a non-Zod schema with no hint — is required,
 * the conservative default (a declared field is part of every record). zod is NOT imported.
 */
function isOptionalField(field: FieldDef): boolean {
  if (field.jsonSchema?.default !== undefined) return true;
  let def = zodDefOf(field.schema);
  for (let i = 0; def !== undefined && i < 8; i++) {
    const tn = def.typeName;
    if (tn === "ZodOptional" || tn === "ZodDefault") return true;
    // A nullable wrapper keeps the key required; descend to catch `nullable().optional()` etc.
    if (tn === "ZodNullable" && def.innerType?._def !== undefined) {
      def = zodDefOf(def.innerType);
      continue;
    }
    break;
  }
  return false;
}

/** The names of a collection's REQUIRED fields, in declared order (omittable fields excluded). */
function requiredFieldNames(c: CollectionDef): string[] {
  return c.fields.filter((f) => !isOptionalField(f)).map((f) => f.name);
}

/**
 * Conservative-but-precise JSON-Schema lowering for one field.
 *
 * Precedence (most to least specific):
 *   1. an EXPLICIT, portable `field.jsonSchema` hint — works for ANY vendor (Valibot/ArkType/a
 *      hand-rolled Standard-Schema), so a non-Zod field is no longer flattened to `string`;
 *   2. a sniffed Zod boolean/number/integer/enum/literal/array/object, never asserting a constraint
 *      the validator does not enforce;
 *   3. `{ type: 'string' }` (the original conservative default).
 * The field `description` is attached when present (unchanged).
 */
function fieldToOpenApiSchema(field: FieldDef): Record<string, unknown> {
  const schema: Record<string, unknown> =
    field.jsonSchema !== undefined
      ? hintToJsonSchema(field.jsonSchema)
      : jsonSchemaTypeFor(unwrapZodDef(field));
  if (field.description !== undefined) schema["description"] = field.description;
  return schema;
}

/** The JSON-Schema validation keywords that apply to a `string`-typed field. */
const STRING_KEYWORDS = ["format", "minLength", "maxLength", "pattern"] as const;
/** The JSON-Schema validation keywords that apply to a `number`/`integer`-typed field. */
const NUMBER_KEYWORDS = [
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
] as const;
/** The JSON-Schema validation keywords that apply to an `array`-typed field. */
const ARRAY_KEYWORDS = ["minItems", "maxItems", "uniqueItems"] as const;
/** Annotation keywords valid for any type. */
const ANNOTATION_KEYWORDS = ["default", "example"] as const;

/**
 * Copy a whitelisted set of hint keywords onto the output schema, but ONLY when the resolved
 * `type` makes that keyword meaningful — so a `format` is never asserted on a `number`, and a
 * `multipleOf` never on a `string`. A keyword applies when the field's type matches, OR when the
 * type widened to `[type, "null"]` includes the matching base type. Unset keys add nothing.
 */
function applyKeywords(
  out: Record<string, unknown>,
  hint: JsonSchemaHint,
  keys: readonly (keyof JsonSchemaHint)[],
): void {
  for (const k of keys) {
    const v = hint[k];
    if (v !== undefined) out[k] = v;
  }
}

/** True when the resolved schema type (scalar or `[t, "null"]` tuple) includes `base`. */
function typeIncludes(out: Record<string, unknown>, base: JsonSchemaType): boolean {
  const t = out["type"];
  return t === base || (Array.isArray(t) && t.includes(base));
}

/**
 * Lower an explicit, portable {@link JsonSchemaHint} into a REAL JSON-Schema fragment — not just the
 * `type`, but the validation keywords the author declared (format, numeric/string/array bounds,
 * default/example, nullable). Only keys the author set are emitted, and each keyword is gated to the
 * type it constrains, so the hint declares exactly as much (or as little) as the validator enforces.
 * An empty hint still defaults to `{ type: 'string' }`.
 */
function hintToJsonSchema(hint: JsonSchemaHint): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // `const` is mutually exclusive with `type` in practice (a literal); honor it standalone first.
  if (hint.const !== undefined && hint.type === undefined && hint.enum === undefined) {
    return { const: hint.const };
  }
  if (hint.type !== undefined) out["type"] = hint.type;
  if (hint.enum !== undefined) {
    if (out["type"] === undefined) out["type"] = "string";
    out["enum"] = [...hint.enum];
  }
  if (hint.items !== undefined) {
    if (out["type"] === undefined) out["type"] = "array";
    out["items"] = hint.items;
  }
  if (hint.properties !== undefined) {
    if (out["type"] === undefined) out["type"] = "object";
    out["properties"] = hint.properties;
  }
  if (hint.const !== undefined) out["const"] = hint.const;

  // Widen `type` to `[type, "null"]` (OpenAPI 3.1 / JSON-Schema 2020-12), never the OAS 3.0 keyword.
  if (hint.nullable === true && out["type"] !== undefined && !Array.isArray(out["type"])) {
    out["type"] = [out["type"] as JsonSchemaType, "null"];
  }

  // Emit each family of validation keywords only when its base type is in play (never an
  // unenforceable constraint, e.g. `format` on a number) — this is what makes a typed non-Zod
  // field REAL JSON Schema instead of a bare permissive string.
  if (typeIncludes(out, "string")) applyKeywords(out, hint, STRING_KEYWORDS);
  if (typeIncludes(out, "number") || typeIncludes(out, "integer"))
    applyKeywords(out, hint, NUMBER_KEYWORDS);
  if (typeIncludes(out, "array")) applyKeywords(out, hint, ARRAY_KEYWORDS);
  applyKeywords(out, hint, ANNOTATION_KEYWORDS);

  return Object.keys(out).length > 0 ? out : { type: "string" };
}

/**
 * Extract the distinct allowed values of a Zod `ZodNativeEnum` member map.
 *
 * A TS string enum maps `{ Name: 'value' }` and `Object.values` is already correct. A NUMERIC TS
 * enum is reverse-mapped (`{ '0':'A', A:0 }`), so the raw values include both names and numbers; we
 * keep only the numeric members (the canonical enum values) and drop the reverse-mapping names.
 * Returns a de-duplicated array; an empty/absent map yields `[]` (caller falls back to plain string).
 */
function nativeEnumValues(values: ZodDefLike["values"]): unknown[] {
  if (values === undefined || Array.isArray(values)) return [];
  const all = Object.values(values);
  const numeric = all.filter((v) => typeof v === "number");
  // Numeric enum => the numbers ARE the values; otherwise (string enum) the strings are the values.
  const chosen = numeric.length > 0 ? numeric : all;
  return [...new Set(chosen)];
}

/** Read a Zod `ZodObject` shape (thunk or object) into a plain map of inner `_def`s. */
function zodObjectShape(def: ZodDefLike): Record<string, { _def?: ZodDefLike }> | undefined {
  const shape = def.shape;
  if (typeof shape === "function") return shape();
  if (shape !== undefined && typeof shape === "object") return shape;
  // A real `ZodObject._def.shape` is ALWAYS a thunk or object; this fallback is reached only by a
  // malformed/non-Zod `_def` (defense-in-depth, unreachable from a real field). The trailing `}` is
  // v8's closing-brace artifact for the unreachable tail, so the whole tail is ignored together.
  /* v8 ignore next 2 */
  return undefined;
}

/**
 * Map a Zod string check `kind` to the equivalent JSON-Schema `format`. Covers the formats Zod's
 * own `.email()`/`.url()`/`.uuid()`/`.datetime()`/... helpers set, so a Zod string with a format
 * lowers to REAL JSON Schema (`{type:'string', format:'email'}`) instead of a bare permissive string.
 * Returns `undefined` for a check that is a length/regex bound rather than a format.
 */
function zodStringFormat(kind: string | undefined): string | undefined {
  switch (kind) {
    case "email":
      return "email";
    case "url":
      return "uri";
    case "uuid":
      return "uuid";
    case "datetime":
      return "date-time";
    case "date":
      return "date";
    case "time":
      return "time";
    case "duration":
      return "duration";
    case "ip":
      return "ipv4";
    case "cidr":
      return "ipv4"; // both ip and cidr default to v4 in zod; precise enough for discovery.
    default:
      return undefined;
  }
}

/** Emit JSON-Schema string keywords (format/minLength/maxLength/pattern) from a Zod string's checks. */
function zodStringKeywords(checks: ReadonlyArray<ZodCheck> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of checks ?? []) {
    const fmt = zodStringFormat(c.kind);
    if (fmt !== undefined && out["format"] === undefined) out["format"] = fmt;
    else if (c.kind === "min" && typeof c.value === "number") out["minLength"] = c.value;
    else if (c.kind === "max" && typeof c.value === "number") out["maxLength"] = c.value;
    else if (c.kind === "length" && typeof c.value === "number") {
      out["minLength"] = c.value;
      out["maxLength"] = c.value;
    } else if (c.kind === "regex" && c.regex instanceof RegExp) {
      out["pattern"] = c.regex.source;
    }
  }
  return out;
}

/** Emit JSON-Schema numeric keywords (min/max/exclusive bounds/multipleOf) from a Zod number's checks. */
function zodNumberKeywords(checks: ReadonlyArray<ZodCheck> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of checks ?? []) {
    if (c.kind === "min" && typeof c.value === "number") {
      if (c.inclusive === false) out["exclusiveMinimum"] = c.value;
      else out["minimum"] = c.value;
    } else if (c.kind === "max" && typeof c.value === "number") {
      if (c.inclusive === false) out["exclusiveMaximum"] = c.value;
      else out["maximum"] = c.value;
    } else if (c.kind === "multipleOf" && typeof c.value === "number") {
      out["multipleOf"] = c.value;
    }
  }
  return out;
}

/** Map a sniffed Zod `_def` to a JSON-Schema fragment; default to `string` when unknown. */
function jsonSchemaTypeFor(def: ZodDefLike | undefined): Record<string, unknown> {
  switch (def?.typeName) {
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodNumber":
      // Carry the real numeric bounds the validator enforces (min/max/exclusive*/multipleOf).
      return {
        type: def.checks?.some((c) => c.kind === "int") ? "integer" : "number",
        ...zodNumberKeywords(def.checks),
      };
    case "ZodEnum":
      // A real `ZodEnum._def.values` is ALWAYS an array (the `enum:[...]` arm IS exercised); the
      // `: { type: "string" }` fallback is defense-in-depth for a malformed `_def`, unreachable.
      return Array.isArray(def.values)
        ? { type: "string", enum: [...def.values] }
        : /* v8 ignore next */ { type: "string" };
    case "ZodNativeEnum": {
      const members = nativeEnumValues(def.values);
      // A real `z.nativeEnum()` always yields >=1 member (the `enum:members` arm IS exercised); the
      // empty `: { type: "string" }` arm is defense-in-depth, unreachable from a real native enum.
      return members.length > 0
        ? { type: "string", enum: members }
        : /* v8 ignore next */ { type: "string" };
    }
    case "ZodLiteral":
      return def.value !== undefined ? { const: def.value } : { type: "string" };
    case "ZodArray": {
      // Recurse into the element type so `z.string()[]` becomes `array<string>` (FR-004),
      // and carry any declared length bounds (`.min()`/`.max()`).
      const items = jsonSchemaTypeFor(zodDefOf(def.type));
      const out: Record<string, unknown> = { type: "array", items };
      const min = def.exactLength ?? def.minLength;
      const max = def.exactLength ?? def.maxLength;
      if (min != null) out["minItems"] = min.value;
      if (max != null) out["maxItems"] = max.value;
      return out;
    }
    case "ZodObject": {
      const shape = zodObjectShape(def);
      if (shape === undefined) return { type: "object" };
      const properties: Record<string, unknown> = {};
      for (const [key, prop] of Object.entries(shape)) {
        properties[key] = jsonSchemaTypeFor(zodDefOf(prop));
      }
      return { type: "object", properties };
    }
    case "ZodString":
      // Carry the real string keywords the validator enforces (format/minLength/maxLength/pattern).
      return { type: "string", ...zodStringKeywords(def.checks) };
    default:
      return { type: "string" };
  }
}

/** Build the OpenAPI parameter list for a collection's list route from its filterable fields. */
function parametersForCollection(c: CollectionDef): unknown[] {
  return filterableFields(c).map((field) => ({
    name: field.name,
    in: "query",
    required: false,
    schema: fieldToOpenApiSchema(field),
    ...(field.description !== undefined ? { description: field.description } : {}),
  }));
}

/**
 * The component schema describing one record of a collection: every field lowered to REAL JSON
 * Schema (type/enum/format/bounds via {@link fieldToOpenApiSchema}) plus the JSON-Schema `required`
 * array listing the non-omittable fields (FR-004). `required` is emitted ONLY when non-empty, so a
 * collection of all-optional fields keeps the historical `{type, properties}` shape exactly.
 */
function componentSchemaForCollection(c: CollectionDef): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const field of c.fields) {
    properties[field.name] = fieldToOpenApiSchema(field);
  }
  const required = requiredFieldNames(c);
  return required.length > 0
    ? { type: "object", properties, required }
    : { type: "object", properties };
}

/**
 * Emit the OpenAPI document from the one data definition (FR-004).
 *
 * It describes exactly the generated GET routes (`/api/<collection>`) and a component schema per
 * collection, and MUST regenerate when the definition changes (FR-015) — no hand-edit.
 */
export function openApiFromSchema(
  dataSchema: DataDefinition,
  opts: OpenApiOptions = {},
): OpenApiDocument {
  const paths: Record<string, unknown> = {};
  const schemas: Record<string, unknown> = {};
  const operationId = opts.operationId ?? ((name: string) => `list_${name}`);

  for (const c of dataSchema.collections) {
    const componentName = c.name;
    schemas[componentName] = componentSchemaForCollection(c);

    paths[`${API_PREFIX}/${c.name}`] = {
      get: {
        operationId: operationId(c.name),
        summary: `List ${c.name}`,
        ...(c.guidance !== undefined ? { description: c.guidance } : {}),
        parameters: parametersForCollection(c),
        responses: {
          "200": {
            description: `A list of ${c.name}, projected from the data definition.`,
            content: {
              "application/json": {
                schema: {
                  type: "array",
                  items: { $ref: `#/components/schemas/${componentName}` },
                },
              },
            },
          },
          "400": {
            description: "The request failed inbound validation (FR-013).",
          },
        },
      },
    };
  }

  const info: OpenApiDocument["info"] =
    opts.description !== undefined
      ? {
          title: opts.title ?? "Ever Zero REST API",
          version: opts.version ?? "0.0.0",
          description: opts.description,
        }
      : { title: opts.title ?? "Ever Zero REST API", version: opts.version ?? "0.0.0" };

  const doc: OpenApiDocument = {
    openapi: "3.1.0",
    info,
    paths,
    components: { schemas },
  };

  return opts.servers !== undefined && opts.servers.length > 0
    ? { ...doc, servers: opts.servers.map((s) => ({ ...s })) }
    : doc;
}
