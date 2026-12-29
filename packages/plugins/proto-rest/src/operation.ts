/**
 * 065 FR-001. Compile one host-approved read operation without dereferencing
 * documents, resolving server URLs or accepting caller-controlled headers.
 */
import { z } from "zod";

export type OperationScalar = string | number | boolean;
type RecordValue = Record<string, unknown>;
export function record(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(): never { throw new Error("Unsupported API operation"); }

const id = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const segment = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,127}$/;
const methods = ["get", "put", "post", "patch", "delete", "head", "options", "trace", "query"];

function scalar(schema: unknown, path: boolean) {
  if (!record(schema) || Object.keys(schema).some(k => !["type", "description", "title", "example"].includes(k))) {
    return invalid();
  }
  switch (schema.type) {
    case "string": return path ? z.string().regex(segment) : z.string().min(1).max(512).regex(/^[^\x00-\x1f\x7f]+$/u);
    case "boolean": return z.boolean();
    case "integer": return z.number().int().safe();
    default: return invalid();
  }
}

function find(document: unknown, operationId: string) {
  if (typeof operationId !== "string" || !record(document) || typeof document.openapi !== "string" ||
      !/^3\.[012]\.\d+$/.test(document.openapi) || !record(document.paths) ||
      !id.test(operationId)) return invalid();
  let selected: { path: string; item: RecordValue; operation: RecordValue } | undefined;
  for (const [path, item] of Object.entries(document.paths)) {
    if (!record(item)) continue;
    for (const method of methods) {
      const operation = item[method];
      if (!record(operation) || operation.operationId !== operationId) continue;
      if (method !== "get" || selected || "$ref" in item || "$ref" in operation ||
          "requestBody" in operation || operation.deprecated === true) return invalid();
      selected = { path, item, operation };
    }
  }
  if (!selected) return invalid();
  return selected;
}

export function compileRead(
  document: unknown, operationId: string, baseUrl: string, bound: Readonly<Record<string, OperationScalar>>,
) {
  const { path, item, operation } = find(document, operationId);
  const base = new URL(baseUrl);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash ||
      !path.startsWith("/") || path.length > 1024) return invalid();

  const pieces = path === "/" ? [] : path.slice(1).split("/");
  const slots = new Set<string>();
  for (const piece of pieces) {
    if (segment.test(piece)) continue;
    const match = /^\{([A-Za-z][A-Za-z0-9_-]{0,63})\}$/.exec(piece);
    if (!match || slots.has(match[1]!)) return invalid();
    slots.add(match[1]!);
  }
  const supplied: Record<string, z.ZodType> = Object.create(null);
  const trusted: Record<string, OperationScalar> = Object.create(null);
  const query: string[] = [];
  const names = new Set<string>();
  for (const group of [item.parameters, operation.parameters]) {
    if (group === undefined) continue;
    if (!Array.isArray(group)) return invalid();
    for (const arg of group) {
      if (!record(arg) || typeof arg.name !== "string" || !id.test(arg.name) ||
          Object.hasOwn(Object.prototype, arg.name) || arg.name === "prototype" || names.has(arg.name) ||
          names.size >= 24 || "$ref" in arg || "content" in arg || arg.allowReserved === true ||
          (arg.required !== undefined && typeof arg.required !== "boolean")) return invalid();
      const name = arg.name;
      names.add(name);
      const isPath = arg.in === "path";
      if (isPath) {
        if (!slots.delete(name) || arg.required !== true || (arg.style && arg.style !== "simple")) return invalid();
      } else {
        if (arg.in !== "query" || (arg.style && arg.style !== "form")) return invalid();
        query.push(name);
      }
      const validator = scalar(arg.schema, isPath);
      if (Object.hasOwn(bound, name)) {
        const value = validator.safeParse(bound[name]);
        if (!value.success) return invalid();
        trusted[name] = value.data;
      } else supplied[name] = arg.required === true ? validator : validator.optional();
    }
  }
  if (slots.size || Object.keys(bound).some(name => !names.has(name))) return invalid();
  const schema = z.strictObject(supplied);
  function prepare(input: unknown) {
    const checked = schema.safeParse(input);
    if (!checked.success) return invalid();
    const values = Object.freeze({ ...checked.data, ...trusted });
    const target = new URL(base);
    const fragments = pieces.map(piece => piece.startsWith("{") ? String(values[piece.slice(1, -1)]) : piece);
    target.pathname = base.pathname.replace(/\/$/, "") + "/" + fragments.join("/");
    for (const key of query) {
      if (values[key] !== undefined) target.searchParams.set(key, String(values[key]));
    }
    if (target.href.length > 8192) return invalid();
    return { target };
  }
  return { schema, prepare };
}
