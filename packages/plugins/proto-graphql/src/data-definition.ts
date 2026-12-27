/**
 * @ever-zero/proto-graphql — the typed, read-only VIEW of the one Standard-Schema data definition
 * this plugin projects from (the linchpin of design doc §36; FR-001).
 *
 * Authoring of the data definition itself (how a site declares its `jobs` collection in the data
 * repo) is owned by the schema-authoring feature; here we pin only the read-shape the GraphQL
 * lowering depends on. This mirrors
 * `docs/specs/009-interface-protocols/contracts/data-definition.schema.ts` exactly — it is a typed
 * view, never a copy or a mutation of the source (data-model.md §1).
 *
 * No protocol vendor (`@pothos/core` / `graphql-yoga`) is imported here — this is pure shape.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";

/**
 * One field of a collection. Its Standard-Schema is the ONE validator reused by every surface;
 * for GraphQL it drives the field's type and (when `filterable`) its filter argument.
 */
export interface FieldDef {
  name: string;
  /** Zod-via-Standard-Schema by default; swappable to Valibot/ArkType (Appendix L.3). */
  schema: StandardSchemaV1;
  /** Eligible as a REST query param / MCP tool arg / GraphQL filter arg. */
  filterable?: boolean;
  /** Flows into OpenAPI descriptions, MCP tool descriptions, and GraphQL field descriptions. */
  description?: string;
  /**
   * Optional EXPLICIT GraphQL scalar override for this field, used when the validator vendor
   * carries no portable kind hint Pothos can sniff (e.g. Valibot/ArkType, or a Zod number that
   * should surface as `Float`). When set it wins over the coarse auto-detection; when unset the
   * lowering falls back to the historical sniff-then-`String` default (FR-015). Purely additive.
   */
  scalarHint?: "String" | "Boolean" | "Int" | "Float";
  /**
   * Optional explicit nullability for this field's GraphQL type. Defaults to `true` (the
   * historical behavior — every generated field is nullable so a grounded reader that omits a
   * value is never a hard error). Additive: unset reproduces the prior output exactly.
   */
  nullable?: boolean;
}

/** A collection of facts, e.g. `jobs`. */
export interface CollectionDef {
  name: string;
  fields: FieldDef[];
  /** Declared content guidance -> MCP prompts / GraphQL type description (§72.5). */
  guidance?: string;
}

/**
 * The whole site's data shape, declared ONCE (FR-001). Surfaces read this; none owns it.
 * `types` is an alias of `collections` matching the §74.1 GraphQL listing's `dataSchema.types` —
 * the Pothos lowering iterates `dataSchema.types`.
 */
export interface DataDefinition {
  readonly collections: CollectionDef[];
  readonly types: CollectionDef[];
}

/**
 * Normalize a possibly-partial data-definition view into one that exposes both `collections`
 * and the `types` alias the §74.1 listing iterates. Pure; never mutates the input.
 *
 * A real definition always carries both, but a hand-constructed test fixture may set only
 * `collections`; this keeps the §74.1 `dataSchema.types` iteration total.
 */
export function withTypesAlias(
  def: { collections: CollectionDef[]; types?: CollectionDef[] },
): DataDefinition {
  return {
    collections: def.collections,
    types: def.types ?? def.collections,
  };
}
