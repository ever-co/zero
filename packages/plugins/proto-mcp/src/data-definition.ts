/**
 * @ever-zero/proto-mcp — the typed VIEW of the single Standard-Schema data definition the MCP surface
 * projects from. The linchpin of §36: "the same field definitions feed REST, MCP, and (later)
 * GraphQL." This plugin READS this shape; it never owns or mutates it (the schema-authoring
 * feature owns authoring).
 *
 * Mirrors docs/specs/009-interface-protocols/contracts/data-definition.schema.ts exactly. We re-declare
 * the shape locally (structurally identical) so the plugin compiles standalone against the foundation
 * packages without depending on the contracts/ folder (which is a spec artifact, not a published
 * package). `@ever-zero/core`'s `StandardSchemaV1` and `@standard-schema/spec`'s `StandardSchemaV1` are
 * structurally compatible, so a Zod-via-Standard-Schema field satisfies either.
 *
 * Traceability: §36 ("linchpin is Standard Schema"), §74.1 (`dataSchema.types`), Appendix L.3.
 * Spec: FR-001, FR-002, FR-015.
 */

import type { StandardSchemaV1 } from "@ever-zero/core";

/** One field of a collection — its Standard-Schema is the ONE validator reused by every surface. */
export interface FieldDef {
  readonly name: string;
  /** Zod-via-Standard-Schema by default; swappable to Valibot/ArkType (Appendix L.3). */
  readonly schema: StandardSchemaV1;
  /** Eligible as a REST query param / MCP tool arg / GraphQL filter arg. */
  readonly filterable?: boolean;
  /** Flows into OpenAPI descriptions and MCP tool descriptions. */
  readonly description?: string;
}

/** A collection of facts, e.g. `jobs`. */
export interface CollectionDef {
  readonly name: string;
  readonly fields: readonly FieldDef[];
  /** Declared content guidance -> MCP prompts (§72.5). */
  readonly guidance?: string;
}

/**
 * The whole site's data shape, declared ONCE (FR-001). Surfaces read this; none owns it.
 * `types` is an alias of `collections` matching the §74.1 GraphQL listing's `dataSchema.types`.
 */
export interface DataDefinition {
  readonly collections: readonly CollectionDef[];
  readonly types: readonly CollectionDef[];
}

/** Capability a contribution/tool declares; 'read' by default, 'act' opt-in (D5/D11). */
export type Capability = "read" | "act";

/** The canonical, ordered set of capabilities. Exported so callers can iterate/validate against it. */
export const CAPABILITIES: readonly Capability[] = ["read", "act"];

/** True iff `value` is a recognised {@link Capability}. A typed runtime guard (no cast at call sites). */
export function isCapability(value: unknown): value is Capability {
  return value === "read" || value === "act";
}

/** Find a collection by name in the data definition, or `undefined` (used by intent mapping). */
export function findCollection(
  dataSchema: DataDefinition,
  name: string,
): CollectionDef | undefined {
  return dataSchema.collections.find((c) => c.name === name);
}

/**
 * Find a field by name within a collection, or `undefined`. The per-field counterpart of
 * {@link findCollection} — used when resolving a single filter/arg back to its authoritative
 * Standard-Schema (e.g. for diagnostics or selective validation).
 */
export function findField(
  collection: CollectionDef,
  name: string,
): FieldDef | undefined {
  return collection.fields.find((f) => f.name === name);
}

/** The filterable fields of a collection — these power MCP tool args / REST query params (FR-013). */
export function filterableFields(collection: CollectionDef): readonly FieldDef[] {
  return collection.fields.filter((f) => f.filterable === true);
}

/**
 * Raised when a {@link DataDefinition} is structurally invalid (duplicate collection/field names,
 * empty names, missing field schema). Surfacing this at the registration boundary turns a silent
 * mis-generation (two `list_jobs` tools, an arg that can never validate) into a clear, early error.
 */
export class InvalidDataDefinitionError extends Error {
  constructor(
    message: string,
    /** The offending collection name, when the fault is scoped to one collection. */
    readonly collection?: string,
  ) {
    super(message);
    this.name = "InvalidDataDefinitionError";
  }
}

/**
 * Validate the structural invariants the MCP projection relies on, throwing
 * {@link InvalidDataDefinitionError} on the first violation:
 *
 *   - every collection has a non-empty `name`, unique across the definition (else two collections
 *     would generate colliding `list_`/`get_` tool names and resource URIs — NFR-006/FR-002);
 *   - within each collection, field names are non-empty and unique (else a filter arg would be
 *     ambiguous — FR-013);
 *   - every field carries a Standard-Schema validator (the ONE validator each surface reuses, §36).
 *
 * Opt-in and additive: the generation functions do NOT call this implicitly (current behavior is
 * unchanged), but callers building a surface from untrusted/authored input SHOULD call it first.
 */
export function assertValidDataDefinition(dataSchema: DataDefinition): void {
  const seenCollections = new Set<string>();
  for (const collection of dataSchema.collections) {
    if (typeof collection.name !== "string" || collection.name.length === 0) {
      throw new InvalidDataDefinitionError("collection name must be a non-empty string");
    }
    if (seenCollections.has(collection.name)) {
      throw new InvalidDataDefinitionError(
        `duplicate collection name '${collection.name}' — names must be unique so generated MCP ` +
          `tools/resources do not collide (FR-002, NFR-006)`,
        collection.name,
      );
    }
    seenCollections.add(collection.name);

    const seenFields = new Set<string>();
    for (const field of collection.fields) {
      if (typeof field.name !== "string" || field.name.length === 0) {
        throw new InvalidDataDefinitionError(
          `field name must be a non-empty string in collection '${collection.name}'`,
          collection.name,
        );
      }
      if (seenFields.has(field.name)) {
        throw new InvalidDataDefinitionError(
          `duplicate field name '${field.name}' in collection '${collection.name}' — filter args ` +
            `must be unambiguous (FR-013)`,
          collection.name,
        );
      }
      seenFields.add(field.name);

      // A field without its Standard-Schema cannot validate inbound args (FR-013).
      const std = (field.schema as { "~standard"?: unknown } | undefined)?.["~standard"];
      if (typeof std !== "object" || std === null) {
        throw new InvalidDataDefinitionError(
          `field '${field.name}' in collection '${collection.name}' is missing its Standard-Schema ` +
            `validator (the one validator each surface reuses, §36)`,
          collection.name,
        );
      }
    }
  }
}
