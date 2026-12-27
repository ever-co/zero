/**
 * `catalog.prompt()` — derive the generation guardrail from a catalog (FR-002, NFR-001).
 *
 * Feature 004-render-ir. The guardrail enumerates EXACTLY the permitted components and their
 * typed props and nothing outside the catalog (§58). The decode-masking backend that consumes
 * this is OUT OF SCOPE (data-model.md note) — here we produce the reviewable prompt fragment +
 * the catalog version it is pinned to.
 *
 * Prop description is best-effort and validator-agnostic: we describe each component's slots,
 * interactivity, and (when the prop schema is a Zod object we can introspect non-invasively) its
 * top-level prop keys. If a schema is opaque (a non-Zod Standard Schema), we degrade to naming the
 * component without its prop keys rather than guessing — correctness over completeness.
 */

import type { Catalog, ComponentDef, GenerationGuardrail } from "./catalog.js";

/** Build the guardrail text + version for a catalog. Pure + deterministic (NFR-001). */
export function buildGuardrail(catalog: Catalog): GenerationGuardrail {
  const lines: string[] = [];
  lines.push(
    `You may ONLY emit a UI plan using components from catalog "${catalog.id}" ` +
      `(version ${catalog.version}). Any component not listed below is forbidden.`,
  );
  lines.push("");
  lines.push("Permitted components:");

  for (const key of Object.keys(catalog.components).sort()) {
    const def = catalog.components[key];
    if (!def) continue;
    lines.push(`- ${def.name}${describeComponent(def)}`);
  }

  const actionNames = Object.keys(catalog.actions).sort();
  if (actionNames.length > 0) {
    lines.push("");
    lines.push("Permitted actions (for event interactivity marks):");
    for (const name of actionNames) {
      lines.push(`- ${name}`);
    }
  }

  return { text: lines.join("\n"), catalogVersion: catalog.version };
}

function describeComponent(def: ComponentDef): string {
  const parts: string[] = [];
  const propKeys = introspectPropKeys(def.props);
  if (propKeys.length > 0) {
    parts.push(`props: { ${propKeys.join(", ")} }`);
  } else {
    parts.push("props: (typed; see schema)");
  }
  if (def.interactive) parts.push("interactive");
  if (def.slots && def.slots.length > 0) parts.push(`slots: [${def.slots.join(", ")}]`);
  return parts.length > 0 ? ` — ${parts.join("; ")}` : "";
}

/**
 * Non-invasive, best-effort extraction of an object schema's top-level keys.
 *
 * Two paths, preferred-first:
 *   1. The Standard-Schema JSON-Schema introspection surface (`~standard.jsonSchema.input`,
 *      standardised in @standard-schema/spec v1.1) — read STRUCTURALLY (never importing the spec),
 *      taking the sorted top-level `properties` keys. Validator-agnostic and forward-looking.
 *   2. Fallback: Zod's `_def.shape` (a getter or function on object schemas), read defensively so
 *      the catalog stays validator-free. Wrapper schemas (`ZodOptional`/`ZodDefault`/`ZodNullable`/
 *      `ZodEffects`) are unwrapped to their inner type so an object wrapped in `.optional()`/
 *      `.default(...)` still surfaces its keys.
 *
 * An opaque schema (neither surface present) simply yields `[]`. Sorted for determinism (NFR-001).
 */
function introspectPropKeys(schema: unknown): string[] {
  // (1) Preferred: a standardised JSON-Schema introspection surface, when the validator exposes one.
  const fromJsonSchema = introspectViaJsonSchema(schema);
  if (fromJsonSchema) return fromJsonSchema;
  // (2) Fallback: Zod-shaped `_def.shape` duck-typing.
  const shape = readObjectShape(schema, 0);
  return shape ? Object.keys(shape).sort() : [];
}

/**
 * Preferred prop-key extraction via the Standard-Schema JSON-Schema introspection surface
 * (`~standard.jsonSchema.input`, standardised in @standard-schema/spec v1.1). Read structurally —
 * we never import the spec, matching this file's "never imports a validator" discipline — and
 * defensively: the converter is optional and MAY throw for an unsupported `target`, in which case
 * we return `undefined` so the Zod fallback runs. Returns the sorted top-level `properties` keys, or
 * `undefined` when no usable converter / object-`properties` exists.
 */
function introspectViaJsonSchema(schema: unknown): string[] | undefined {
  if (!schema || typeof schema !== "object") return undefined;
  const std = (schema as { "~standard"?: { jsonSchema?: { input?: unknown } } })["~standard"];
  const input = std?.jsonSchema?.input;
  if (typeof input !== "function") return undefined;
  try {
    const result = (input as (opts: { target: string }) => unknown)({ target: "draft-2020-12" });
    const props = (result as { properties?: unknown } | null | undefined)?.properties;
    if (props && typeof props === "object" && !Array.isArray(props)) {
      return Object.keys(props as Record<string, unknown>).sort();
    }
  } catch {
    /* unsupported target or the converter threw — fall back to the Zod `_def.shape` path */
  }
  return undefined;
}

/** The maximum wrapper-unwrap depth (guards a pathological self-referential `_def`). */
const MAX_UNWRAP_DEPTH = 8;

/**
 * Read a Zod-style object's `_def.shape` (function getter or plain object), unwrapping the common
 * single-inner wrappers (`innerType`/`schema`) up to a small depth. Returns `undefined` for an opaque
 * or non-object schema. Pure + side-effect free; never imports a validator.
 */
function readObjectShape(schema: unknown, depth: number): Record<string, unknown> | undefined {
  if (depth > MAX_UNWRAP_DEPTH || !schema || typeof schema !== "object") return undefined;
  const def = (schema as { _def?: unknown })._def as
    | { shape?: unknown; innerType?: unknown; schema?: unknown; in?: unknown }
    | undefined;
  if (!def) return undefined;

  const shapeSrc = def.shape;
  if (typeof shapeSrc === "function") {
    try {
      const shape = (shapeSrc as () => unknown)();
      if (shape && typeof shape === "object") return shape as Record<string, unknown>;
    } catch {
      /* fall through to wrapper unwrap */
    }
  } else if (shapeSrc && typeof shapeSrc === "object") {
    return shapeSrc as Record<string, unknown>;
  }

  // Not an object schema directly — try to unwrap a single-inner wrapper (optional/default/etc.).
  const inner = def.innerType ?? def.schema ?? def.in; // `in`: a Zod 4 pipe or transform
  return inner ? readObjectShape(inner, depth + 1) : undefined;
}
