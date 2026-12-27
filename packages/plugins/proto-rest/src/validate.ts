/**
 * @ever-zero/proto-rest — inbound argument validation (FR-013).
 *
 * Every REST request's query args are validated against the route's filterable-field
 * Standard-Schemas BEFORE anything is served. A non-conforming request is REJECTED, never
 * answered with unvalidated output (§spec Edge Case; Constitution Principle 3).
 *
 * The validator is the schema's own `~standard.validate` — we import NO validator vendor here;
 * Zod (or any Standard-Schema lib) supplies the actual checking via the field's `schema`.
 */

import {
  isSchemaSuccess,
  validate as runStandard,
  type StandardSchemaIssue,
  type StandardSchemaResult,
} from "@ever-zero/core";
import type { CollectionDef, FieldDef } from "./data-definition.js";

/**
 * A single rejected field: which arg failed and why (deterministic, human-readable).
 *
 * `path` and `code` are ADDITIVE, optional diagnostics: `path` carries the schema's own issue path
 * (e.g. a nested key) so callers can pinpoint the offending node; `code` classifies the failure
 * (`"unknown_param"` for an unknown/non-filterable key, `"invalid_value"` for a schema rejection).
 * Existing consumers that read only `field`/`message` are unaffected.
 */
export interface ValidationIssue {
  readonly field: string;
  readonly message: string;
  /** The Standard-Schema issue path (dotted/array segments), when the validator supplied one. */
  readonly path?: ReadonlyArray<PropertyKey>;
  /** Coarse machine-readable classification of the failure (additive diagnostic). */
  readonly code?: "unknown_param" | "invalid_value";
}

/** The result of validating a request's query args against a collection. */
export type ValidationResult =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** The filterable fields of a collection — the only ones accepted as query params (FR-004). */
export function filterableFields(c: CollectionDef): readonly FieldDef[] {
  return c.fields.filter((f) => f.filterable === true);
}

/**
 * Build the `[key, FieldDef]` lookup of the collection's filterable fields. Extracted so the route
 * builder (./routes-from-schema) and {@link validateQuery} share ONE definition of "which params
 * are accepted" — a schema change flows to both without drift (FR-015, DRY).
 */
export function filterableFieldMap(c: CollectionDef): Map<string, FieldDef> {
  return new Map(filterableFields(c).map((f) => [f.name, f]));
}

/** The canonical, deterministic message for an unknown/non-filterable query parameter (FR-013). */
export function unknownParamMessage(key: string, collectionName: string): string {
  return `Unknown or non-filterable query parameter '${key}' for collection '${collectionName}'.`;
}

/** Normalize a Standard-Schema issue path into plain property keys (drops the `{ key }` wrapper). */
function normalizeIssuePath(
  issue: StandardSchemaIssue,
): ReadonlyArray<PropertyKey> | undefined {
  if (issue.path === undefined) return undefined;
  const out: PropertyKey[] = [];
  for (const seg of issue.path) {
    out.push(typeof seg === "object" && seg !== null ? seg.key : seg);
  }
  return out;
}

/** Lower one schema failure for `field` into the surface's {@link ValidationIssue} list. */
function pushFieldIssues(
  into: ValidationIssue[],
  field: string,
  result: StandardSchemaResult<unknown>,
): void {
  // `pushFieldIssues` is only ever called from `validateQuery` for a result that already FAILED
  // `isSchemaSuccess`, so this early-return is defense-in-depth no real call path reaches.
  /* v8 ignore next */
  if (isSchemaSuccess(result)) return;
  for (const issue of result.issues) {
    const path = normalizeIssuePath(issue);
    into.push(
      path !== undefined
        ? { field, message: issue.message, code: "invalid_value", path: [field, ...path] }
        : { field, message: issue.message, code: "invalid_value" },
    );
  }
}

/**
 * Validate raw query args against a collection's filterable fields.
 *
 * Rules (FR-013):
 *   - An arg naming a field the collection does not describe (or a non-filterable field) is
 *     REJECTED — we never silently ignore unknown params (spec Edge Case "?team[]=x / unknown field").
 *   - Each known arg is coerced/validated by its field's OWN Standard-Schema; a failure rejects.
 *   - Repeated/array-valued params (e.g. `?team[]=x`) arrive as non-string and are rejected by the
 *     field schema unless that schema explicitly accepts them.
 *
 * Known fields are validated CONCURRENTLY (each schema's `validate` may be async); issues are then
 * assembled in a deterministic, key-sorted order so the rejection body is byte-stable (NFR-005).
 */
export async function validateQuery(
  collection: CollectionDef,
  rawArgs: Record<string, unknown>,
): Promise<ValidationResult> {
  const allowed = filterableFieldMap(collection);
  const issues: ValidationIssue[] = [];
  const value: Record<string, unknown> = {};

  // Validate every known field concurrently; collect (key, result) pairs to apply deterministically.
  const pending: Array<Promise<{ key: string; result: StandardSchemaResult<unknown> }>> = [];

  for (const [key, raw] of Object.entries(rawArgs)) {
    const field = allowed.get(key);
    if (field === undefined) {
      issues.push({
        field: key,
        message: unknownParamMessage(key, collection.name),
        code: "unknown_param",
      });
      continue;
    }
    pending.push(
      Promise.resolve(runStandard(field.schema, raw)).then((result) => ({ key, result })),
    );
  }

  const settled = await Promise.all(pending);
  // Deterministic assembly regardless of async settle order (NFR-005). Keys come from distinct
  // `Object.entries(rawArgs)` entries so they are always unique; the `: 0` equal-keys arm of the
  // comparator is therefore unreachable defense-in-depth.
  /* v8 ignore next */
  settled.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const { key, result } of settled) {
    if (isSchemaSuccess(result)) {
      value[key] = result.value;
    } else {
      pushFieldIssues(issues, key, result);
    }
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value };
}
