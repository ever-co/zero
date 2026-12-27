/**
 * @ever-zero/core — domain-name normalization (052-domains, FR-001/FR-016).
 *
 * Every domain name is normalized to a canonical FQDN (lowercase, IDN → punycode via WHATWG
 * `domainToASCII`) BEFORE storage or comparison, so two inputs that normalize equal resolve to
 * exactly ONE `Domain` row (FR-001, invariant I1). Invalid inputs — a non-FQDN, an IP literal, a
 * wildcard (`*.example.com` — the shipped provisional default REJECTS wildcards, routed to
 * Governance), or a malformed/over-long name — are rejected with a typed `invalid-name`
 * {@link DomainOperationError}, distinct from a verification failure (FR-016).
 *
 * Uses only `node:url` (a Node builtin — @ever-zero/core stays vendor-free).
 */

import { domainToASCII } from "node:url";
import { DomainOperationError } from "./errors.js";

/** A dotted-quad IPv4 literal (an IP is an address, not a domain — rejected, FR-016). */
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** One post-punycode DNS label: alphanumeric + hyphen, no leading/trailing hyphen, 1–63 chars. */
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Build the typed rejection for an invalid name. */
function invalid(raw: string, why: string): DomainOperationError {
  return new DomainOperationError(
    "invalid-name",
    raw,
    `"${raw}" is not a valid domain name: ${why}`,
  );
}

/**
 * Normalize `input` to the canonical FQDN form (lowercase, punycode) or throw a typed
 * `invalid-name` {@link DomainOperationError}. Idempotent: normalizing an already-normalized name
 * returns it unchanged.
 *
 * Rejected distinctly (FR-016 + Edge Cases): empty/blank input, a wildcard (`*.…`), an IPv4/IPv6
 * literal, a single-label name (no dot — a domain claim needs at least `example.com`), a malformed
 * IDN, an over-long name (>253 chars) or label (>63 chars), and any label with a bad character or
 * edge hyphen.
 */
export function normalizeDomainName(input: string): string {
  const raw = String(input ?? "");
  let name = raw.trim().toLowerCase();
  if (name.endsWith(".")) name = name.slice(0, -1); // a single trailing dot is FQDN punctuation
  if (name.length === 0) throw invalid(raw, "it is empty");
  if (name.includes("*")) throw invalid(raw, "wildcard domains are not accepted (apex/subdomain FQDNs only)");
  if (name.includes(":") || (name.startsWith("[") && name.endsWith("]"))) {
    throw invalid(raw, "an IPv6 literal is an address, not a domain");
  }
  if (IPV4_RE.test(name)) throw invalid(raw, "an IPv4 literal is an address, not a domain");
  if (name.includes("/") || name.includes("?") || name.includes("#") || name.includes("@")) {
    throw invalid(raw, "it looks like a URL — pass the bare domain name");
  }

  // IDN → punycode (WHATWG). Returns "" for anything the URL Standard cannot map to ASCII.
  const ascii = domainToASCII(name);
  if (ascii === "") throw invalid(raw, "it is not a mappable internationalized/ASCII domain name");

  if (ascii.length > 253) throw invalid(raw, "it exceeds the 253-character FQDN limit");
  const labels = ascii.split(".");
  if (labels.length < 2) throw invalid(raw, "a domain claim needs at least two labels (e.g. example.com)");
  for (const label of labels) {
    if (!LABEL_RE.test(label)) {
      throw invalid(raw, `label "${label}" is malformed (1–63 alphanumeric/hyphen chars, no edge hyphen)`);
    }
  }
  return ascii;
}

/** True iff `input` normalizes cleanly (a non-throwing probe for validators). */
export function isValidDomainName(input: string): boolean {
  try {
    normalizeDomainName(input);
    return true;
  } catch {
    return false;
  }
}
