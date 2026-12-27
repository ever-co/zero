/**
 * Standard-Schema validation seam for plugin options (FR-012; §73.2, D5).
 *
 * A plugin's manifest may carry a `configSchema` — a Standard-Schema (Zod by
 * default) of its options — so the model can validate options BEFORE install
 * (§73.2). The kernel validates against the Standard Schema interface
 * (`@standard-schema/spec`) so any compliant validator (Zod, Valibot, ArkType…)
 * works without the kernel depending on a specific one.
 *
 * `zod` is declared as the default validator the host/CLI uses to LOAD a
 * `configSchema` file into a `StandardSchemaV1`; the kernel itself only consumes
 * the vendor-neutral Standard Schema surface here.
 */

import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { StandardSchemaV1 } from '@standard-schema/spec';

export type { StandardSchemaV1 } from '@standard-schema/spec';

/** The outcome of validating options against a plugin's configSchema. */
export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; issues: ReadonlyArray<{ message: string; path?: ReadonlyArray<PropertyKey> }> };

/**
 * Validate `input` against a Standard Schema. Awaits async validators. Returns a
 * discriminated result; the caller decides whether an invalid plugin option set
 * blocks load (it should — §73.2 "checks … and only then runs `0 add`").
 */
export async function validateOptions<S extends StandardSchemaV1>(
  schema: S,
  input: unknown,
): Promise<ValidationResult<StandardSchemaV1.InferOutput<S>>> {
  let result = schema['~standard'].validate(input);
  if (result instanceof Promise) result = await result;

  if (result.issues !== undefined) {
    return {
      ok: false,
      issues: result.issues.map((issue) => {
        const out: { message: string; path?: ReadonlyArray<PropertyKey> } = { message: issue.message };
        if (issue.path !== undefined) {
          out.path = issue.path.map((seg) =>
            typeof seg === 'object' && seg !== null ? seg.key : seg,
          );
        }
        return out;
      }),
    };
  }
  return { ok: true, value: result.value };
}

/** Type guard: does a value conform to the Standard Schema interface? */
export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  return (
    typeof value === 'object' &&
    value !== null &&
    '~standard' in value &&
    typeof (value as StandardSchemaV1)['~standard']?.validate === 'function'
  );
}

/** Options for {@link loadConfigSchema}. */
export interface LoadConfigSchemaOptions {
  /**
   * Base directory to resolve a relative `schemaPath` against (typically the
   * plugin's package directory). Ignored for absolute paths. Default: cwd.
   */
  baseDir?: string;
}

/**
 * Load a manifest's `configSchema` file into a vendor-neutral
 * `StandardSchemaV1` (FR-012, §73.2). Two on-disk shapes are supported, both
 * resolved without any vendor dependency:
 *
 *  - **A schema MODULE** (`.ts`/`.js`/`.mjs`/`.cjs`): the file is dynamic-imported
 *    and its export inspected. Any value that already conforms to the Standard
 *    Schema interface is returned as-is — this is the "Zod loader" the host/CLI
 *    uses, since a Zod (or Valibot / ArkType) schema object IS a `StandardSchemaV1`.
 *    The export is probed as the default export, a `schema`/`configSchema` named
 *    export, or the module namespace itself.
 *  - **A JSON Schema** (`.json`): parsed and adapted into a `StandardSchemaV1` by a
 *    small built-in validator ({@link jsonSchemaToStandard}) covering the core
 *    keywords (`type`, `required`, `properties`, `enum`, `const`, numeric/string
 *    bounds, `items`). No JSON-Schema library is required, so this path is
 *    creds-free and dependency-free.
 *
 * Returns `undefined` when the file does not yield a usable schema (an empty/JSON
 * file with no recognizable shape, or a module exporting nothing schema-like) so
 * callers can treat "no schema" and "could not load" uniformly. THROWS only on a
 * genuine I/O / parse error (missing file, malformed JSON), so a misconfigured
 * `configSchema` surfaces loudly before install rather than silently disabling
 * validation.
 */
export async function loadConfigSchema(
  schemaPath: string,
  options: LoadConfigSchemaOptions = {},
): Promise<StandardSchemaV1 | undefined> {
  const abs = isAbsolute(schemaPath)
    ? schemaPath
    : resolvePath(options.baseDir ?? process.cwd(), schemaPath);

  if (/\.json$/i.test(abs)) {
    const text = await readFile(abs, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`Malformed JSON Schema at ${abs}: ${detail}`, { cause: err });
    }
    return jsonSchemaToStandard(parsed);
  }

  // A module file: import it and pull out whatever Standard Schema it exposes.
  const url = pathToFileURL(abs).href;
  const mod = (await import(url)) as Record<string, unknown>;
  return pickSchemaExport(mod);
}

/**
 * Find the Standard Schema a module exposes: the default export, a conventional
 * `schema`/`configSchema` named export, or the namespace object itself.
 */
function pickSchemaExport(mod: Record<string, unknown>): StandardSchemaV1 | undefined {
  const candidates = [mod.default, mod.schema, mod.configSchema, mod];
  for (const candidate of candidates) {
    if (isStandardSchema(candidate)) return candidate;
  }
  return undefined;
}

/** A JSON Schema object (the subset of keywords the built-in adapter reads). */
interface JsonSchema {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  [key: string]: unknown;
}

/**
 * Adapt a parsed JSON Schema into a `StandardSchemaV1` using a small built-in
 * validator — no JSON-Schema library required (creds-free, dependency-free).
 * Unknown keywords are ignored (treated as "no further constraint"), so an
 * over-rich schema validates leniently rather than throwing. Returns `undefined`
 * when the value is not a JSON object at all (nothing to validate against).
 */
export function jsonSchemaToStandard(parsed: unknown): StandardSchemaV1 | undefined {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  const root = parsed as JsonSchema;
  return {
    '~standard': {
      version: 1,
      vendor: 'ever-json-schema',
      validate(value: unknown) {
        const issues: Array<{ message: string; path: Array<string | number> }> = [];
        validateNode(root, value, [], issues);
        if (issues.length > 0) return { issues };
        return { value };
      },
    },
  };
}

/** Recursively validate `value` against a JSON Schema `node`, collecting issues. */
function validateNode(
  node: JsonSchema,
  value: unknown,
  path: Array<string | number>,
  issues: Array<{ message: string; path: Array<string | number> }>,
): void {
  const at = (msg: string): void => void issues.push({ message: msg, path: [...path] });

  if (node.const !== undefined && !deepEqual(value, node.const)) {
    at(`expected constant ${JSON.stringify(node.const)}`);
  }
  if (Array.isArray(node.enum) && !node.enum.some((e) => deepEqual(e, value))) {
    at(`expected one of ${JSON.stringify(node.enum)}`);
  }

  const types = node.type === undefined ? [] : Array.isArray(node.type) ? node.type : [node.type];
  if (types.length > 0 && !types.some((t) => matchesType(t, value))) {
    at(`expected type ${types.join(' | ')}, got ${jsonTypeOf(value)}`);
    return; // a wrong base type makes deeper checks meaningless
  }

  if (typeof value === 'number') {
    if (typeof node.minimum === 'number' && value < node.minimum) {
      at(`must be >= ${node.minimum}`);
    }
    if (typeof node.maximum === 'number' && value > node.maximum) {
      at(`must be <= ${node.maximum}`);
    }
  }
  if (typeof value === 'string') {
    if (typeof node.minLength === 'number' && value.length < node.minLength) {
      at(`length must be >= ${node.minLength}`);
    }
    if (typeof node.maxLength === 'number' && value.length > node.maxLength) {
      at(`length must be <= ${node.maxLength}`);
    }
  }

  if (matchesType('object', value)) {
    const obj = value as Record<string, unknown>;
    for (const key of node.required ?? []) {
      if (!(key in obj)) {
        issues.push({ message: `missing required property "${key}"`, path: [...path, key] });
      }
    }
    if (node.properties !== undefined) {
      for (const [key, child] of Object.entries(node.properties)) {
        if (key in obj) validateNode(child, obj[key], [...path, key], issues);
      }
    }
  }

  if (node.items !== undefined && Array.isArray(value)) {
    value.forEach((item, i) => validateNode(node.items as JsonSchema, item, [...path, i], issues));
  }
}

/** Whether `value` satisfies a JSON Schema primitive type name. */
function matchesType(type: string, value: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    default:
      return true; // unknown type keyword: do not constrain
  }
}

/** The JSON type name of a value, for diagnostic messages. */
function jsonTypeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** Structural equality for the JSON value space (used by `const`/`enum`). */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ak = Object.keys(a as object);
    const bk = Object.keys(b as object);
    if (ak.length !== bk.length) return false;
    return ak.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(b, k) &&
        deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    );
  }
  return false;
}
