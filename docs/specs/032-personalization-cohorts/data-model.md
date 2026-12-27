# Data Model — Login personalization via cohorts

**Feature**: `032-personalization-cohorts` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the personalization/cohort domain objects from §56 (visitor classes,
"a login can set the class"), §10 (the `cacheKey`, Listing 3; shared-vs-per-user), §55 (the
request lifecycle), §37/§72.7 (the `AuthProvider` session contract), and §12.1 (the cheap/client
tier). Types are illustrative TypeScript — the authoritative contracts live in `./contracts/`.
Every field traces to a design-doc section or a spec requirement; nothing is invented.

> **AS SHIPPED.** These types live in `@ever-zero/runtime` (NOT `@ever-zero/core`):
> `VisitorClass`/`Audience`/`CacheKey`/`CacheNamespace`/`Intent` in `packages/runtime/src/types.ts`;
> `ProfileClaims`/`OneTapRoleAnswer`/`CohortSignals`/`CohortPolicy`/`AuthSession`/`RenderRouting` in
> `packages/runtime/src/personalization/contracts.ts`. The shapes below match the shipped types;
> where the runtime call signatures differ from the `./contracts/` design forms (e.g.
> `toCohortSignals` is an options-object, `deriveVisitorClass(signals, policy)` is positional and
> barrel-aliased `deriveCohortClass`), see plan.md "Contract ↔ code signature drift". Inline
> "AS SHIPPED" notes flag each per-field divergence.

---

## Entity overview & relationships

```
AuthSession (request-scoped) ──carries──> ProfileClaims (request-scoped, identity-bearing)
                                              │
                              ┌───────────────┴─ strip identity ────────────────┐
                              ▼                                                   ▼
                     CohortSignals (non-identifying: locale, referrer, one-tap, device)
                              │                                            (identity NEVER
                  deriveVisitorClass(signals, policy)                       leaves request)
                              ▼
                     VisitorClass (COARSE bucket)  ──is a field of──> CacheKey
                              │                                            │
                              │  audience = crawler | anon  ──────────────>│ → CanonicalRender (shared cache)
                              │  audience = human + session ──────────────>│ → per-class namespace (PII-free)
                              ▼
                     render input to the SAME Agent + SAME kit (reorder / skin / copy)

CohortPolicy (declarative, ever.yml / data repo)  defines the finite bucket set + coarseness floor
```

Cardinality / invariant summary (§56, §10):

| Concept | Cardinality | Rule | Source |
|---|---|---|---|
| `ProfileClaims` → request | 1 per authenticated request | request-scoped; never cached/shared | §56, Appendix F |
| `VisitorClass` → cache entry | many requests → 1 class → 1 render | coarse bucket only; the *only* personalization key dim | §56, §10 |
| `VisitorClass` → individual | many individuals → 1 class | a class never identifies a person | §56 |
| `anon`/`crawler` → render | all → 1 canonical render | shared cache; indexable baseline | §10, Principle 11 |

---

## VisitorClass

The coarse cohort bucket that keys personalization and the cache. `anon` is the default
(no session). The single personalization dimension of the cache key (§56, §10 Listing 3).

```ts
/** A COARSE, privacy-preserving cohort. NEVER an individual identity (§56, glossary). */
interface VisitorClass {
  /** BCP-47 locale, e.g. "en-US", "de-DE". From claim or request; always present. */
  locale: string;
  /** Coarse role bucket from the finite policy set, e.g. "backend-eng". */
  role?: RoleBucket;
  /** Coarse region bucket, e.g. "EU", "NA". */
  region?: RegionBucket;
  /** Coarse seniority bucket, e.g. "senior", "junior". */
  stage?: StageBucket;
  /** Coarse device class, e.g. "mobile" | "desktop". (AS SHIPPED the runtime `VisitorClass.device`
   *  also allows "tablet" — `'mobile' | 'desktop' | 'tablet'` in packages/runtime/src/types.ts — a
   *  third coarse bucket; still never a fingerprint.) */
  device?: 'mobile' | 'desktop';
  /** Coarse referrer cohort, e.g. "linkedin" | "search" | "direct". */
  referrerCohort?: string;
}

/** The canonical default for anonymous + crawler traffic (FR-002, FR-010). */
type AnonClass = { locale: string; device?: 'mobile' | 'desktop'; referrerCohort?: string };
```

`RoleBucket` / `RegionBucket` / `StageBucket` are **finite enums drawn from the deployer's
`CohortPolicy`** — never free-form (FR-006).

**Validation.**
- Every field MUST be a value from the declared `CohortPolicy` bucket set or a request-derived
  coarse value; no identity-bearing value may appear (FR-006, FR-008).
- The class MUST stay coarse: a class that would identify fewer than the policy floor of
  visitors collapses to its parent bucket (FR-006, NFR-003).
  [NEEDS CLARIFICATION: the exact floor N — §56 sets coarseness as a principle, not a number.]
- `anon` is the default when there is no authenticated session (FR-002).

---

## ProfileClaims (request-scoped, identity-bearing — NEVER cached)

The claims the OAuth/OIDC provider returns this request. Free-scope claims are thin; richer
claims appear only with partner approval. Identity-bearing fields are request-scoped (§56,
research brief, Appendix F).

```ts
/** What a thin free-scope OIDC id_token actually carries (research brief / LinkedIn). */
interface ProfileClaims {
  // identity-bearing — REQUEST-SCOPED, never keyed, never shared (FR-008, FR-017):
  sub: string;
  name?: string;
  email?: string;
  email_verified?: boolean;
  picture?: string;
  // non-identifying signal available on the free scope:
  locale?: string;
  // partner-approved enrichment (ONLY if the deployer holds approval — FR-005):
  headline?: string;   // → role bucket
  industry?: string;   // → interest/role bucket
  company?: string;
}
```

**Validation.**
- `ProfileClaims` MUST be request-scoped: never written to a cache key/value, never crossed to
  another request/tenant, never sent to the model as instructions (FR-008, FR-017, Appendix F).
- Identity-bearing fields (`sub`, `name`, `email`, `email_verified`, `picture`) MUST be stripped
  before deriving `CohortSignals` and before any shared write (FR-008).
- Enrichment fields (`headline`, `industry`, `company`) are present ONLY with partner approval;
  the system MUST NOT assume them (FR-003, FR-005).

---

## CohortSignals (the non-identifying input to derivation)

The only data that flows into `deriveVisitorClass` — identity already stripped (§56).

```ts
interface CohortSignals {
  locale: string;                 // from claim, Accept-Language, or route prefix
  referrer?: string;              // request referrer → referrerCohort
  oneTapRole?: OneTapRoleAnswer;  // optional, consented self-declaration
  device?: 'mobile' | 'desktop';
  /** present ONLY when the deployer holds partner approval (bucketed, not raw) — FR-005 */
  enriched?: { roleHint?: string; interestHint?: string };
}

/** A consented coarse self-declaration; mapped to a bounded bucket, never carried verbatim. */
interface OneTapRoleAnswer {
  raw: string;                    // the user's tap/answer (bounded UI, but treated as untrusted)
  intent: 'hiring' | 'applying';  // which side of the jobs market
}
```

**Validation.**
- `CohortSignals` MUST contain no identity-bearing field (FR-008).
- `oneTapRole.raw` MUST be mapped to a bounded bucket (or `unknown-role`) and MUST NOT become a
  cache dimension verbatim (FR-006, edge case "adversarial one-tap").
- `enriched` is optional; absence MUST NOT block derivation (FR-004, FR-005).

---

## CohortPolicy (declarative — the finite bucket set + coarseness floor)

The deployer-declared mapping of available signals → the finite set of coarse buckets, plus the
minimum-coarseness rule. Declarative data, Agent-editable (Principle 1, §56). Read by the
runtime; validated against `contracts/cohort-policy.schema.json`.

```yaml
# ever.yml excerpt (or a data-repo policy file) — declarative, non-executable
personalization:
  cohorts:
    roles:   [backend-eng, frontend-eng, designer, pm, unknown-role]
    regions: [EU, NA, APAC, other]
    stages:  [junior, mid, senior, unknown-stage]
  coarseness:
    minClassSize: 50          # collapse to parent bucket below this  [NEEDS CLARIFICATION]
    fallback: anon            # or "locale-only"  [NEEDS CLARIFICATION]
  enrichment:
    enabled: false            # true ONLY with partner/Graph approval (FR-005)
```

**Validation.**
- MUST be declarative, non-executable (Principle 1, NFR-004) — never `ever.config.ts`.
- The bucket sets are finite and closed; derivation MUST emit only values from these sets
  (FR-006, FR-015).
- `enrichment.enabled` defaults to `false`; setting `true` asserts the deployer holds partner
  approval (FR-005, NFR-007).

> **AS SHIPPED.** The runtime `CohortPolicy` (`personalization/contracts.ts`)
> matches this shape, and `DEFAULT_COHORT_POLICY` (`personalization/cohort-policy.ts`) provides the
> default bucket set with `coarseness.minClassSize: 50`, `coarseness.fallback: 'anon'`,
> `enrichment.enabled: false`. **`minClassSize` is a declared field but is not yet read by any
> collapse-to-parent logic (FR-019 enforcement is a code follow-up — see research.md "Known gaps /
> follow-ups").** `isKnownRole`/`isKnownRegion`/`isKnownStage` enforce the closed-set invariant at
> bucketing time.

---

## CacheKey (with visitor class)

The cache key already carries the visitor class (§10 Listing 3). This feature guarantees the
field is always coarse and PII-free.

```ts
interface CacheKeyInput {
  route: string;              // "/jobs"
  resolvedIntent: string;     // normalized intent + filters (AS SHIPPED the runtime CacheKey carries
                              //   `resolvedIntent: Intent`, the structured intent object, not a string)
  audience: Audience;         // the full 5-arm union below (AS SHIPPED — incl. 'agent-md')
  visitorClass: VisitorClass; // COARSE bucket only — the sole personalization dim (FR-007)
  dataVersion: string;        // content hash of the grounding data
  modelVersion: string;
  kitVersion: string;
}
// AS SHIPPED (packages/runtime/src/types.ts): the canonical 5-arm audience union — note `agent-md`.
type Audience = 'human-html' | 'agent-md' | 'agent-json' | 'mcp' | 'crawler';

declare function cacheKey(input: CacheKeyInput): string; // hash(...) — Listing 3
```

**Validation.**
- `visitorClass` MUST be the only personalization dimension; no identity field may appear in
  the key (FR-007, FR-008, §10 "NEVER raw PII in shared cache").
- For a fixed `(route, intent, audience, class, dataVersion, modelVersion, kitVersion)` the key
  is stable → the same render is reused (FR-011, NFR-006).

---

## CanonicalRender & per-class namespace

The shared-cache render for anon + crawler (the indexable baseline), and the per-visitor-class
namespace for personalized renders (§10 shared-vs-per-user).

```ts
interface RenderRouting {
  /** crawler + default anon → the shared, indexable canonical render (FR-010, Principle 11). */
  isCanonical(audience: Audience, hasSession: boolean): boolean;
  /** personalized renders live under a per-class namespace; PII never in the shared layer. */
  namespace(visitorClass: VisitorClass, hasSession: boolean): 'shared' | `class:${string}`;
}
```

**AS SHIPPED.** The `RenderRouting` *interface* is declared in
`personalization/contracts.ts`; the behavior ships as free functions in
`packages/runtime/src/personalization/anon-canonical.ts`:
- `isCanonical(audience, hasSession)` — crawler always, anonymous human (no session) by default.
- `namespaceFor(audience, visitorClass, hasSession)` — barrel-aliased **`cohortNamespaceFor`** —
  returns `'shared'` for crawler/anon (and for a session whose class is still `anon`, collapsing to
  the shared baseline so there is no per-person variant), else `` `class:${visitorClassId(vc)}` ``.
- `canonicalClass(locale)` — the `{ locale, role: 'anon' }` indexable baseline.

The cache-engine layer also exposes `namespaceFor(key, policyNamespace)` in
`packages/runtime/src/cache/namespace.ts` returning the coarser `'shared' | 'per-visitor'` policy
enum; the personalization layer narrows the per-visitor case to the concrete `class:<id>` segment
via `visitorClassId`. Both exist; they operate at different layers (engine policy vs. concrete
storage namespace).

**Validation.**
- Audience `crawler` (and anonymous human by default) MUST resolve to `shared`/canonical;
  a crawler MUST NOT receive or trigger a personalized variant (FR-010, NFR-002).
- A personalized render MUST be written under `class:<id>`, never to `shared` (FR-009).
- The class id MUST be derived from the coarse `VisitorClass` only — never from identity (FR-008).

---

## AuthSession (consumed, not implemented)

The normalized session/RBAC object from the swappable `AuthProvider` (Better Auth / Clerk /
WorkOS). This feature consumes it to obtain `ProfileClaims`; it does not implement an adapter
(§37, §72.7, FR-014).

```ts
interface AuthSession {
  authenticated: boolean;
  claims?: ProfileClaims;     // present when authenticated (request-scoped)
  roles?: string[];           // RBAC roles for field-level authorization (§37) — not the cohort
}
```

**Validation.**
- Produced by the resolved `AuthProviderRef` provider, selected in `ever.yml` (Principle 8); no
  provider specifics are baked into this feature (NFR-004, CON-001).
- RBAC `roles` (authorization) are distinct from the cohort `role` bucket (personalization);
  the cohort MUST NOT be derived from authorization roles (separate concern, §37 vs §56).
```
