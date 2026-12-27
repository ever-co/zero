/**
 * Contract: registry-domains (additive widening of ProjectRegistryEntry.deploy)
 * Feature: 052-domains (Domains — add EXISTING domains, verify ownership, attach to projects)
 *
 * The ADDITIVE registry-shape change this feature needs. Today a project registry entry carries at
 * most ONE optional domain STRING (`deploy.domain?: string` in
 * packages/plugins/ui/src/workspace/model.ts:76, validated by registry-schema.ts:280 via
 * `parseOptionalStringObject(input['deploy'], ['target','domain'], …)`), with NO status, NO
 * verification, NO multiplicity. This contract WIDENS that to ALSO accept `deploy.domains?:
 * string[]` (the list of VERIFIED domain names attached to the project) WITHOUT removing the legacy
 * single `domain?` string — improve-never-remove (Constitution project rule; CLAUDE.md).
 *
 * The list holds only NAMES (verified FQDNs), never the verification challenge/status — those live
 * in the `Domain` entity (./domain.ts), persisted by the `DomainsProvider`. The registry entry is a
 * facts-not-content pointer (Principle 1): a verified-domain NAME attached to a project is metadata,
 * exactly like the existing `deploy.target` token.
 *
 * Grounding: design §45/§67 (registry-not-vault), §62 (deploy/domains surface). Constitution
 * Principle 1 (declarative YAML facts, never code), 8 (swappable), 10 (the attach lands as a
 * reviewable Git diff). Spec FR-008, FR-012, NFR-001/NFR-004. The design.
 *
 * Self-contained / vendorable: imports nothing. An impl reconciles these shapes into
 * `ui/src/workspace/model.ts` + `registry-schema.ts` (and the hosted platform's registry writer
 * `ProjectEntryFacts.renderDeploy`, which today omits domain entirely).
 */

/**
 * The WIDENED `deploy` block on a project registry entry. Both fields are optional and additive:
 *  - `target` — unchanged (a DeployTarget token, e.g. "node" | "kubernetes").
 *  - `domain` — UNCHANGED legacy single-string field. NOT removed. Readers MUST keep honoring it.
 *  - `domains` — NEW. The list of VERIFIED domain names attached to this project. Each entry is a
 *    normalized FQDN that has reached `status: 'verified'` in the `Domain` entity. Order is not
 *    significant; entries MUST be unique.
 *
 * Reconciliation rule (FR-012, FR-021): when BOTH `domain` (legacy) and `domains` (new) are present,
 * a reader MUST treat the de-duplicated union as the project's attached set — this is BINDING via the
 * `attachedDomainsOf` helper below (NORMATIVE, not a clarification). A legacy single-domain entry is
 * ALWAYS counted and never lost (a test asserts it survives). Platform 032's read-merge MUST likewise
 * preserve a pre-existing `deploy.domain` (the hosted platform's registry writer previously dropped it; this union is the regression guard).
 * Only the WRITER policy is open: a writer SHOULD migrate the legacy `domain` into `domains` (and MAY
 * drop the now-redundant `domain`), but MUST NOT silently lose the legacy value.
 * [NEEDS CLARIFICATION — FR-012: whether a writer migrates-and-drops the legacy `domain`, or keeps
 *  both for back-compat. Shipped default: KEEP both, migrate opportunistically on the next write of
 *  that entry. Routed to Governance — the UNION itself is settled (FR-021), only the writer policy.]
 */
export interface ProjectDeployBlock {
  /** A DeployTarget token (unchanged). */
  readonly target?: string;
  /**
   * LEGACY single attached domain (unchanged, NOT removed — improve-never-remove). Treated as a
   * member of the union with `domains` on read.
   */
  readonly domain?: string;
  /**
   * NEW: verified domain NAMES attached to this project (additive). Names only — status/challenge
   * live in the `Domain` entity, never in the registry (registry-not-vault). MUST be unique,
   * normalized FQDNs. (FR-008.)
   */
  readonly domains?: ReadonlyArray<string>;
}

/**
 * The accepted-key set for the `deploy` block, for the validator. Extends the existing
 * `['target','domain']` allow-list (registry-schema.ts:280) WITH `'domains'`. A strict object
 * schema still rejects any OTHER key (registry-not-vault — a stray `content` key is rejected).
 */
export const PROJECT_DEPLOY_KEYS = ['target', 'domain', 'domains'] as const;

/**
 * Compute the de-duplicated union of the legacy single `domain` and the new `domains` list — the
 * canonical, BINDING "attached domains" view of a project entry (FR-012, FR-021). This union is
 * NORMATIVE: a legacy single-domain entry is always included and never lost (the guarantee that
 * prevents the hosted platform registry writer drop-regression). Pure,
 * dependency-free; an impl vendors this helper. Names are compared after normalization (caller passes
 * a `normalize` fn or the impl supplies the shared one). A contract test MUST assert that a
 * legacy-only `deploy.domain` entry survives the union.
 */
export type AttachedDomainsOf = (deploy: ProjectDeployBlock | undefined) => ReadonlyArray<string>;

// INVARIANTS (covered by contract tests):
// I1. The legacy `deploy.domain?: string` remains a valid, honored field — an entry with only the
//     legacy field still round-trips and its domain still counts as attached (no public-API break).
// I2. `deploy.domains` accepts a string[] of unique normalized FQDNs; a duplicate or a non-FQDN is a
//     validation issue, not a silent drop.
// I3. A `deploy` block with any key outside PROJECT_DEPLOY_KEYS is REJECTED (registry-not-vault —
//     no `content`/secret keys; strict object).
// I4. `domains` carries NAMES ONLY — no status/challenge/token field ever appears in the registry
//     entry (those live in the Domain entity); a registry entry never holds a credential (Principle 9).
// I5. The union of (legacy `domain` ∪ `domains`) is de-duplicated by normalized name (FR-012/FR-021);
//     the legacy value is never lost — a legacy-ONLY `deploy.domain` entry survives the union (BINDING,
//     asserted by a test), not merely when both fields are present.
