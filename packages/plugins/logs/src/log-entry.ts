/**
 * @ever-zero/plugin-logs — the canonical LogEntry surface (050 FR-001..FR-009; design §15.2, §76.2).
 *
 * The canonical shapes + pure adapters live in `@ever-zero/core` (the vendored 050 contract — one spec,
 * never forked, Principle 12); this module RE-EXPORTS them so plugin authors and the store/sink/
 * provider in this package import ONE surface, and adds the SECRET-MASKING helper the sink applies
 * before persisting (050 FR-016 shipped default: best-effort MASK of token-shaped values; routed
 * to Governance — a store MAY upgrade to reject behind the same seam). Secrets are BY NAME only
 * (Principle 9, NFR-004): a masked value renders as the redacted placeholder, never the value.
 */

export {
  LOG_LEVELS,
  LOG_SOURCES,
  LOGS_PROVIDER_TOKEN,
  logLevelRank,
  logLevelAtLeast,
  logEntryFromRenderTrace,
  isLogEvent,
  logEntryFromEvent,
  primitiveAttributes,
  isLogEntry,
  matchesLogQuery,
  filterLogEntries,
  LOG_DEGRADATION_KINDS,
  DEGRADED_HEADER,
  normalizeLogDegradation,
  logDegradationFromHeaders,
  withNormalizedDegradation,
  MAX_DEGRADATION_DETAIL,
} from '@ever-zero/core';
export type {
  LogEnvironment,
  LogRenderTier,
  ProvenanceKeys,
  LogLevel,
  LogSource,
  LogEntry,
  RenderTraceLike,
  LogEvent,
  LogLevelInference,
  LogQuery,
  LogsProvider,
  LogDegradation,
  LogDegradationKind,
} from '@ever-zero/core';

import type { LogEntry } from '@ever-zero/core';
import { MAX_DEGRADATION_DETAIL as MAX_DETAIL } from '@ever-zero/core';

/** The redacted placeholder a masked value becomes (mirrors the 048 `MASKED_VALUE_PLACEHOLDER`). */
export const MASKED_LOG_VALUE = '••••••••';

/**
 * Token-shaped value patterns the sink masks BEFORE persisting (FR-016, NFR-004). Deliberately
 * conservative + prefix-anchored (well-known credential prefixes and bearer/assignment shapes) —
 * masking never depends on guessing semantics from arbitrary text. A store may tighten (reject)
 * behind the same seam; it must never loosen.
 */
const TOKEN_PATTERNS: readonly RegExp[] = [
  // Well-known credential prefixes (GitHub, GitLab, Slack, Stripe-style sk/pk, npm, AWS key ids).
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{8,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{8,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{8,}\b/g,
  /\b[sp]k_(?:live|test)_[A-Za-z0-9]{8,}\b/g,
  /\bnpm_[A-Za-z0-9]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  // Bearer tokens and `SECRET=value`-style assignments for secret-named keys.
  /\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/g,
  /\b((?:[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|APIKEY)[A-Z0-9_]*)\s*[=:]\s*)\S{6,}/g,
];

/**
 * MASK token-shaped values in every degradation `detail`, then cap it at {@link MAX_DEGRADATION_DETAIL}
 * (050 FR-028). The store applies it AFTER whatever mask it runs, so a custom mask written before
 * `degradation` existed can never store a token in a detail, nor an unbounded one. Same object back
 * when nothing changes.
 */
export function capDegradationDetails(entry: LogEntry): LogEntry {
  const list = entry.degradation;
  if (list === undefined) return entry;
  let changed = false;
  const next = list.map((d) => {
    if (typeof d.detail !== 'string') return d;
    const detail = maskTokenShapedValues(d.detail).slice(0, MAX_DETAIL);
    if (detail === d.detail) return d;
    changed = true;
    return { ...d, detail };
  });
  return changed ? { ...entry, degradation: next } : entry;
}

/**
 * Best-effort MASK of token-shaped substrings in a log line (FR-016 shipped default). PURE +
 * total: a string with no match is returned as-is; never throws. Patterns that carry a keeper
 * prefix (`Bearer `, `SECRET=`) keep the prefix and mask only the value.
 */
export function maskTokenShapedValues(text: string): string {
  let out = text;
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, (_m, keep?: string) =>
      typeof keep === 'string' ? `${keep}${MASKED_LOG_VALUE}` : MASKED_LOG_VALUE,
    );
  }
  return out;
}

/**
 * Mask an entry's `message` and string `attributes` values (the sink's persist gate — FR-016,
 * NFR-004). PURE: returns the SAME object when nothing needed masking (no gratuitous copies), a
 * masked shallow copy otherwise. Non-string attribute values are untouched (primitives only).
 */
export function maskLogEntry(entry: LogEntry): LogEntry {
  let changed = false;
  let message = entry.message;
  if (typeof message === 'string') {
    const masked = maskTokenShapedValues(message);
    if (masked !== message) {
      message = masked;
      changed = true;
    }
  }
  let attributes = entry.attributes;
  if (attributes !== undefined) {
    const out: Record<string, string | number | boolean> = {};
    let attrChanged = false;
    for (const [k, v] of Object.entries(attributes)) {
      if (typeof v === 'string') {
        const masked = maskTokenShapedValues(v);
        out[k] = masked;
        if (masked !== v) attrChanged = true;
      } else {
        out[k] = v;
      }
    }
    if (attrChanged) {
      attributes = out;
      changed = true;
    }
  }
  // A degradation `detail` is a free-text note too (050 FR-028) — masked by the same rule FIRST,
  // then truncated to MAX_DEGRADATION_DETAIL (masking before truncating means a token is never cut
  // below the length its pattern needs, so no fragment of it survives).
  let degradation = entry.degradation;
  if (degradation !== undefined && degradation.some((d) => typeof d.detail === 'string')) {
    let degChanged = false;
    const masked = degradation.map((d) => {
      if (typeof d.detail !== 'string') return d;
      const detail = maskTokenShapedValues(d.detail).slice(0, MAX_DETAIL);
      if (detail === d.detail) return d;
      degChanged = true;
      return { ...d, detail };
    });
    if (degChanged) {
      degradation = masked;
      changed = true;
    }
  }
  if (!changed) return entry;
  return {
    ...entry,
    ...(message !== undefined ? { message } : {}),
    ...(attributes !== undefined ? { attributes } : {}),
    ...(degradation !== undefined ? { degradation } : {}),
  };
}
