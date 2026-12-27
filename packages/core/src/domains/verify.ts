/**
 * @ever-zero/core — the reference challenge-verification compare (052-domains, FR-006/FR-014, NFR-002).
 *
 * A PURE compare of the issued {@link DomainVerificationChallenge} against the resolver's raw
 * records. The resolver reports what DNS says; THIS function owns the match decision — and it never
 * fabricates one: `'match'` requires the exact issued token (TXT) or target (CNAME) to actually be
 * present (Constitution Principle 5, the deploy honesty rule). A resolver FAULT
 * ({@link DnsResolutionFault}) propagates — it is NOT a `'no-match'` (FR-014).
 */

import type { DomainVerificationChallenge } from "./domain.js";
import type { DnsResolver } from "./dns-resolver.js";
import { DnsResolutionFault } from "./errors.js";

/** The verification compare outcome: the record matched, or it cleanly did not (yet). */
export type ChallengeCheckResult = "match" | "no-match";

/** Case/trailing-dot-insensitive host compare (a CNAME answer may carry a trailing dot). */
function sameHost(a: string, b: string): boolean {
  const norm = (h: string): string => h.trim().toLowerCase().replace(/\.$/, "");
  return norm(a) === norm(b);
}

/**
 * Re-check `challenge` against live (or fake) DNS. Idempotent and pollable — the intended UX is
 * publish-record-then-poll (052 NFR-008). Returns `'match'` ONLY on a real record match; `'no-match'`
 * for a clean absent/mismatching record (a normal propagation-in-progress state, safely
 * re-checkable). A resolver fault propagates as a {@link DnsResolutionFault} (any non-fault throw
 * from an injected resolver is wrapped so callers always see the typed fault) — never a clean
 * `'no-match'` (FR-014).
 */
export async function checkChallenge(
  challenge: DomainVerificationChallenge,
  resolver: DnsResolver,
): Promise<ChallengeCheckResult> {
  try {
    if (challenge.method === "dns-cname") {
      const target = await resolver.resolveCname(challenge.recordName);
      return target !== null && sameHost(target, challenge.recordValue) ? "match" : "no-match";
    }
    // dns-txt (and, switch-with-default, any future method compares as TXT until widened).
    const records = await resolver.resolveTxt(challenge.recordName);
    return records.some((r) => r.trim() === challenge.recordValue) ? "match" : "no-match";
  } catch (err) {
    if (err instanceof DnsResolutionFault) throw err;
    throw new DnsResolutionFault(challenge.recordName, err);
  }
}
