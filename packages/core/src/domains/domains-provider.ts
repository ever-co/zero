/**
 * @ever-zero/core — the DomainsProvider capability seam (052-domains).
 *
 * The missing capability the `0 domains` / `0 alias` verbs delegate to: a swappable
 * `DomainsProvider` selected by `DomainsProviderRef` (token id {@link DOMAINS_PROVIDER_TOKEN_ID} =
 * `ever.domains`, minted in @ever-zero/plugin), ORTHOGONAL to `DeployTarget` (host-packaging) — domain
 * ownership and host-packaging are kept separate exactly as the codebase separates ship
 * (`DeployTarget`) from ops (`DeployTargetOps`).
 *
 * Scope is ADD + VERIFY + ATTACH only — NO register/purchase/transfer method exists on the
 * interface (052 FR-017 — add-existing-only BY CONSTRUCTION). The provider proves the user ALREADY
 * controls a domain; it never acquires one. `attach` is a METADATA write only — the edge-attach/
 * routing leg (k8s Ingress + CF zone writes) is out of scope.
 *
 * A creds-free DEFAULT impl ({@link createLocalDomainsProvider} in ./local-provider.ts — an
 * in-memory/local-file `Domain` store over `nodeDnsResolver()`) is bound as
 * `provides[DomainsProviderRef]` from `@ever-zero/plugin-ui` (FR-018), so `add`/`verify`/`attach` and
 * the Domains page work with ZERO cloud credentials — its `verify` stays gated on a REAL DNS match
 * (creds-free ≠ fabricated, FR-006/NFR-002). The typed not-provisioned path is reserved ONLY for
 * an explicitly-configured-but-missing LIVE provider, never the default.
 *
 * Grounding: design §62, §32/§37 (one impl wins per scope, resolved once at boot), §45/§67
 * (registry-not-vault). Constitution Principles 5/8/9/10. Spec 052 FR-003..FR-009, FR-013,
 * NFR-002/NFR-003/NFR-006. Vendored from docs/specs/052-domains/contracts/domains-provider.ts.
 */

import type { Domain, DomainAddOptions, DomainVerificationMethod } from "./domain.js";
import type { DnsResolver } from "./dns-resolver.js";

/**
 * Begin tracking an existing domain, list/verify/attach it. EXACTLY ONE implementation wins per
 * resolution scope (a workspace/environment), resolved through `DomainsProviderRef` once at boot
 * (FR-015 — never re-resolved on the verify/attach path). Every method is async and creds-free in
 * its pure logic — the only host access is DNS, behind {@link DnsResolver} (052 NFR-005).
 */
export interface DomainsProvider {
  /**
   * Begin tracking an EXISTING domain. Normalizes the FQDN, mints the verification challenge, and
   * persists the domain as `status: 'pending'` with that challenge. Returns the `Domain` so the
   * caller can surface the DNS record to publish. This is NOT a purchase — no acquisition, no
   * billing, no registrar call. Re-adding an already-tracked (case-different) name is IDEMPOTENT —
   * the existing claim is returned, never a second row (FR-001/FR-003).
   */
  add(name: string, opts?: DomainAddOptions): Promise<Domain>;

  /** List the tracked domains (with status) for the active scope. MAY be empty. (FR-005.) */
  list(): Promise<ReadonlyArray<Domain>>;

  /**
   * Re-check the DNS record for `name`. Idempotent and POLLABLE — the intended UX is
   * publish-record-then-poll. On a real DNS match it flips the domain to `verified` (+ sets
   * `verifiedAt`); on a clean no-match it sets `failed` (safely re-checkable). It NEVER fabricates
   * success (Principle 5, NFR-006), and a resolver FAULT propagates as a `DnsResolutionFault`
   * rather than recording a clean `failed` (FR-006/FR-014).
   */
  verify(name: string): Promise<Domain>;

  /**
   * Attach a VERIFIED domain to one or more projects. METADATA WRITE ONLY — records the attachment
   * (and, where a registry mirror is wired, mirrors verified NAMES into each project's registry
   * entry as a reviewable Git diff — FR-008, Principle 10); it does NOT touch any edge/router.
   * Rejects with a typed `DomainOperationError` (`reason: 'not-verified'`) when the domain is not
   * `verified`. Attaching an already-attached id is idempotent; many projects per domain are
   * allowed (FR-004, FR-011).
   */
  attach(name: string, projectIds: ReadonlyArray<string>): Promise<Domain>;

  /** Detach a domain from one or more projects (metadata write only). Idempotent. (FR-007.) */
  detach(name: string, projectIds: ReadonlyArray<string>): Promise<Domain>;

  /**
   * Stop tracking a domain entirely. Rejects (`reason: 'still-attached'`) while the domain is
   * still attached to any project — removal must not orphan a registry entry (FR-007). Removes the
   * metadata only; the user's DNS records are theirs to clean up.
   */
  remove(name: string): Promise<void>;
}

/** Options threaded to a `DomainsProvider` at construction (the resolver is injectable). */
export interface DomainsProviderOptions {
  /** The DNS resolver to use; defaults to a `node:dns/promises` binding when omitted (FR-013). */
  readonly dnsResolver?: DnsResolver;
  /** Default verification method when `add` omits one. Defaults to `'dns-txt'` (FR-002). */
  readonly defaultMethod?: DomainVerificationMethod;
}

/**
 * The OPTIONAL attach/detach mirroring seam (052 FR-008, NFR-007): a host wires this so a verified
 * NAME lands in each project's registry entry (`deploy.domains`) as a reviewable Git diff — names
 * only, never the challenge/status/token (registry-not-vault, NFR-001). Absent ⇒ the provider
 * records the attachment in its own store only. Hooks run AFTER the store update; a hook failure
 * propagates so the caller sees the mirror did not land (honesty over silent divergence).
 */
export interface DomainAttachmentMirror {
  /** Mirror `domain.name` into each listed project's registry `deploy.domains` (additive union). */
  onAttach?(domain: Domain, projectIds: ReadonlyArray<string>): void | Promise<void>;
  /** Remove `domain.name` from each listed project's registry `deploy.domains`. */
  onDetach?(domain: Domain, projectIds: ReadonlyArray<string>): void | Promise<void>;
}

/**
 * The fixed token id for `DomainsProviderRef` (so manifests/tests reference one constant). The
 * phantom-typed ref itself is minted in @ever-zero/plugin:
 * `export const DomainsProviderRef = defineToken<DomainsProvider>('ever.domains')` (FR-015).
 */
export const DOMAINS_PROVIDER_TOKEN_ID = "ever.domains" as const;
