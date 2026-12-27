/**
 * @ever-zero/shadow · privacy-gate.ts — the gate-before-persist (014-shadow-mode §56 / Appendix F; T033).
 *
 * Implements the core `PrivacyGate`: `classify(req)` buckets a request by visitor class (§56), and
 * `strip(pair)` removes PII/secrets (Appendix F) and stamps `piiStripped: true` — the ONLY way to
 * construct a persistable `RequestResponsePair`. This is a SYNCHRONOUS gate that the observer runs
 * BEFORE any persist (FR-015, NFR-005, R9); nothing un-stripped ever reaches storage. Scoping is
 * per-request, per-tenant — the gate stamps the handle's tenant and never crosses tenants.
 *
 * Stripping covers three surfaces:
 *   1. request/response header NAMES on the redaction list (Set-Cookie, Cookie, Authorization,
 *      password, secret, token, api-key, ssn, email, …) — the whole header is dropped;
 *   2. PII PATTERNS in any surviving header VALUE and in the response body (emails, SSNs, bearer/
 *      sk-/session secret tokens) — replaced with a `[REDACTED]` marker;
 *   3. nothing else — benign headers/data survive so the corpus is still learnable.
 */

import { DEFAULT_REDACTED_KEYS } from "@ever-zero/core/shadow";
import type { PrivacyGate, VisitorClassRef, RequestResponsePair } from "@ever-zero/core/shadow";

export interface PrivacyGateOptions {
  /** The tenant every classification/strip is stamped with (isolation boundary; FR-015). */
  readonly tenantId: string;
  /** Extra header/field names (case-insensitive) to redact on top of {@link DEFAULT_REDACTED_KEYS}. */
  readonly redactKeys?: readonly string[];
}

const REDACT = "[REDACTED]";

/** PII/secret VALUE patterns scrubbed from surviving header values + response bodies (Appendix F). */
const VALUE_PATTERNS: readonly RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // email
  /\b\d{3}-\d{2}-\d{4}\b/g, // US SSN
  /\bBearer\s+[A-Za-z0-9._-]+/gi, // bearer tokens
  /\bsk-[A-Za-z0-9._-]+/g, // sk-live / sk- secrets
  /\bSECRET_[A-Za-z0-9._-]+/g, // SECRET_* tokens (test fixture + common convention)
  /session=[^;\s]+/gi, // cookie session values that leaked into a body/value
];

/** Is this header/field name one we drop wholesale? Case-insensitive against the redaction set. */
function isRedactedKey(name: string, redactSet: ReadonlySet<string>): boolean {
  const lower = name.toLowerCase();
  if (redactSet.has(lower)) return true;
  // Also catch composite header names that CONTAIN a sensitive token (e.g. x-user-ssn, x-api-key).
  for (const k of redactSet) {
    if (lower.includes(k)) return true;
  }
  return false;
}

/** A regex-safe escape for a literal redaction key used to build a field-value pattern. */
function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Scrub PII/secret VALUES from a string (a surviving header value, a param value, or a response body).
 * Two layers, both ADDITIVE (a value is redacted if EITHER fires):
 *   1. the standalone PII/secret token patterns ({@link VALUE_PATTERNS}) — email, SSN, bearer, sk-, …;
 *   2. FIELD-AWARE scrubbing (Appendix F): when a sensitive field NAME from the redaction set appears
 *      as a structured property in a body/value — JSON `"password":"hunter2"` / `"password":hunter2`
 *      or a `password=hunter2` pair — its VALUE is replaced with the marker, the field name kept. A
 *      header named `password` is already dropped wholesale; this catches the same secret echoed in a
 *      response BODY, which header-name dropping cannot reach.
 */
function scrubValue(value: string, redactSet?: ReadonlySet<string>): string {
  let out = value;
  for (const re of VALUE_PATTERNS) out = out.replace(re, REDACT);
  if (redactSet) {
    for (const key of redactSet) {
      const k = escapeRegExp(key);
      // JSON property: "key" : "value"  →  "key":"[REDACTED]"
      out = out.replace(new RegExp(`("${k}"\\s*:\\s*)"[^"]*"`, "gi"), `$1"${REDACT}"`);
      // JSON property with a non-string scalar: "key" : 1234  →  "key":"[REDACTED]"
      out = out.replace(new RegExp(`("${k}"\\s*:\\s*)(?!")[^,}\\s]+`, "gi"), `$1"${REDACT}"`);
      // Form/query/cookie pair: key=value  →  key=[REDACTED]
      out = out.replace(new RegExp(`(\\b${k}=)[^;,&\\s]+`, "gi"), `$1${REDACT}`);
    }
  }
  return out;
}

/** Drop redacted header names; scrub PII patterns + sensitive field values from those that survive. */
function stripHeaders(
  headers: Record<string, string>,
  redactSet: ReadonlySet<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (isRedactedKey(name, redactSet)) continue; // drop the whole header
    out[name] = scrubValue(value, redactSet);
  }
  return out;
}

export function createPrivacyGate(opts: PrivacyGateOptions): PrivacyGate {
  if (typeof opts.tenantId !== "string" || opts.tenantId.length === 0) {
    throw new TypeError("@ever-zero/shadow: createPrivacyGate requires a non-empty tenantId (FR-015).");
  }
  const redactSet = new Set<string>(
    [...DEFAULT_REDACTED_KEYS, ...(opts.redactKeys ?? [])].map((k) => k.toLowerCase()),
  );

  return {
    classify(req: Request): VisitorClassRef {
      // A request is authenticated if it carries a session cookie or an Authorization header (§56).
      const hasCookie = req.headers.has("cookie") || req.headers.has("set-cookie");
      const hasAuth = req.headers.has("authorization") || req.headers.has("proxy-authorization");
      const authenticated = hasCookie || hasAuth;
      return {
        // The class id is coarse + non-identifying — never the raw session/user id (NFR-005).
        id: authenticated ? "authenticated" : "anonymous",
        authenticated,
        tenantId: opts.tenantId,
      };
    },

    strip(pair: Omit<RequestResponsePair, "piiStripped">): RequestResponsePair {
      // The result is stamped with THIS gate's tenant — never the inbound pair's, so a mis-scoped
      // pair cannot smuggle another tenant's id past the gate (FR-015).
      const tenantId = opts.tenantId;
      return {
        ...pair,
        tenantId,
        request: {
          ...pair.request,
          headers: stripHeaders(pair.request.headers, redactSet),
          // Params can carry PII too (e.g. ?email=) — scrub their values (token + field-aware).
          params: Object.fromEntries(
            Object.entries(pair.request.params).map(([k, v]) => [k, scrubValue(v, redactSet)]),
          ),
          visitorClass: { ...pair.request.visitorClass, tenantId },
        },
        response: {
          ...pair.response,
          // The body may echo a sensitive field (e.g. {"password":"…"}) a header drop cannot reach;
          // scrub token patterns AND sensitive field values (Appendix F).
          body: scrubValue(pair.response.body, redactSet),
        },
        // The literal-true stamp: this is now a persistable pair (FR-015, R9).
        piiStripped: true,
      };
    },
  };
}
