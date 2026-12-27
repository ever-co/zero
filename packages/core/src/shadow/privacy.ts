/**
 * @ever-zero/core · shadow/privacy.ts — the privacy-gate contract (014-shadow-mode §56 / Appendix F).
 *
 * `PrivacyGate` — visitor-class bucketing (§56) + PII/secret stripping (Appendix F) as a HARD gate
 * that runs BEFORE anything is persisted (FR-015, NFR-005, R9). `classify(req)` returns the §56
 * `VisitorClassRef`; `strip(pair)` takes an un-stripped pair and returns one stamped
 * `piiStripped: true` — the ONLY way to construct a persistable `RequestResponsePair`, so the type
 * system enforces "no persist before the gate".
 *
 * Pure types — NO vendor dependency (Constitution Principle 8).
 */

import type { VisitorClassRef, RequestResponsePair } from "./corpus.js";

/**
 * The gate before persist. `strip` is the sole constructor of the `piiStripped: true` literal, so a
 * pair cannot be persisted until it has been through the gate (FR-015). Scoping is per-request,
 * per-tenant — the gate never merges classes across tenants (NFR-005).
 */
export interface PrivacyGate {
  /** Bucket a request by visitor class (§56). */
  classify(req: Request): VisitorClassRef;
  /** Strip PII/secrets (Appendix F); the result is the only persistable pair (FR-015, R9). */
  strip(pair: Omit<RequestResponsePair, "piiStripped">): RequestResponsePair;
}

/**
 * The default set of header/field names treated as secrets/PII and stripped before persist
 * (Appendix F). The plugin's gate uses (and may extend) this list. Exposed so a deployment can audit
 * exactly what is scrubbed. Case-insensitive matching is the plugin's responsibility.
 */
export const DEFAULT_REDACTED_KEYS: readonly string[] = [
  "set-cookie",
  "cookie",
  "authorization",
  "proxy-authorization",
  "password",
  "passwd",
  "secret",
  "token",
  "api-key",
  "apikey",
  "ssn",
  "email",
] as const;
