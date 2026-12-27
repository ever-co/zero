/**
 * @ever-zero/core — typed errors for the Domains capability (052-domains).
 *
 * Two DISTINCT failure families, kept apart on purpose:
 *  - {@link DomainOperationError} — a typed OPERATION rejection (`invalid-name`, `not-verified`,
 *    `unknown-domain`, `still-attached`) so callers branch on the case distinctly (052 FR-004,
 *    FR-016; the deploy honesty/typed-error convention).
 *  - {@link DnsResolutionFault} — the resolver itself FAILED (network error / SERVFAIL), which is
 *    NOT a clean "no record" verification outcome. A fault must never be reported as a clean
 *    `failed` verification (052 FR-014) — verify() rethrows it and leaves the domain untouched.
 */

/** Why a domain operation was rejected. Widen additively if needed (052 contract). */
export type DomainOperationReason =
  | "not-verified"
  | "unknown-domain"
  | "still-attached"
  | "invalid-name";

/**
 * Thrown by `add` (invalid name), `attach` (not verified / unknown), `detach`/`verify` (unknown),
 * and `remove` (still attached). A typed error so callers branch on `reason` distinctly from a
 * generic failure (052 FR-004/FR-007/FR-016).
 */
export class DomainOperationError extends Error {
  readonly reason: DomainOperationReason;
  /** The (raw or normalized) domain name the operation targeted. */
  readonly domainName: string;
  constructor(reason: DomainOperationReason, domainName: string, message: string) {
    super(message);
    this.name = "DomainOperationError";
    this.reason = reason;
    this.domainName = domainName;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * The DNS resolver itself errored (network failure / SERVFAIL / timeout) — DISTINCT from a clean
 * no-record answer (NXDOMAIN/empty, which is a normal "not yet published" state). `verify()` MUST
 * surface this fault (rethrow) rather than record a clean `failed` verification (052 FR-014):
 * reporting a fault as `failed` would be a false negative.
 */
export class DnsResolutionFault extends Error {
  readonly recordName: string;
  override readonly cause?: unknown;
  constructor(recordName: string, cause?: unknown) {
    super(
      `DNS resolution fault while looking up "${recordName}" — the resolver errored (this is NOT a ` +
        `clean no-record answer; re-check connectivity and retry).`,
    );
    this.name = "DnsResolutionFault";
    this.recordName = recordName;
    this.cause = cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** True iff `err` is a {@link DnsResolutionFault} (cross-realm-safe structural check). */
export function isDnsResolutionFault(err: unknown): err is DnsResolutionFault {
  return (
    err instanceof DnsResolutionFault ||
    (typeof err === "object" && err !== null && (err as Error).name === "DnsResolutionFault")
  );
}
