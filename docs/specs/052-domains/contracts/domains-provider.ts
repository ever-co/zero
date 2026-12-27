/**
 * Contract: DomainsProvider + DomainsProviderRef + DnsResolver (the domain-management capability seam)
 * Feature: 052-domains (Domains — add EXISTING domains, verify ownership, attach to projects)
 *
 * The missing capability the `0 domains` / `0 alias` verbs delegate to. Today those verbs resolve
 * `DeployTargetOps` (apps/cli/src/ops/contracts.ts) which NO first-party plugin provides, so every
 * call throws `DeployTargetNotProvisionedError`. This contract supplies
 * the real, swappable seam: a `DomainsProvider` selected by `DomainsProviderRef`, ORTHOGONAL to
 * `DeployTarget` (host-packaging) — domain ownership and host-packaging are kept separate exactly as
 * the codebase already separates ship (`DeployTarget`) from ops (`DeployTargetOps`).
 *
 * Scope is ADD + VERIFY + ATTACH only — NO register/purchase/transfer. The provider proves the user
 * ALREADY controls a domain; it never acquires one. The edge-attach/routing leg (k8s Ingress + CF
 * zone writes) is OUT OF SCOPE (attach here is a metadata write only).
 *
 * A creds-free DEFAULT impl (an in-memory `Domain` store over `nodeDnsResolver()`) is bound as
 * `provides[DomainsProviderRef]` from `@ever-zero/plugin-ui` (FR-018), so a single project's
 * `add`/`verify`/`attach` and the Domains page work with ZERO cloud credentials — its `verify` stays
 * gated on a real DNS match (creds-free is NOT fabricated, FR-006/NFR-002). The typed not-provisioned
 * path is reserved ONLY for an EXPLICITLY-configured-but-missing LIVE provider, never the default.
 *
 * Grounding: design §62 (the `domains`/`alias` verb rows), §32/§37 (`providerRef`/`defineToken`,
 * one impl wins per scope, resolved once at boot), §45/§67 (registry-not-vault). Constitution
 * Principle 5 (never fabricate verified), 8 (swappable provider behind a typed interface), 9
 * (least-privilege; the DNS lookup is the only host access this provider needs), 10 (attach lands
 * as a reviewable Git diff). Spec FR-003..FR-009, FR-013, NFR-002/NFR-003/NFR-006.
 *
 * Self-contained / vendorable: imports nothing — the `Domain` shapes below are re-declared minimally
 * via a structural re-import comment; an implementation imports the real `./domain.ts` types. (Kept
 * as a type-only import path so this file stays a standalone spec; the runtime impl vendors both.)
 */

import type { Domain, DomainAddOptions, DomainVerificationMethod } from './domain.js';

/**
 * Begin tracking an existing domain, list/verify/attach it. EXACTLY ONE implementation wins per
 * resolution scope (a workspace/environment), resolved through `DomainsProviderRef`. Every method
 * is async and creds-free in its pure logic — the only host access is DNS, behind `DnsResolver`.
 *
 * The provider MUST be additive over the existing verb surface: backing `0 domains`/`0 alias` it
 * either (a) is adapted behind a real `DeployTargetOps` whose `domains()` return is WIDENED from
 * `readonly string[]` to `readonly Domain[]` (see `DomainsOpsExtension` below), or (b) is resolved
 * directly by re-routed verbs. Either way the existing `0 domains`/`0 alias` commands are NOT
 * re-added — they are BACKED (don't re-add").
 */
export interface DomainsProvider {
  /**
   * Begin tracking an EXISTING domain. Normalizes the FQDN, mints the verification challenge, and
   * persists the domain as `status: 'pending'` with that challenge. Returns the `Domain` so the
   * caller can surface the DNS record to publish. This is NOT a purchase — there is no acquisition,
   * no billing, no registrar call. Re-adding an already-tracked domain MUST be idempotent (returns
   * the existing claim, NOT a second row). (FR-003.)
   */
  add(name: string, opts?: DomainAddOptions): Promise<Domain>;

  /** List the tracked domains (with status) for the active scope. MAY be empty. (FR-005.) */
  list(): Promise<ReadonlyArray<Domain>>;

  /**
   * Re-check the DNS record for `name`. Idempotent and POLLABLE — calling it repeatedly is safe and
   * is the intended UX (the user publishes the record, then re-checks). On a real DNS match it flips
   * the domain to `verified` (+ sets `verifiedAt`); on no-match it sets `failed`. It MUST NEVER
   * fabricate success — a `verified` result REQUIRES a real resolver match (Principle 5, NFR-006).
   * While a check is in flight the status MAY be reported `verifying`. (FR-006.)
   */
  verify(name: string): Promise<Domain>;

  /**
   * Attach a VERIFIED domain to one or more projects. METADATA WRITE ONLY — it records the
   * attachment (and mirrors verified names into each project's registry entry as a reviewable Git
   * diff, Principle 10); it does NOT touch any edge/router (that is the out-of-scope routing leg).
   * MUST reject (typed `DomainNotVerifiedError`) when the domain is not `verified`. Attaching an
   * already-attached id is idempotent. Many projects per domain are allowed. (FR-004, FR-011.)
   */
  attach(name: string, projectIds: ReadonlyArray<string>): Promise<Domain>;

  /** Detach a domain from one or more projects (metadata write only). Idempotent. (FR-007.) */
  detach(name: string, projectIds: ReadonlyArray<string>): Promise<Domain>;

  /**
   * Stop tracking a domain entirely. MUST detach it from all projects first (or reject if the
   * caller has not). Removes the metadata only; the user's DNS records are theirs to clean up.
   * (FR-007.)
   */
  remove(name: string): Promise<void>;
}

/**
 * The DNS-lookup seam the verify leg sits behind, so verification logic is testable creds-free and
 * the live resolver is swappable — mirroring the codebase's "creds-free core + env-gated edge"
 * pattern (every deploy target gates its live host behind a `*_DEPLOY_URL` env; / FR-013, FR-014). Default binding is `node:dns/promises`; tests inject a fake.
 *
 * It returns the RAW records found — the provider compares them to the issued challenge. The
 * resolver MUST NOT itself decide verification (no fabrication path); it only reports what DNS says.
 */
export interface DnsResolver {
  /** Resolve TXT records at `name`. Returns the record strings (each TXT chunk joined). Empty when
   *  none/NXDOMAIN — an absent record is a normal "not yet published" state, NOT an error. */
  resolveTxt(name: string): Promise<ReadonlyArray<string>>;
  /** Resolve the CNAME target at `name`, or `null` when none. */
  resolveCname(name: string): Promise<string | null>;
}

/** Options threaded to a `DomainsProvider` at construction (the resolver is injectable). */
export interface DomainsProviderOptions {
  /** The DNS resolver to use; defaults to a `node:dns/promises` binding when omitted. */
  readonly dnsResolver?: DnsResolver;
  /** Default verification method when `add` omits one. Defaults to `'dns-txt'` (FR-002). */
  readonly defaultMethod?: DomainVerificationMethod;
}

/**
 * Thrown by `attach` when the target domain is not yet `verified`. A typed error so callers branch
 * on the unverified case distinctly from a generic failure (cf. the deploy honesty/typed-error
 * pattern). The `reason` is fixed for now; widen additively if needed.
 */
export interface DomainOperationError {
  readonly reason: 'not-verified' | 'unknown-domain' | 'still-attached' | 'invalid-name';
  readonly name: string;
  readonly message: string;
}

/**
 * The capability token. EXACTLY ONE `DomainsProvider` wins per resolution scope, resolved once at
 * boot by the kernel (Principle 8/9). Provider refs end in `Ref` (repo naming rule).
 *
 * As a vendorable spec this declares the token id + phantom type only; the concrete `providerRef`
 * machinery lives in `@ever-zero/plugin` (`defineToken<DomainsProvider>('ever.domains')`). An impl wires:
 *   export const DomainsProviderRef = defineToken<DomainsProvider>('ever.domains');
 * Token id MUST be `ever.domains` (the agreed contract id so the 12 specs interlock).
 *
 * A creds-free DEFAULT impl is bound as `provides[DomainsProviderRef]` from `@ever-zero/plugin-ui` (FR-018)
 * so the ref is resolvable with no credentials. The ever-048 Domains `DashboardPage` resolves THIS ref
 * through 048's `PageContext.resolve(DomainsProviderRef)` / `PageDataResolver` seam (a page resolves
 * its OWN provider, not `ctx.data`), degrading to `table.emptyText` on an unbound/ungranted ref (FR-020,
 * 048 FR-032).
 */
export declare const DomainsProviderRef: unique symbol;

/** The fixed token id string for `DomainsProviderRef` (so manifests/tests reference one constant). */
export const DOMAINS_PROVIDER_TOKEN_ID = 'ever.domains' as const;

/**
 * The ADDITIVE widening of the existing CLI ops surface (apps/cli/src/ops/contracts.ts
 * `DeployTargetOps`). Improve-never-remove: the existing `domains(action, domain?)` returns
 * `readonly string[]`; this extension keeps that signature callable but offers a richer,
 * status-bearing return so the verbs can show verification status. An impl MAY back the existing
 * verbs by adapting a `DomainsProvider` to this shape — it does NOT replace `DeployTargetOps`.
 */
export interface DomainsOpsExtension {
  /**
   * The status-bearing analogue of `DeployTargetOps.domains`, covering the full user-facing verb
   * surface (quickstart §1–§7, scenarios 3–6):
   *   - `'ls'`     — lists (returns the tracked domains with status).
   *   - `'add'`    — begins tracking (returns the new claim, single-element array).
   *   - `'rm'`     — removes (returns the remaining list).
   *   - `'verify'` — re-checks the DNS challenge via the `DnsResolver` (returns the re-checked claim).
   *   - `'attach'` — attaches a verified domain to a project (returns the updated claim).
   *   - `'detach'` — detaches a domain from a project (returns the updated claim).
   * The first three back the legacy `0 domains <ls|add|rm>` shape (and `0 alias`); the last three
   * are the additive verbs (`0 domains <verify|attach|detach>`). Each routes 1:1 to the matching
   * `DomainsProvider` method (`list`/`add`/`remove`/`verify`/`attach`/`detach`) — the ops surface is
   * a thin status-bearing facade over the provider, never a second source of truth.
   * Returning `Domain[]` (vs bare `string[]`) is the additive widening (* "widen `DeployTargetOps.domains` return … to a `Domain[]` with status").
   *
   * The optional `projectIds` third parameter carries the `attach`/`detach` fan-out targets (FR-011);
   * the optional `opts` fourth parameter carries the `add` verification-method selection (FR-002 —
   * `--method dns-txt|dns-cname`) through to `provider.add`. Both are ignored by the actions they do
   * not apply to. This matches the shipped vendored copy byte-for-byte
   * (`apps/cli/src/ops/contracts.ts` `DomainsOpsExtension`).
   */
  domains(
    action: 'ls' | 'add' | 'rm' | 'verify' | 'attach' | 'detach',
    domain?: string,
    projectIds?: readonly string[],
    opts?: DomainAddOptions,
  ): Promise<ReadonlyArray<Domain>>;
}

// INVARIANTS (covered by contract tests):
// I1. `add` is idempotent on a normalized name — a second `add` of the same domain returns the
//     existing claim (same `id`), never a duplicate row.
// I2. `verify` NEVER returns `verified` without a real `DnsResolver` match of the issued challenge
//     (Principle 5, NFR-006); a fake/empty resolver yields `failed`, not `verified`.
// I3. `verify` is idempotent and pollable — repeated calls converge and have no side effect beyond
//     the status/`verifiedAt` update; calling it on an already-`verified` domain re-confirms safely.
// I4. `attach` rejects with `DomainOperationError.reason === 'not-verified'` when the domain's
//     status is not `verified`; a verified domain attaches to MANY projects (fan-out allowed, I-FR-011).
// I5. `attach`/`detach` are metadata-only — no edge/router/zone write occurs (the routing leg is out
//     of scope); the only side effect is the persisted attachment + the reviewable registry Git diff.
// I6. The provider exposes NO register/purchase/transfer method — add-existing-only by construction.
// I7. Exactly one `DomainsProvider` resolves per scope via `DomainsProviderRef` (id `ever.domains`);
//     resolution happens once at boot, never on the request/verify path.
// I8. `DnsResolver` performs lookups ONLY; it makes no verification decision and fabricates nothing —
//     an absent record is reported as empty, not as an error and not as a match.
// I9. A creds-free DEFAULT `DomainsProvider` is bound as `provides[DomainsProviderRef]` (FR-018) so
//     `add`/`verify`/`attach` and the page work with ZERO credentials; the typed not-provisioned path
//     fires ONLY for an explicitly-configured-but-missing LIVE provider, never for the default. The
//     default's `verify` is still gated on a real DNS match (I2 holds for the default too).
// I10. The ever-048 Domains page resolves THIS provider via `ctx.resolve(DomainsProviderRef)` /
//     `PageDataResolver` (NOT `ctx.data`); an unbound/ungranted ref yields the page's honest empty
//     state (`table.emptyText`), never a hard "not provisioned" error (FR-020, 048 FR-032).
