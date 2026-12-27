/**
 * @ever-zero/plugin-self-building — PII scrub before the demand ledger is committed (FR-016, §8.1).
 *
 * The ledger is versioned `.ever/` DATA, so harvested intents/exemplars MUST be PII-scrubbed
 * before commit. The serve-time path light-scrubs already (runtime `normalizeIntent`); this is the
 * AUTHORITATIVE offline re-scrub before the data is written (idempotent over the light scrub).
 *
 * The real classifier is a [NEEDS CLARIFICATION] flagged for the security pass (§24/§56). The
 * default here is a deterministic redactor for the obvious, high-confidence PII shapes (emails,
 * phone numbers, long digit runs / ids, UUIDs, common secret-token prefixes). It is intentionally
 * conservative and never throws — a failed scrub MUST NOT block the rollup, but it MUST NOT let raw
 * PII through, so anything that looks identifier-ish is redacted to a placeholder.
 */

import type { PiiScrubber } from '../contracts.js';

/** The placeholder a redacted PII span collapses to. */
export const REDACTION = '[redacted]';

/**
 * Ordered redaction rules — most-specific first so e.g. an email isn't half-eaten by the id rule.
 * Exported (frozen) so a downstream scrubber can introspect / extend the rule set without
 * re-deriving it (parity with the runtime's `INTENT_SCRUB_PATTERNS`).
 */
export const PII_REDACTION_RULES: ReadonlyArray<readonly [RegExp, string]> = Object.freeze([
  // emails
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, REDACTION],
  // common API/secret token prefixes (sk-, pk-, ghp_, xox., bearer ...)
  [/\b(?:sk|pk|rk|ghp|gho|ghs|xox[bap])[-_][A-Za-z0-9]{8,}\b/g, REDACTION],
  [/\bbearer\s+[A-Za-z0-9._-]{12,}\b/gi, REDACTION],
  // UUIDs
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, REDACTION],
  // phone-ish runs (international or grouped)
  [/\+?\d[\d\s().-]{7,}\d/g, REDACTION],
  // long digit runs (ids, card-ish, account-ish)
  [/\b\d{4,}\b/g, REDACTION],
] as const);

/**
 * The default deterministic PII scrubber. Applies the redaction rules and collapses any whitespace
 * the redactions leave behind. Idempotent: scrubbing an already-scrubbed string is a no-op.
 *
 * Defensive: a non-string input (the offline pass may fold an untrusted/file spool) is coerced to
 * `""` rather than throwing — a failed scrub must never block the rollup (FR-016, NFR-006).
 */
export class DefaultPiiScrubber implements PiiScrubber {
  scrub(text: string): string {
    if (typeof text !== 'string') return '';
    let out = text;
    for (const [pattern, replacement] of PII_REDACTION_RULES) {
      out = out.replace(pattern, replacement);
    }
    return out.replace(/\s{2,}/g, ' ').trim();
  }
}

/** A shared default instance (the scrubber is stateless). */
export const defaultPiiScrubber: PiiScrubber = new DefaultPiiScrubber();
