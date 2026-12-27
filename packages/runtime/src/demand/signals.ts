/**
 * The four unmet-demand signals + their capture points (028, §8.1).
 *
 * §8.1 names four unmet-demand signals verbatim:
 *   - route-miss          a 404 / no matching manifest route          (captured at routing)
 *   - search-no-result    an internal-search query with no good result (captured at the search path)
 *   - agent-absent-resource an agent (MCP) request for an absent resource (captured at the protocol/MCP layer)
 *   - low-faithfulness    a route exists but the data can't satisfy it (captured from eval scores, §9.1)
 *
 * This module builds a normalized, PII-scrubbed `DemandEvent` from each signal's raw source. The
 * NORMALIZATION (intent) and SCRUB are deliberately light here (the request path stays cheap, §73.1);
 * the offline rollup re-scrubs before commit (FR-016). The intent is the carried value, NOT the raw
 * URL/query.
 *
 * Grounding: §8.1 (the four signals), §9.1 (low-faithfulness from eval scores), FR-002/FR-016.
 */

import type { DemandEvent, UnmetSignal } from "./contracts.js";

/** The four unmet-demand signal kinds, for iteration/validation. */
export const UNMET_SIGNALS: readonly UnmetSignal[] = [
  "route-miss",
  "search-no-result",
  "agent-absent-resource",
  "low-faithfulness",
] as const;

// ---- scrub patterns (named so they are testable, documented, and reusable) -----------------

/**
 * The light, request-path PII-scrub patterns, applied in order by {@link normalizeIntent}. They are
 * intentionally coarse — the offline rollup re-scrubs authoritatively (FR-016). Exposed as a frozen
 * readonly tuple so callers can introspect/extend the scrub without re-deriving it.
 */
export const INTENT_SCRUB_PATTERNS: readonly { readonly pattern: RegExp; readonly replace: string }[] =
  Object.freeze([
    // strip emails
    { pattern: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, replace: "" },
    // strip uuids
    {
      pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      replace: "",
    },
    // strip long digit runs (ids)
    { pattern: /\b\d{3,}\b/g, replace: "" },
    // collapse query separators / slashes to spaces
    { pattern: /[/?&=#]+/g, replace: " " },
    // collapse whitespace
    { pattern: /\s+/g, replace: " " },
  ] as const);

/**
 * Normalize a raw path/query/intent into a coarse, PII-light intent string. Lower-cases, collapses
 * whitespace, strips obvious id-ish path segments (numbers, uuids, emails) so the carried intent is
 * the SHAPE of what was wanted, not an identifier. The offline scrub (FR-016) is authoritative.
 *
 * Defensive: a non-string `raw` (the request path never re-validates upstream output) is coerced to
 * `""` rather than throwing, so a malformed source can never break a fire-and-forget harvest.
 *
 * @param raw the raw path / query / resource string to normalize
 */
export function normalizeIntent(raw: string): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  let out = raw.trim().toLowerCase();
  for (const { pattern, replace } of INTENT_SCRUB_PATTERNS) {
    out = out.replace(pattern, replace);
  }
  return out.trim();
}

/**
 * The clock {@link nowIso} reads. Defaults to {@link Date.now}; tests/reproducibility may override it
 * via the `at`/`clock` params below rather than mutating globals.
 */
function nowIso(): string {
  return new Date().toISOString();
}

/** Build a `route-miss` event: a 404 / no matching manifest route at routing (§8.1). */
export function routeMiss(path: string, at: string = nowIso()): DemandEvent {
  return { kind: "route-miss", intent: normalizeIntent(path), at };
}

/** Build a `search-no-result` event: an internal search with no good result (§8.1). */
export function searchNoResult(query: string, at: string = nowIso()): DemandEvent {
  return { kind: "search-no-result", intent: normalizeIntent(query), at };
}

/** Build an `agent-absent-resource` event: an agent/MCP request for an absent resource (§8.1). */
export function agentAbsentResource(resource: string, at: string = nowIso()): DemandEvent {
  return { kind: "agent-absent-resource", intent: normalizeIntent(resource), at };
}

/**
 * Build a `low-faithfulness` event: a route exists but the data can't satisfy it (§8.1, §9.1).
 *
 * The judge `score` is recorded under `meta.faithfulness`. A non-finite score (NaN/±Infinity) is
 * coerced to `0` so a malformed eval value can never poison the ledger; finite scores pass through
 * unchanged (prior behavior). Pass `extraMeta` to attach additional log-safe context (e.g. the
 * judge id) — it is merged UNDER the canonical `faithfulness` field, which always wins.
 *
 * @param routeOrIntent the route or intent the data failed to satisfy
 * @param score the judge faithfulness score (a floor applies offline, anti-thin-content §8.1)
 * @param at ISO timestamp (defaults to now; override for reproducible tests)
 * @param extraMeta optional additional log-safe meta merged beneath `faithfulness` (NEVER raw PII)
 */
export function lowFaithfulness(
  routeOrIntent: string,
  score: number,
  at: string = nowIso(),
  extraMeta?: Readonly<Record<string, unknown>>,
): DemandEvent {
  const faithfulness = typeof score === "number" && Number.isFinite(score) ? score : 0;
  return {
    kind: "low-faithfulness",
    intent: normalizeIntent(routeOrIntent),
    at,
    meta: { ...extraMeta, faithfulness },
  };
}
