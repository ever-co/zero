/**
 * @ever-zero/proto-mcp — lower this surface's `Intent` to the runtime-canonical intent shape.
 *
 * FR-010 / NFR-004 (the bi-modal invariant): an agent `tools/call list_jobs{team:"robotics"}` and a
 * human `GET /api/jobs?team=robotics` MUST warm the SAME cache entry — their composite cache keys may
 * differ ONLY in `audience`. Each surface normalizes ingress to its own ergonomic `Intent` (proto-mcp
 * emits `{ collection, filter?, id? }`; proto-rest emits `{ collection, filters }`), but the RUNTIME
 * keys the cache off a single canonical shape: `@ever-zero/runtime`'s
 * `Intent = { collection?, filters?: Record<string,string>, locale }`
 * (packages/runtime/src/types.ts, consumed by `canonicalizeKey`/`cacheKey`).
 *
 * This module is the thin, deterministic lowering FROM the MCP surface's `Intent` TO that
 * runtime-canonical record. It is the byte-for-byte counterpart of `@ever-zero/proto-rest`'s
 * `toRuntimeIntent`: a `list` filter maps to `filters` (singular MCP `filter` -> plural runtime
 * `filters`, values canonicalized to strings), and a `get` id maps to a single-record `filters.id`,
 * so the human GET and the agent call resolve to an IDENTICAL runtime intent and thus an identical
 * cache key modulo `audience` (the cross-surface bi-modal proof, FR-018, asserts exactly this).
 *
 * Structural, not import-coupled: the protocol layer never depends on `@ever-zero/runtime` (FR-011,
 * §75.3) — the shape is reproduced here as {@link RuntimeIntent} so the plugin stays vendor-light.
 *
 * Spec: FR-010, FR-018, NFR-004; design §42 p. 106 (one pipeline, two traces), §10 (Listing 3).
 */

import type { Intent } from "./types.js";

/** The default locale folded into the intent when a surface does not carry one (§56). */
export const DEFAULT_INTENT_LOCALE = "en-US" as const;

/**
 * The runtime-canonical meaning of a request — structurally identical to `@ever-zero/runtime`'s `Intent`
 * (`{ collection?, filters?, locale }`), the shape `canonicalizeKey`/`cacheKey` hash. Reproduced
 * here so the plugin depends on the seam SHAPE, never on the concrete runtime package (FR-011).
 */
export interface RuntimeIntent {
  readonly collection?: string;
  readonly filters?: Record<string, string>;
  readonly locale: string;
}

/**
 * Canonicalize a single filter VALUE to a stable string — the SAME algorithm proto-rest applies, so
 * the two surfaces agree byte-for-byte. A scalar is `String(value)` (so an MCP `{team:"robotics"}`
 * and a REST `?team=robotics` both become `"robotics"`); an object/array is serialized with keys
 * sorted at every depth so a nested filter hashes identically regardless of spelling (NFR-004).
 */
export function canonicalFilterValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(sortDeep(value));
  return String(value);
}

/** Sort object keys at every depth; preserve array order (order is semantically meaningful). */
function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) out[key] = sortDeep(obj[key]);
    return out;
  }
  return value;
}

/**
 * Lower this surface's `Intent` to the runtime-canonical {@link RuntimeIntent}.
 *
 * - a `list` intent's `filter` (singular, `unknown` values) becomes the runtime `filters` (plural,
 *   string values), keys sorted, values canonicalized — IDENTICAL to what proto-rest's REST GET
 *   produces for the same logical query;
 * - a `get` intent's `id` becomes a single-key `filters.id` so a `GET /api/jobs/:id` and a
 *   `get_jobs{id}` share one key (the singular-fetch anchor, §42 p. 106).
 *
 * `locale` defaults to {@link DEFAULT_INTENT_LOCALE} — the human and agent paths share one locale
 * unless a surface threads a different one, so the derived cache key differs only in `audience`.
 */
export function toRuntimeIntent(
  intent: Intent,
  locale: string = DEFAULT_INTENT_LOCALE,
): RuntimeIntent {
  const filters: Record<string, string> = {};
  if (intent.id !== undefined) {
    filters.id = canonicalFilterValue(intent.id);
  }
  const filter = intent.filter ?? {};
  for (const key of Object.keys(filter).sort()) {
    filters[key] = canonicalFilterValue(filter[key]);
  }
  return Object.keys(filters).length > 0
    ? { collection: intent.collection, filters, locale }
    : { collection: intent.collection, locale };
}
