/**
 * @ever-zero/core — the Domain entity + verification challenge (052-domains).
 *
 * The vendor-free, registry-as-facts shapes the Domains surface is built on. A `Domain` is an
 * EXISTING fully-qualified domain name the user already controls; this capability proves ownership
 * (a DNS record the user publishes to THEIR OWN DNS) and records the attachment of a verified
 * domain to one or more projects. There is NO registration, NO purchase, NO transfer here —
 * verification is the only path to `verified`, and it is never fabricated (the deploy "honesty
 * rule", 052 NFR-006). The edge-attach/routing leg (k8s Ingress + CF zone writes) is OUT OF SCOPE —
 * add-existing only proves ownership.
 *
 * Grounding: design §62 (the deploy/ops verb surface — `domains` / `alias` rows), §32/§37
 * (provider tokens resolved one-per-scope), §45/§67 (registry-not-vault). Constitution Principle 1
 * (facts, never code — a domain NAME + STATUS is metadata), 5 (no hallucinated facts — never claim
 * verified without a real DNS match), 8 (swappable provider), 9 (secrets by name; least privilege),
 * 10 (attachment lands as a reviewable Git diff). Spec 052 FR-001..FR-007, FR-010..FR-013,
 * NFR-001/NFR-002/NFR-006. Vendored from docs/specs/052-domains/contracts/domain.ts (spec contracts
 * are vendored, never imported from docs/specs — CLAUDE.md Known Gotchas).
 */

/**
 * How ownership is proven. Both methods are a record the user publishes to THEIR OWN DNS:
 *  - `dns-txt`   — publish a TXT record at a challenge sub-name carrying a one-time token.
 *  - `dns-cname` — publish a CNAME at the challenge name pointing at an Ever Zero-provided target.
 * MAY be widened later (e.g. an HTTP file challenge) additively; callers MUST NOT assume the set is
 * exhaustive beyond switch-with-default. Default when the caller omits `method`: `dns-txt`
 * (apex-safe, no CNAME-flattening caveat — the shipped provisional default of the FR-002
 * clarification, routed to Governance).
 */
export type DomainVerificationMethod = "dns-txt" | "dns-cname";

/**
 * The lifecycle of an ownership claim. This is the verification status ONLY — deliberately distinct
 * from any deployment-lifecycle status (`queued|building|ready|…`) and from the deploy URL-knowledge
 * state (`provisioned|pending`) — 052 NFR-010. Transitions:
 *   pending ──verify()──▶ verifying ──(DNS match)──▶ verified
 *                                   └─(no match)───▶ failed ──verify()──▶ verifying …
 * `verified` is sticky for attachment purposes but a later `verify()` MAY re-confirm it; an
 * implementation MUST NOT silently downgrade `verified` to `failed` without a fresh, real check.
 */
export type DomainVerificationStatus = "pending" | "verifying" | "verified" | "failed";

/**
 * The DNS record the user must publish to prove ownership. Surfaced verbatim by the UI (the
 * ever-048 `key-value`, masked-capable kind) and `0 domains add` so the user can copy it into their
 * DNS. The provider mints the token; it MUST be unguessable (≥128 bits of entropy) and scoped to
 * this domain claim.
 */
export interface DomainVerificationChallenge {
  /** Which method this challenge realizes (mirrors the issued `Domain.challenge.method`). */
  readonly method: DomainVerificationMethod;
  /**
   * The DNS record NAME to create — e.g. `_ever-challenge.example.com`. Normalized lowercase,
   * fully-qualified (no trailing dot is required of the user).
   */
  readonly recordName: string;
  /**
   * The record VALUE to publish — the opaque challenge token (TXT) or the CNAME target host. It is
   * NOT a secret (it proves nothing without control of the zone) and so MAY be shown in the UI and
   * written to a reviewable Git diff; it is still NOT a credential (Principle 9).
   */
  readonly recordValue: string;
}

/**
 * An EXISTING domain the workspace is tracking. The canonical entity for 052-domains. It carries a
 * NAME + verification STATUS + the challenge to publish + which projects it is attached to — all
 * metadata/pointers, never project content (registry-not-vault).
 *
 * INVARIANTS (covered by contract tests):
 *  I1. `name` is always the normalized form (lowercase, punycode); two inputs that normalize equal
 *      resolve to the SAME `Domain` (one row), never two.
 *  I2. `status === 'verified'` IFF `verifiedAt` is set.
 *  I3. `attachedProjectIds` is non-empty ONLY when `status === 'verified'` (attach gated on verify).
 *  I4. `challenge.recordValue` carries ≥128 bits of entropy for `dns-txt`.
 *  I5. The status set is exactly {pending, verifying, verified, failed} — no deployment-lifecycle
 *      status ever appears here (verification ≠ deployment).
 *  I6. No member of `Domain` ever carries a credential/secret value (Principle 9).
 */
export interface Domain {
  /** Stable identifier for this domain claim (distinct from `name`; survives re-verification). */
  readonly id: string;
  /**
   * The FQDN, NORMALIZED to lowercase (and IDN → punycode `xn--` form). UNIQUE within its owning
   * scope (the workspace — the shipped provisional default of the ownership-scope clarification,
   * routed to Governance; the `attachedProjectIds` fan-out is the seam if a project-scoped ruling
   * lands).
   */
  readonly name: string;
  /** The current verification status (see {@link DomainVerificationStatus}). */
  readonly status: DomainVerificationStatus;
  /** The DNS record the user must publish to prove ownership (always present once `add`ed). */
  readonly challenge: DomainVerificationChallenge;
  /** ISO-8601 timestamp ownership was first proven; absent until `status === 'verified'`. */
  readonly verifiedAt?: string;
  /**
   * Project ids this verified domain is attached to. MAY be empty (verified but unattached). A
   * domain MUST be `verified` before any id appears here (attach is gated on verification, FR-004);
   * many projects per domain are allowed (FR-011 — fan-out, the shipped provisional default).
   */
  readonly attachedProjectIds: ReadonlyArray<string>;
  /** ISO-8601 creation timestamp. */
  readonly createdAt: string;
  /** ISO-8601 last-update timestamp (status change, attach/detach). */
  readonly updatedAt: string;
}

/** Options accepted when beginning to track an existing domain. */
export interface DomainAddOptions {
  /** Verification method to use; defaults to `dns-txt` when omitted (FR-002). */
  readonly method?: DomainVerificationMethod;
}
