/**
 * @ever-zero/proto-graphql — lower the one data definition to a Pothos code-first schema (FR-007).
 *
 * The §74.1 worked example, made real:
 *
 *     for (const t of dataSchema.types) builder.objectType(t.name, mapFields(t));
 *     createYoga({ schema: builder.toSchema() });
 *
 * Every GraphQL type + resolver is GENERATED from `dataSchema.types`; no resolver is hand-written
 * (FR-007, design doc §74.1, impl ref 15 = Pothos). Changing a `FieldDef` reflows to the GraphQL
 * type on regeneration with no per-protocol artifact hand-edited (FR-002, FR-015).
 *
 * Pothos is a STATIC code-first builder: object-type names must be literal keys of its type map for
 * full inference. This schema is built from RUNTIME data (collection names known only at build
 * time), so the dynamic-construction boundary is intentionally untyped behind a small, audited
 * `PothosBuilderFacade`. The data-definition reading, scalar mapping, arg derivation, and the
 * grounding seam stay fully typed — only the builder's per-call generic inference is relaxed, which
 * is the standard pattern for data-driven Pothos schemas.
 *
 * Scope note: GraphQL ships LATER (post-MVP, §36 Table 18 "later"); the package is scaffolded now so
 * coexistence with REST/MCP/llms.txt is provable (plan "GraphQL deferral discipline"; FR-007, FR-009).
 */

import SchemaBuilder from "@pothos/core";
import type { GraphQLSchema } from "graphql";

import type { CollectionDef, DataDefinition, FieldDef } from "./data-definition.js";

/** The GraphQL scalar a Standard-Schema field maps onto (coarse, deterministic). */
export type GraphQLScalarName = "String" | "Boolean" | "Int" | "Float";

/**
 * The Pothos type system surface for THIS schema. Object types are added dynamically from the data
 * definition; the scalars are the fixed coarse set fields map onto (see `scalarForField`).
 */
export interface ProtoGraphQLTypes {
  Scalars: {
    String: { Input: string; Output: string };
    Boolean: { Input: boolean; Output: boolean };
    Int: { Input: number; Output: number };
    Float: { Input: number; Output: number };
  };
}

/**
 * The seam the resolver reads through to obtain GROUNDED rows for a collection. The runtime owns
 * resolution/grounding/cache (§42 p. 106); the GraphQL surface only normalizes the request to the
 * shared intent shape and lowers the resulting rows — it never invents facts (FR-014, §5).
 *
 * TODO(M5): replace this minimal reader with `proto-shared`'s projection adapter over
 * `RenderEngine.project(plan, 'agent-json')` once the runtime mounts protocol handlers, so the
 * GraphQL result is the SAME plan a human GET resolves, projected to JSON (FR-010, FR-011).
 */
export interface CollectionReader {
  /** Return grounded rows for `collection`, optionally narrowed by an equality `filter`. */
  read(
    collection: string,
    filter?: Record<string, unknown>,
  ): ReadonlyArray<Record<string, unknown>> | Promise<ReadonlyArray<Record<string, unknown>>>;
}

/** Zod's private definition shape — sniffed structurally; zod is NOT imported (CON-001, §74.1). */
interface ZodDefLike {
  typeName?: string;
  /** `ZodOptional`/`ZodDefault`/`ZodNullable` wrap an inner schema we unwrap to the real kind. */
  innerType?: { _def?: ZodDefLike };
  /**
   * `ZodNumber` carries refinement checks; `kind === 'int'` marks an integer-constrained number.
   * A number WITHOUT an `int` check is a real (fractional) number and maps to `Float`, not `Int`.
   */
  checks?: ReadonlyArray<{ kind?: string }>;
}

/** Unwrap a bounded chain of optional/default/nullable wrappers to the inner Zod `_def`. */
function unwrapZodDef(schema: FieldDef["schema"]): ZodDefLike | undefined {
  let def = (schema as { _def?: ZodDefLike })._def;
  for (let i = 0; def !== undefined && i < 8; i++) {
    const tn = def.typeName;
    if (
      (tn === "ZodOptional" || tn === "ZodDefault" || tn === "ZodNullable") &&
      def.innerType?._def !== undefined
    ) {
      def = def.innerType._def;
      continue;
    }
    break;
  }
  return def;
}

/**
 * Map a Standard-Schema field to a coarse GraphQL scalar.
 *
 * Resolution order (most to least specific):
 *   1. an EXPLICIT `field.scalarHint` always wins (the portable, vendor-agnostic override);
 *   2. otherwise sniff Zod's private `_def.typeName` WITHOUT importing zod — boolean -> Boolean;
 *      an INTEGER-constrained number (`.int()`) -> Int and a fractional number -> Float (read from
 *      the schema's own `checks`, no longer hard-coded to Int); enum/literal/native-enum -> String;
 *   3. otherwise default to `String` (the safe, lossless-as-text default).
 *
 * Step 1 makes the lowering work for Valibot/ArkType (which carry no Zod `_def`) and lets an author
 * promote/override any field. Step 2 now maps `z.number()` to `Float` and `z.number().int()` to
 * `Int` from the schema itself — the same Int/Float distinction the OpenAPI surface draws — so a
 * decimal field is no longer silently truncated to `Int` (FR-007, FR-015).
 */
export function scalarForField(field: FieldDef): GraphQLScalarName {
  if (field.scalarHint !== undefined) return field.scalarHint;
  // `StandardSchemaV1` only guarantees `~standard`. A Zod schema additionally carries a private
  // `_def.typeName` we can sniff WITHOUT importing zod; absence => default to String.
  const def = unwrapZodDef(field.schema);
  switch (def?.typeName) {
    case "ZodBoolean":
      return "Boolean";
    case "ZodNumber":
      // A number is `Int` only when the schema itself constrains it to an integer (`.int()`);
      // an unconstrained number is fractional and maps to `Float` (matches the OpenAPI lowering).
      return def.checks?.some((c) => c.kind === "int") ? "Int" : "Float";
    // enum/literal are string-valued in the coarse mapping; keep them expressible as String.
    case "ZodEnum":
    case "ZodNativeEnum":
    case "ZodLiteral":
    case "ZodString":
      return "String";
    default:
      return "String";
  }
}

/** Title-case a collection name into a GraphQL type name, e.g. `jobs` -> `Jobs`. */
export function typeNameFor(collection: CollectionDef): string {
  const n = collection.name;
  return n.length === 0 ? n : n.charAt(0).toUpperCase() + n.slice(1);
}

/** The query field name listing a collection, e.g. `jobs` (matches REST `/api/jobs`). */
export function queryFieldFor(collection: CollectionDef): string {
  return collection.name;
}

/* ------------------------------------------------------------------ Pothos builder facade */

/**
 * The minimal slice of the Pothos builder this lowering drives. Pothos's real per-call generics are
 * keyed on literal type names, which a data-driven schema cannot supply; this facade pins exactly
 * the methods used so the dynamic construction typechecks without depending on Pothos's internal
 * generic arity (which `skipLibCheck` does not validate for our call sites). It is the ONE audited
 * untyped boundary — every other unit in this file is fully typed.
 */
interface ObjectFieldBuilderFacade {
  exposeString(name: string, opts?: { description?: string; nullable?: boolean }): unknown;
  exposeBoolean(name: string, opts?: { description?: string; nullable?: boolean }): unknown;
  exposeInt(name: string, opts?: { description?: string; nullable?: boolean }): unknown;
  exposeFloat(name: string, opts?: { description?: string; nullable?: boolean }): unknown;
}

interface RootFieldBuilderFacade {
  arg: {
    string(opts?: { required?: boolean }): unknown;
    boolean(opts?: { required?: boolean }): unknown;
    int(opts?: { required?: boolean }): unknown;
    float(opts?: { required?: boolean }): unknown;
  };
  field(config: {
    type: [string];
    description?: string;
    args?: Record<string, unknown>;
    resolve: (
      root: unknown,
      args: Record<string, unknown>,
    ) => unknown | Promise<unknown>;
  }): unknown;
}

interface PothosBuilderFacade {
  objectType(
    name: string,
    config: {
      description?: string;
      fields: (t: ObjectFieldBuilderFacade) => Record<string, unknown>;
    },
  ): void;
  /**
   * Declare the root `Query` object type. Pothos requires the `Query` type to be IMPLEMENTED
   * before any `queryField` reference can be resolved; without it `toSchema()` throws
   * `Missing implementations for some references (ObjectRef<Query>)`. The per-collection list
   * fields are attached separately via `queryField` below.
   */
  queryType(config: Record<string, unknown>): void;
  queryField(name: string, fn: (t: RootFieldBuilderFacade) => unknown): void;
  toSchema(): GraphQLSchema;
}

/* ------------------------------------------------------------------ field/arg helpers */

function fieldFor(t: ObjectFieldBuilderFacade, field: FieldDef): unknown {
  // Default nullable:true (historical behavior — a grounded reader may omit a value); an explicit
  // `field.nullable:false` opts a field into non-null. Additive: unset reproduces prior output.
  const opts = { description: field.description, nullable: field.nullable ?? true };
  switch (scalarForField(field)) {
    case "Boolean":
      return t.exposeBoolean(field.name, opts);
    case "Int":
      return t.exposeInt(field.name, opts);
    case "Float":
      return t.exposeFloat(field.name, opts);
    default:
      return t.exposeString(field.name, opts);
  }
}

function argsFor(t: RootFieldBuilderFacade, filterable: FieldDef[]): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const field of filterable) {
    switch (scalarForField(field)) {
      case "Boolean":
        args[field.name] = t.arg.boolean({ required: false });
        break;
      case "Int":
        args[field.name] = t.arg.int({ required: false });
        break;
      case "Float":
        args[field.name] = t.arg.float({ required: false });
        break;
      default:
        args[field.name] = t.arg.string({ required: false });
    }
  }
  return args;
}

/** Build the equality filter from supplied args, dropping unset (null/undefined) entries. */
function pickFilter(
  args: Record<string, unknown>,
  filterable: FieldDef[],
): Record<string, unknown> | undefined {
  const filter: Record<string, unknown> = {};
  for (const field of filterable) {
    const value = args[field.name];
    if (value !== undefined && value !== null) {
      filter[field.name] = value;
    }
  }
  return Object.keys(filter).length > 0 ? filter : undefined;
}

/* ------------------------------------------------------------------ the lowering */

/**
 * Build the Pothos code-first GraphQL schema from the one data definition (FR-007, §74.1).
 *
 * For each `t` of `dataSchema.types`:
 *   - register an object type `typeNameFor(t)` whose fields mirror `t.fields` (scalar-mapped),
 *   - register a root query field `queryFieldFor(t)` that returns `[T]`, resolving GROUNDED rows
 *     through the injected `CollectionReader` (no hand-written, ungrounded resolver — FR-007/FR-014).
 *
 * `filterable` fields become equality arguments on the list query (mirroring REST `?team=` and the
 * MCP `list_<collection>{team}` tool — the same shared intent, FR-010).
 */
export function schemaToPothos(
  dataSchema: DataDefinition,
  reader: CollectionReader,
): GraphQLSchema {
  // The constructed builder is typed via `ProtoGraphQLTypes`; we drive it through the audited
  // facade so the data-driven `objectType`/`queryField` calls (dynamic names) typecheck.
  const builder = new SchemaBuilder<ProtoGraphQLTypes>({}) as unknown as PothosBuilderFacade;

  // Declare the root `Query` type FIRST. Pothos resolves `queryField(...)` references against an
  // implemented `Query` object; without this declaration `toSchema()` fails with
  // "Missing implementations for some references (ObjectRef<Query>)". The list fields themselves
  // are contributed per-collection by `queryField` below (the §74.1 worked example).
  builder.queryType({});

  // §74.1: `for (const t of dataSchema.types) builder.objectType(t.name, mapFields(t))`.
  for (const collection of dataSchema.types) {
    builder.objectType(typeNameFor(collection), {
      description: collection.guidance,
      fields: (t) => {
        const fieldMap: Record<string, unknown> = {};
        for (const field of collection.fields) {
          fieldMap[field.name] = fieldFor(t, field);
        }
        return fieldMap;
      },
    });
  }

  // One root query field per collection: `collection(<filterableArgs>): [Type]`.
  for (const collection of dataSchema.types) {
    const typeName = typeNameFor(collection);
    const queryField = queryFieldFor(collection);
    const filterable = collection.fields.filter((f) => f.filterable);

    builder.queryField(queryField, (t) =>
      t.field({
        type: [typeName],
        description:
          `List ${collection.name}` + (collection.guidance ? ` — ${collection.guidance}` : ""),
        args: argsFor(t, filterable),
        resolve: async (_root, args) => {
          const filter = pickFilter(args, filterable);
          // The resolver returns GROUNDED rows only — it never synthesizes facts (FR-014, §5).
          return reader.read(collection.name, filter);
        },
      }),
    );
  }

  return builder.toSchema();
}
