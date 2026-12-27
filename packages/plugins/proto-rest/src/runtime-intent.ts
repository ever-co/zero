/**
 * @ever-zero/proto-rest — lower this surface's `Intent` to the runtime-canonical intent shape.
 *
 * FR-010 / NFR-004 (the bi-modal invariant): a human `GET /api/jobs?team=robotics` and an agent
 * `tools/call list_jobs{team:"robotics"}` MUST warm the SAME cache entry — their composite cache
 * keys may differ ONLY in `audience`. The two surfaces each normalize ingress to their own
 * ergonomic `Intent` (proto-rest emits `{ collection, filters }`; proto-mcp emits
 * `{ collection, filter?, id? }`), but the RUNTIME keys the cache off a single canonical shape:
 * `@ever-zero/runtime`'s `Intent = { collection?, filters?: Record<string,string>, locale }`
 * (packages/runtime/src/types.ts, consumed by `canonicalizeKey`/`cacheKey`).
 *
 * This module is the thin, deterministic lowering FROM the REST surface's `Intent` TO that
 * runtime-canonical record, so the human path feeds the exact same key input the agent path does.
 * `@ever-zero/proto-mcp` ships a byte-for-byte-matching `toRuntimeIntent` — the two are the shared
 * contract the cross-surface bi-modal proof (FR-018) asserts converge.
 *
 * Structural, not import-coupled: the protocol layer never depends on `@ever-zero/runtime` (FR-011,
 * §75.3) — the shape is reproduced here as {@link RuntimeIntent} so this plugin stays vendor-light,
 * and the returned record is a structural match for the runtime's `Intent` at the boundary.
 *
 * Spec: FR-010, FR-018, NFR-004; design §42 p. 106 (one pipeline, two traces), §10 (Listing 3).
 */

import type { Intent } from "./projection.js";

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
 * Canonicalize a single filter VALUE to a stable string. A scalar is `String(value)` (so a REST
 * `?team=robotics` and an MCP `{team:"robotics"}` both become `"robotics"`); an object/array is
 * serialized with keys sorted at every depth so two structurally-equal filters hash identically
 * regardless of how the caller spelled them (NFR-004). This is the SAME algorithm proto-mcp's
 * `toRuntimeIntent` applies, so the two surfaces agree byte-for-byte.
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
 * The REST `Intent` already sorts + stringifies its `filters` at ingress (see `normalizeIntent`);
 * this re-derives the canonical string form defensively so REST and MCP are guaranteed to produce
 * the SAME `filters` record for the same logical filter. `locale` defaults to
 * {@link DEFAULT_INTENT_LOCALE} — the human and agent paths share one locale unless a surface
 * threads a different one, so the derived cache key differs only in `audience` (FR-010, NFR-004).
 */
export function toRuntimeIntent(
  intent: Intent,
  locale: string = DEFAULT_INTENT_LOCALE,
): RuntimeIntent {
  const filters: Record<string, string> = {};
  for (const key of Object.keys(intent.filters).sort()) {
    filters[key] = canonicalFilterValue(intent.filters[key]);
  }
  return Object.keys(filters).length > 0
    ? { collection: intent.collection, filters, locale }
    : { collection: intent.collection, locale };
}
