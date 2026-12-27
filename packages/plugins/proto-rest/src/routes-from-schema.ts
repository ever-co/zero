/**
 * @ever-zero/proto-rest — Standard-Schema data definition -> addressable REST routes (FR-002, FR-004).
 *
 * For each collection the surface exposes a stable, crawlable read route (NFR-006):
 *   GET /api/<collection>            — list, filterable by the collection's filterable fields.
 * The route carries a `query` Standard-Schema (built from the filterable FieldDefs) used to
 * validate inbound args (FR-013, see ./validate). Write methods are gated on the auth decision
 * (D11) and are NOT generated for the day-0 read MVP.
 *
 * Nothing here is hand-written per collection — the route set is GENERATED from the definition,
 * so a schema change flows to every route on regeneration (FR-015).
 */

import {
  isSchemaSuccess,
  type StandardSchemaIssue,
  type StandardSchemaResult,
  type StandardSchemaV1,
} from "@ever-zero/core";
import type { CollectionDef, DataDefinition } from "./data-definition.js";
import { filterableFieldMap, unknownParamMessage } from "./validate.js";

/** The mount prefix for the whole REST surface (the ProtocolContribution.path). */
export const API_PREFIX = "/api";

/** The path the OpenAPI 3.1 document is served at (quickstart §2). */
export const OPENAPI_PATH = `${API_PREFIX}/openapi.json`;

/** The Standard-Schema vendor tag the generated query validators carry (for diagnostics/cache keys). */
export const QUERY_SCHEMA_VENDOR = "ever-proto-rest";

/** One generated, addressable read route. */
export interface RestRoute {
  /** MVP is a read surface; write methods are gated on the auth decision (D11). */
  readonly method: "GET";
  /** Stable, crawlable (NFR-006), e.g. '/api/jobs'. */
  readonly path: string;
  /** The collection this route lists. */
  readonly collection: CollectionDef;
  /** Query schema derived from the collection's filterable fields — validates inbound (FR-013). */
  readonly query: StandardSchemaV1<Record<string, unknown>, Record<string, unknown>>;
}

/** Carry a Standard-Schema issue path through unchanged (it is already in the spec's shape). */
function withPath(
  message: string,
  path: StandardSchemaIssue["path"],
): StandardSchemaIssue {
  // `withPath` is only ever called with `[key, ...inner]` (a non-empty array), so the
  // `path === undefined` arm is defense-in-depth and unreachable from any real call site.
  /* v8 ignore next */
  return path === undefined ? { message } : { message, path };
}

/**
 * Build a Standard-Schema for a collection's query object from its filterable fields.
 *
 * We compose the field schemas into one object validator WITHOUT importing a validator vendor:
 * the returned schema's `~standard.validate` runs each field's own `~standard.validate`, so Zod
 * (or any conforming lib) does the real work. Unknown keys are surfaced as issues (FR-013), and a
 * field's own issue paths are PRESERVED (prefixed with the field key) for precise diagnostics.
 *
 * The shared {@link filterableFieldMap} guarantees the accepted-param set is identical to the one
 * {@link validateQuery} enforces at request time — one definition, no drift (FR-015, DRY).
 */
export function querySchemaForCollection(
  c: CollectionDef,
): StandardSchemaV1<Record<string, unknown>, Record<string, unknown>> {
  const byName = filterableFieldMap(c);

  const validateObject = async (
    input: unknown,
  ): Promise<StandardSchemaResult<Record<string, unknown>>> => {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return {
        issues: [{ message: `Query for '${c.name}' must be an object of filterable params.` }],
      };
    }
    const out: Record<string, unknown> = {};
    const issues: StandardSchemaIssue[] = [];
    for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
      const field = byName.get(key);
      if (field === undefined) {
        issues.push({ message: unknownParamMessage(key, c.name), path: [key] });
        continue;
      }
      const result = await field.schema["~standard"].validate(raw);
      if (isSchemaSuccess(result)) {
        out[key] = result.value;
      } else {
        for (const issue of result.issues) {
          const inner = issue.path ?? [];
          issues.push(withPath(issue.message, [key, ...inner]));
        }
      }
    }
    if (issues.length > 0) return { issues };
    return { value: out };
  };

  return {
    "~standard": {
      version: 1,
      vendor: QUERY_SCHEMA_VENDOR,
      validate: validateObject,
    },
  };
}

/** Derive the addressable read routes for one collection (FR-002, FR-004). */
export function routesFromCollection(c: CollectionDef): RestRoute[] {
  return [
    {
      method: "GET",
      path: `${API_PREFIX}/${c.name}`,
      collection: c,
      query: querySchemaForCollection(c),
    },
  ];
}

/** Derive the addressable read routes for the whole data definition (FR-002, FR-004). */
export function routesFromSchema(dataSchema: DataDefinition): RestRoute[] {
  return dataSchema.collections.flatMap(routesFromCollection);
}
