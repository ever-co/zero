/**
 * `defineCatalog(...)` — the ONE place a catalog is declared (§58, FR-001).
 *
 * Feature 004-render-ir. A thin wrapper that normalizes the author spec into a frozen {@link
 * Catalog} and wires `prompt()` to the guardrail derivation. Mirrors
 * docs/specs/004-render-ir/contracts/render-engine.contract.ts.
 *
 * It validates the spec's internal consistency up front (unique names; every component carries a
 * prop schema) so a malformed catalog fails at authoring time, not at first render.
 *
 * Hardening (this revision): the `components` / `actions` maps are built with a NULL PROTOTYPE so a
 * model-authored node whose `component` is an inherited Object key (`"constructor"`, `"toString"`,
 * `"__proto__"`) can never resolve to a prototype member and slip past membership — `in` and direct
 * indexing both see only the catalog's own entries. The duck-typed Standard-Schema check is replaced
 * by the canonical `isStandardSchema` from `@ever-zero/core` (DRY; one source of truth). Also validates
 * that catalog `id`/`version` are strings and that `__proto__` / `constructor` / `prototype` are not
 * used as component or action keys (defense in depth, with a clear authoring error).
 */

import { isStandardSchema } from "@ever-zero/core";
import type { Catalog, CatalogSpec, ComponentDef, ActionDef, GenerationGuardrail } from "./catalog.js";
import { buildGuardrail } from "./prompt.js";

/** A catalog authoring error (duplicate name, missing schema, etc.). */
export class CatalogError extends Error {
  override readonly name = "CatalogError";
  constructor(message: string) {
    super(message);
  }
}

/** Keys that must never be used as a component/action name (they alias Object internals). */
const RESERVED_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Copy a record's OWN string-keyed entries into a frozen, NULL-PROTOTYPE map. The null prototype is
 * the load-bearing part: membership (`name in map`) and lookup (`map[name]`) then see only declared
 * entries, never inherited Object members — so `{ component: "toString" }` is correctly off-catalog.
 */
function freezeNullProtoMap<T>(record: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = Object.create(null);
  for (const key of Object.keys(record)) {
    out[key] = record[key] as T;
  }
  return Object.freeze(out);
}

/**
 * Declare a typed component/action catalog. Returns a frozen {@link Catalog} whose `prompt()`
 * yields the generation guardrail (FR-002). Idempotent + side-effect free.
 */
export function defineCatalog(spec: CatalogSpec): Catalog {
  assertConsistent(spec);

  const components = freezeNullProtoMap<ComponentDef>(spec.components);
  const actions = freezeNullProtoMap<ActionDef>(spec.actions ?? {});

  const catalog: Catalog = {
    id: spec.id,
    version: spec.version,
    components,
    actions,
    prompt(): GenerationGuardrail {
      return buildGuardrail(catalog);
    },
  };
  return Object.freeze(catalog);
}

function assertConsistent(spec: CatalogSpec): void {
  if (typeof spec.id !== "string" || spec.id.length === 0) {
    throw new CatalogError("catalog.id is required");
  }
  if (typeof spec.version !== "string" || spec.version.length === 0) {
    throw new CatalogError(`catalog "${spec.id}": version is required`);
  }

  for (const key of Object.keys(spec.components)) {
    const def = spec.components[key];
    if (RESERVED_KEYS.has(key)) {
      throw new CatalogError(
        `catalog "${spec.id}": component key "${key}" is reserved and cannot be used`,
      );
    }
    if (!def) throw new CatalogError(`catalog "${spec.id}": component "${key}" is empty`);
    if (def.name !== key) {
      throw new CatalogError(
        `catalog "${spec.id}": component key "${key}" must equal its name "${def.name}"`,
      );
    }
    if (!isStandardSchema(def.props)) {
      throw new CatalogError(
        `catalog "${spec.id}": component "${key}" must carry a Standard-Schema prop schema`,
      );
    }
  }

  for (const key of Object.keys(spec.actions ?? {})) {
    const def = (spec.actions ?? {})[key];
    if (RESERVED_KEYS.has(key)) {
      throw new CatalogError(
        `catalog "${spec.id}": action key "${key}" is reserved and cannot be used`,
      );
    }
    if (!def) throw new CatalogError(`catalog "${spec.id}": action "${key}" is empty`);
    if (def.name !== key) {
      throw new CatalogError(
        `catalog "${spec.id}": action key "${key}" must equal its name "${def.name}"`,
      );
    }
    if (!isStandardSchema(def.input)) {
      throw new CatalogError(
        `catalog "${spec.id}": action "${key}" must carry a Standard-Schema input schema`,
      );
    }
  }
}
