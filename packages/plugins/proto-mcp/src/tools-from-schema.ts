/**
 * @ever-zero/proto-mcp — schema -> MCP tools. GENERATES tools from the one data definition; nothing is
 * hand-written (FR-002). The §42 worked example `list_jobs{team}` is the canonical case.
 *
 * `[NEEDS CLARIFICATION]` (research D5): the doc illustrates the mapping by example but states no
 * general rule. We apply a CONSERVATIVE, read-first default and route act-tools to Governance:
 *   - `list_<collection>(filterableArgs)`  [read]  — filter by the collection's filterable fields
 *   - `get_<collection>({ id })`           [read]  — fetch one record by id
 * Act-tools (create/update/delete) are NOT emitted until D11 (auth) + D5 are ratified.
 *
 * Spec: FR-002, FR-005, FR-013.
 */

import type { StandardSchemaV1 } from "@ever-zero/core";
import {
  type CollectionDef,
  type DataDefinition,
  type FieldDef,
  filterableFields,
} from "./data-definition.js";
import type { McpTool } from "./types.js";

/**
 * The Standard-Schema `vendor` this package stamps on the object validators it composes. A single
 * constant so the vendor is consistent across the list/get validators and discoverable by tools that
 * introspect a schema's origin (e.g. `getSchemaVendor` from `@ever-zero/core`).
 */
export const MCP_SCHEMA_VENDOR = "ever-proto-mcp" as const;

/** One Standard-Schema validation issue, in the shape `@ever-zero/core`'s `validate` consumes. */
type SchemaIssue = { readonly message: string; readonly path?: readonly [string] };

/**
 * Narrow an unknown value to a plain (non-array, non-null) object, or return the issue describing
 * why it is not. Shared by the list/get validators so the "args must be an object" gate is defined
 * ONCE (DRY) and both tools reject the same non-object shapes identically (FR-013).
 */
function asArgsObject(
  value: unknown,
  label: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; issue: SchemaIssue } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, issue: { message: `${label} args must be an object` } };
  }
  return { ok: true, value: value as Record<string, unknown> };
}

/** The arg-validation schema for a `list_<collection>` tool: an object over filterable fields. */
function listInputSchema(collection: CollectionDef): StandardSchemaV1 {
  const fields: readonly FieldDef[] = filterableFields(collection);
  // Pre-compute the allowed-name set and field lookup ONCE per tool (not once per call) — the
  // returned validator closes over them, so each `tools/call` skips rebuilding them (hot path).
  const allowed = new Set(fields.map((f) => f.name));
  // We compose a Standard-Schema object validator from the per-field Standard-Schemas. Each field
  // is OPTIONAL on a list call (every filter is optional), so validation accepts a subset and
  // rejects unknown/ill-typed keys (FR-013). We hand-roll the `~standard` props so this package
  // carries no validator vendor of its own — the per-field schemas already do (Appendix L.3, §36).
  return {
    "~standard": {
      version: 1,
      vendor: MCP_SCHEMA_VENDOR,
      validate: async (value: unknown) => {
        const parsed = asArgsObject(value, `list_${collection.name}`);
        if (!parsed.ok) return { issues: [parsed.issue] };
        const input = parsed.value;
        const out: Record<string, unknown> = {};
        const issues: SchemaIssue[] = [];

        for (const key of Object.keys(input)) {
          if (!allowed.has(key)) {
            issues.push({ message: `unknown filter field '${key}'`, path: [key] });
          }
        }
        for (const field of fields) {
          if (!(field.name in input)) continue; // optional — absent filters are fine
          const result = await field.schema["~standard"].validate(input[field.name]);
          if (result.issues) {
            for (const issue of result.issues) {
              issues.push({ message: issue.message, path: [field.name] });
            }
          } else {
            out[field.name] = result.value;
          }
        }
        return issues.length > 0 ? { issues } : { value: out };
      },
    },
  };
}

/** The arg-validation schema for a `get_<collection>` tool: a required string `id`. */
function getInputSchema(collection: CollectionDef): StandardSchemaV1 {
  return {
    "~standard": {
      version: 1,
      vendor: MCP_SCHEMA_VENDOR,
      validate: (value: unknown) => {
        const parsed = asArgsObject(value, `get_${collection.name}`);
        if (!parsed.ok) return { issues: [parsed.issue] };
        const id = parsed.value.id;
        if (typeof id !== "string" || id.length === 0) {
          return { issues: [{ message: "id must be a non-empty string", path: ["id"] }] };
        }
        return { value: { id } };
      },
    },
  };
}

/** Generate the (read-first) MCP tools for ONE collection (D5 default mapping). */
export function mcpToolsFromCollection(collection: CollectionDef): McpTool[] {
  const filterable = filterableFields(collection);
  const filterHint =
    filterable.length > 0
      ? ` Filter by: ${filterable.map((f) => f.name).join(", ")}.`
      : "";
  return [
    {
      name: `list_${collection.name}`,
      input: listInputSchema(collection),
      capability: "read",
      collection: collection.name,
      kind: "list",
      description: `List ${collection.name} records.${filterHint}`,
    },
    {
      name: `get_${collection.name}`,
      input: getInputSchema(collection),
      capability: "read",
      collection: collection.name,
      kind: "get",
      description: `Get one ${collection.name} record by id.`,
    },
  ];
}

/** Generate every read-first MCP tool for the whole data definition (FR-002). */
export function mcpToolsFromSchema(dataSchema: DataDefinition): McpTool[] {
  return dataSchema.collections.flatMap(mcpToolsFromCollection);
}
