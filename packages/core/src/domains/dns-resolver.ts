/**
 * @ever-zero/core — the injectable DnsResolver seam + the `node:dns/promises` default (052-domains,
 * FR-013/FR-014).
 *
 * The DNS lookup the verify leg sits behind, so verification logic is testable creds-free (a fake
 * in tests) and the live resolver is swappable — the "creds-free core + env-gated edge" pattern.
 * The resolver reports ONLY what DNS says: it makes no verification decision and fabricates
 * nothing (invariant I8). An ABSENT record (NXDOMAIN / ENODATA / empty answer) is a normal
 * "not yet published" state — reported as empty/`null`, never as an error. A resolver FAULT
 * (network failure, SERVFAIL, timeout) is surfaced DISTINCTLY as a {@link DnsResolutionFault}
 * so `verify()` never records a fault as a clean `failed` verification (FR-014).
 */

import { DnsResolutionFault } from "./errors.js";

/** The injectable DNS-lookup seam (052 FR-013). Default: {@link nodeDnsResolver}; tests inject a fake. */
export interface DnsResolver {
  /**
   * Resolve TXT records at `name`. Returns the record strings (each TXT chunk joined). Empty when
   * none/NXDOMAIN — an absent record is a normal "not yet published" state, NOT an error.
   */
  resolveTxt(name: string): Promise<ReadonlyArray<string>>;
  /** Resolve the CNAME target at `name`, or `null` when none. */
  resolveCname(name: string): Promise<string | null>;
}

/** DNS error codes that mean "no such record" — a clean, normal no-answer (NOT a fault). */
const NO_RECORD_CODES = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

/** True iff `err` is a clean no-record answer rather than a resolver fault. */
function isNoRecord(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  return typeof code === "string" && NO_RECORD_CODES.has(code);
}

/**
 * The default {@link DnsResolver} over `node:dns/promises`. The module is imported LAZILY (inside
 * the methods) so constructing the resolver — e.g. binding the creds-free default provider at
 * boot — performs no I/O and loads no resolver machinery until a lookup actually runs.
 * NXDOMAIN/ENODATA → empty/`null` (a clean "not published yet"); any other resolver error →
 * {@link DnsResolutionFault} (FR-014 — never mistaken for a clean no-record).
 */
export function nodeDnsResolver(): DnsResolver {
  return {
    async resolveTxt(name: string): Promise<ReadonlyArray<string>> {
      const dns = await import("node:dns/promises");
      try {
        const chunks = await dns.resolveTxt(name);
        return chunks.map((parts) => parts.join(""));
      } catch (err) {
        if (isNoRecord(err)) return [];
        throw new DnsResolutionFault(name, err);
      }
    },
    async resolveCname(name: string): Promise<string | null> {
      const dns = await import("node:dns/promises");
      try {
        const targets = await dns.resolveCname(name);
        return targets[0] ?? null;
      } catch (err) {
        if (isNoRecord(err)) return null;
        throw new DnsResolutionFault(name, err);
      }
    },
  };
}
