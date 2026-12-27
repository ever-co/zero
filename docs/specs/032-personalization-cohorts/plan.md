# Implementation Plan: Login personalization via cohorts

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **visitor-class derivation** (claims → coarse cohort), the **cohort cache-key
> contribution** (visitor class as a key field per §10 Listing 3), the **request-scoped
> identity boundary** (PII never in a shared key/value), and the **crawler/anon
> canonical-render rule**. The auth provider adapters (`AuthProviderRef`), the cache engine
> (`CacheProviderRef`), and the render kit are out of scope — consumed as typed providers.
> Everything traces to the design doc (§56, §10, §55, §37/§72.7, §32, §12.1, §57, Appendix F);
> nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1: one TS ecosystem for Agent + web + CLI; Constitution Principle 12 (single complete TS runtime; Python/Rust deferred, MUST NOT fork the contract). The class-derivation policy ships in the TS runtime. |
| Where it lives | **`packages/runtime` (request lifecycle + the contract types)** | §55: visitor class is derived during request normalization (step 1) and consumed at cache probe (step 2) — both in the runtime core. §10/§56: the cache key and shared-vs-per-user rule are core, not a plugin ("the cache and tier logic … are the core", §55). **AS SHIPPED:** all of this lives in `@ever-zero/runtime` — both the derivation/key/namespace logic *and* the contract types (`VisitorClass`/`Audience`/`CacheKey`/`CacheNamespace`/`Intent` in `packages/runtime/src/types.ts`; `ProfileClaims`/`OneTapRoleAnswer`/`CohortSignals`/`CohortPolicy`/`AuthSession`/`RenderRouting` in `packages/runtime/src/personalization/contracts.ts`). The originally-planned `@ever-zero/core` personalization/auth/cache contract files were NOT created; `@ever-zero/core` carries no personalization type today. This keeps the feature self-contained in the runtime and is a drift to be aware of, not a defect — `@ever-zero/core` still carries no vendor dependency (§43). See Project Structure "As shipped". |
| Visitor class shape | **Coarse bucket `{locale, role?, region?, stage?, device?, referrerCohort?}`; `anon` default** | §56: "a coarse, privacy-preserving bucket (locale, role, device, referrer cohort) rather than an individual identity." Glossary. The class is the *only* personalization dimension of the key (§10 Listing 3, `visitorClass # anon | segment`). |
| Cohort signal source | **`locale` + `referrer` + optional one-tap role**; enrichment claims only if partner-approved | §56: "derives role/interest from `locale` + referrer + an optional one-tap role question, enriching from partner APIs only if the deployer has them." Research brief: free OIDC/Graph scopes are thin (`name, locale, email, picture`); rich fields need partner approval — "the design must not assume them." |
| Claim source | **The swappable `AuthProvider` session/RBAC contract** (Better Auth default / Clerk / WorkOS) | §37 / §72.7: "Auth is a provider behind one session/RBAC contract the Agent references." Table 15/§32: `AuthProvider` is a single provider (one wins). This feature consumes normalized claims; it does NOT implement an adapter (NFR-004, CON-001). |
| Bucketing classifier | **Declarative cohort policy + cheap-tier classifier (rules; small/in-browser model for the one-tap answer)** | §56: "who and in what context is just more input." §12.1: the client/cheap tier does "classification and light personalization" — the one-tap answer can be bucketed in-browser, policy-gated. The policy is declarative & Agent-editable (Principle 1). [NEEDS CLARIFICATION: rules-only vs model-assisted bucketing — the doc says "maps … to a coarse bucket" but not how.] |
| Cache key contribution | **Add/confirm `visitorClass` as a field of `cacheKey = hash(route, resolvedIntent, audience, visitorClass, dataVersion, modelVersion, kitVersion)`** | §10 Listing 3 already names `visitorClass`. This feature guarantees the field is *always coarse* and that identity never reaches it (FR-007, FR-008). |
| Identity boundary | **Request-scoped only; per-visitor-class namespace for personalized renders; PII stripped before any shared write** | §56 + §10: "personalized responses use a per-visitor namespace and must keep PII out of shared layers"; "identity-bearing data is scoped to the request and never enters a shared cache key or another tenant's context (Appendix F)." Appendix F Table 13: per-request data scoping, no cross-tenant context, secrets/PII never in the prompt/shared store. |
| Crawler / anon rule | **Audience `crawler` (and default anon) → canonical (anon) render on the shared cache** | §10: "Anonymous and crawler responses use a shared cache (maximizing hit-rate and SEO stability)." Audience enum includes `crawler` (§10 Listing 3, §3 `type Audience`). Principle 11: stable, crawlable, indexable URLs. Research open question 4. |
| Localization | **`locale` is a dimension of intent/class; one data set, many renders, cached per `(route, locale[, class])`** | §56: "Localization is a locale in the intent: one data set renders many languages … No duplicated page tree." |
| Determinism | **Class is a render input; fixed `(route, class, data/model/kit version, seed)` ⇒ reproducible, pinnable golden** | §10/§15.2; Constitution Principle 3 (deterministic output at projection). NFR-006. |
| Testing | **Vitest** (unit: class derivation, bucketing, key contribution, identity-boundary; integration: same-class cache-hit, crawler canonical render, PII-never-shared) | Vite-native runner consistent with the Vite 8 substrate (Appendix L.1). [NEEDS CLARIFICATION: the design doc names no unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Performance & constraints | Coarse cohorts keep L1/L2 hit-rate high; the class is a *key dimension*, not a per-request cache bypass; most same-class traffic served from edge cache with no inference | §10 (two-layer cache, 60–68% hit-rate target); §56 "the long tail costs a first-request render — not a build-time matrix." Constitution Principle 4 (cache-first). NFR-001. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace, types) — the request/Agent/cache contracts were *planned* to be imported from here. **AS SHIPPED these types live in `@ever-zero/runtime` itself** (`packages/runtime/src/types.ts` for `VisitorClass`/`Audience`/`CacheKey`; `packages/runtime/src/personalization/contracts.ts` for `ProfileClaims`/`CohortPolicy`/`AuthSession`), so this feature does not actually import personalization types from `@ever-zero/core`. Either way, no vendor edge (§43 "the core carries no vendor dependency").
- `AuthProviderRef` (resolved at boot via the kernel) — supplies normalized claims; the concrete adapter (Better Auth / Clerk) is selected in `ever.yml`, never imported here (§37, §72.7, Principle 8).
- `CacheProviderRef` (resolved at boot) — the two-layer store the class-keyed render is written to / read from; this feature contributes the key field + namespace rule, not the engine (§10).
- A Standard-Schema validator (Zod default) — to validate the **declarative cohort policy** (which roles/regions/stages exist, the coarseness floor) and the one-tap answer → bucket mapping (Appendix L.1, §73.2 pattern).

This feature deliberately does **not** depend on: any OAuth SDK, LinkedIn/Facebook clients, a
specific cache driver, or the render kit. Those are providers/contributions resolved elsewhere.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The cohort policy (which buckets exist, the coarseness floor) is **declarative** data (in `ever.yml` / the data repo), Agent-editable — never an `ever.config.ts`. The derivation reads facts; it commits no code (FR-015, NFR-007). |
| 2 | Agent is the request handler | **PASS** | The class is "just more input" to the request-time Agent render (§56); personalization happens at generation, not as a build-time variant matrix. No codegen step (FR-012). |
| 3 | Probabilistic planning, deterministic output | **PASS** | The class is a render input; for fixed `(route, class, versions, seed)` the projected render is reproducible and pinnable as a golden snapshot. Bucketing the one-tap answer is constrained to a finite bucket set, not free-form (FR-006, NFR-006). |
| 4 | Cache-first | **PASS** | Coarse cohorts are *designed* to keep hit-rate high: first same-class request renders, all others are cache hits. The class is a key dimension, never a cache bypass (FR-007, FR-011, NFR-001). |
| 5 | No hallucinated facts — grounded | **PASS** | The cohort changes *which* grounded facts surface and *how* (ordering/skin/copy) — it never invents content for a persona; output stays grounded + validated (FR-012, NFR-005). |
| 6 | Sandboxed execution — no iframes, ever | **NA** | No new execution surface. If the one-tap answer is bucketed client-side (§12.1), that client tier is policy-gated like every other — no iframe, no ambient authority (FR-018). |
| 7 | One source, every audience | **PASS** | The same plan projects per audience; the crawler/agent gets the canonical render, the human gets the personalized projection — one definition, many surfaces (FR-010, §56, §66.2). |
| 8 | Everything swappable except the fixed substrate | **PASS** | Auth (`AuthProviderRef`), cache (`CacheProviderRef`), render engine are swappable providers; this feature bakes in no LinkedIn/Facebook/Better-Auth specifics — it consumes normalized claims behind the session contract (NFR-004, CON-001). |
| 9 | Plugins install at runtime, never build-wired | **NA** (boundary) | The auth/cache providers it consumes are kernel-resolved at boot. This feature adds no build-wired vendor; the cohort policy is config-selected, not build-wired. |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** | A bad personalized render's blast radius is one cohort's cached entry; reverting/invalidating that class is a reviewable, reversible action — consistent with the loop's revert-not-outage discipline (FR-011, §56). |
| 11 | Stable, crawlable URLs | **PASS** | Personalization lives **behind** the same stable URL; crawlers + anon get the canonical indexable render on the shared cache. No URL change, no SEO loss (FR-010, NFR-002). |
| 12 | TypeScript first; one spec across languages | **PASS** | The derivation + key contribution ship in the single TS runtime; the contract is authoritative for later Python/Rust runtimes (Principle 12). |

**Violations / gates:** none. No principle is violated. The cohort floor (FR-019) and partner-API
failure mode (FR-020) are now resolved by Governance; the remaining open items are clarifications
(signal precedence; degrade-to-anon-vs-locale; cache-store topology) — not constitutional conflicts.
See Complexity & Risks.

## Project Structure

### Originally planned tree (design intent — kept for reference)

Real paths this feature creates/touches in the `ever` monorepo (per §43/§65.3 layout). The
derivation + key contribution live in the runtime core; the contract types were *planned* to live
in `core`. **NOTE: this is the original design intent; see "As shipped" below for where the code
actually landed — the runtime location is the same, but the contract types stayed in the runtime
rather than moving to `@ever-zero/core`, and a few module names differ.**

```
packages/
  core/                              # @ever-zero/core — contracts only, no vendor dep (§43, §65.3)
    src/
      personalization/
        visitor-class.ts             # VisitorClass type + the coarse-bucket invariant (§56)
        cohort-policy.ts             # CohortPolicy contract (declarative bucket set + coarseness floor)
        claims.ts                    # ProfileClaims (request-scoped) + CohortSignals (non-identifying)
      cache/
        cache-key.ts                 # cacheKey field set incl. visitorClass (§10 Listing 3) — extend/confirm
      auth/
        session.ts                   # AuthProvider session/RBAC contract this feature consumes (§37)

  runtime/                           # @ever-zero/runtime — the request lifecycle (§55), the core
    src/
      personalization/
        derive-class.ts              # claims + locale + referrer + one-tap -> VisitorClass (FR-001..006)
        bucket.ts                    # map signals/one-tap answer -> bounded bucket; enforce coarseness (FR-006)
        enrich.ts                    # OPTIONAL partner-claim folding (headline->role); degrade if absent (FR-005)
        anon-canonical.ts            # the canonical (anon) class + crawler rule (FR-002, FR-010)
      cache/
        key.ts                       # assemble cacheKey with visitorClass (FR-007)
        namespace.ts                 # per-visitor-class namespace; PII-never-shared guard (FR-008, FR-009)
      request/
        normalize.ts                 # step 1: route + intent + audience + visitor class (§55) — wire derive-class
        probe.ts                     # step 2: cache probe by (route,intent,audience,class,versions) (§55, §10)
    test/
      derive-class.test.ts
      bucket-coarseness.test.ts
      enrich-optional.test.ts
      cache-key-class.test.ts
      identity-boundary.test.ts      # PII never in shared key/value (FR-008)
      crawler-canonical.test.ts      # crawler/anon -> canonical render (FR-010)
      same-class-cache-hit.test.ts   # second same-class visitor is a hit (FR-011)
      blast-radius.test.ts           # one bad cohort render reverts in isolation (FR-013)

docs/specs/032-personalization-cohorts/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    visitor-class.ts                 # the VisitorClass / CohortSignals / ProfileClaims TS contract
    cohort-policy.schema.json        # the declarative cohort policy (buckets + coarseness floor), JSON Schema
    personalization-cache.ts         # cacheKey-with-class + per-class namespace + crawler-canonical policy shape
```

### As shipped (authoritative — verified against the code)

The feature shipped entirely inside `@ever-zero/runtime` (the contract types did NOT move to
`@ever-zero/core`; `@ever-zero/core` carries no personalization type today). The drift is in *placement and
module naming*, not in behavior — every planned capability exists. Verified paths:

```
packages/
  runtime/                           # @ever-zero/runtime — owns BOTH the contracts AND the logic
    src/
      types.ts                       # VisitorClass (locale, role?, device?:mobile|desktop|tablet,
                                     #   referrerCohort?, region?, stage?), Audience, Intent,
                                     #   CacheKey (Listing 3, incl. visitorClass), CacheNamespace
                                     #   ('shared' | 'per-visitor'), CachePolicy  (§10, §56)
      personalization/
        contracts.ts                 # ProfileClaims, OneTapRoleAnswer, CohortSignals, CohortPolicy,
                                     #   AuthSession, RenderRouting (re-exports VisitorClass)
        cohort-policy.ts             # DEFAULT_COHORT_POLICY, ANON_ROLE, UNKNOWN_ROLE,
                                     #   isKnownRole/Region/Stage (declarative bucket set + floor field)
        claims.ts                    # IDENTITY_FIELDS, toCohortSignals({claims,policy,locale,referrer,
                                     #   device,oneTapRole}) — identity strip + OPTIONAL enrichment fold;
                                     #   assertNoIdentity(signals)  (FR-005, FR-008, FR-017)
        bucket.ts                    # bucketRole/Region/Stage/Referrer/OneTap — bounded buckets (FR-006)
        derive-class.ts              # deriveVisitorClass(signals, policy) [exported as deriveCohortClass],
                                     #   anonClass(locale, signals?), visitorClassId(vc)  (FR-001..006)
        anon-canonical.ts            # isCanonical(audience,hasSession), namespaceFor(audience,vc,hasSession)
                                     #   [exported as cohortNamespaceFor → 'shared' | `class:${id}`],
                                     #   canonicalClass(locale)  (FR-002, FR-009, FR-010)
        index.ts                     # the personalization barrel
      cache/
        key.ts                       # cacheKey(k, algorithm?) + canonicalizeKey(k) — folds the COARSE
                                     #   visitorClass (incl. region/stage) into the key (FR-007, FR-011);
                                     #   OPTIONAL CacheHashAlgorithm seam (default sha256)
        namespace.ts                 # namespaceFor(key, policyNamespace) → 'shared' | 'per-visitor';
                                     #   assertSharedSafe(key, patterns?) + hasPii(vc, patterns?)
                                     #   (PII-never-shared guard, FR-008/FR-009/FR-018, NFR-009)
        policy.ts  invalidate.ts  two-layer.ts  unstorage-cache.ts   # the cache engine (out of scope)
      audience/
        classify.ts                  # classifyRequester(headers, opts?), deriveAudience(headers, requester,
                                     #   opts?), CRAWLER_UA/AGENT_UA/MACHINE_ACCEPT — the audience step
                                     #   (§55 step 1) that classifies `crawler` (FR-010)
        visitor-class.ts             # the HEADER-derived deriveVisitorClass(headers, role?) +
                                     #   localeFromAcceptLanguage, referrerCohort, DEFAULT_LOCALE/ROLE
                                     #   (the anon/coarse class from request headers — predates 032,
                                     #   complements the cohort path)
    test/
      cohort-cache-key.test.ts       # the consolidated 032 spec: identity boundary, bucketing,
                                     #   derivation, cache-key contribution (same-class hit / different-class
                                     #   miss), crawler/anon canonical + per-class namespace (FR-002/006/007/
                                     #   008/009/010, acceptance #1–#4, #7)
      cache-key.test.ts              # the Listing-3 cache key incl. the coarse visitorClass field
      audience-classify.test.ts      # crawler/agent/human classification (the §55 audience step)
      two-layer-cache.test.ts  cache-links-hardening.test.ts   # the cache engine + shared-safe guard

docs/specs/032-personalization-cohorts/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    visitor-class.ts                 # AUTHORITATIVE design shape (uses DeriveContext + (claims,policy,request)
                                     #   signatures); the runtime mirrors the TYPES but ships simpler
                                     #   positional/options signatures — see "Contract ↔ code signature drift"
    cohort-policy.schema.json        # the declarative cohort policy JSON Schema (buckets + coarseness floor)
    personalization-cache.ts         # cacheKey-with-class + per-class namespace ('shared' | `class:${id}`) +
                                     #   crawler-canonical policy shape (assertNoIdentityInShared / resolveProbe)
```

**Contract ↔ code signature drift (documented, not a defect — the TYPES match; only the call
shapes differ; nothing was removed):**
- `deriveVisitorClass`: the contract types it as `deriveVisitorClass(ctx: DeriveContext)`; the runtime
  ships `deriveVisitorClass(signals: CohortSignals, policy: CohortPolicy)` (exported from the package
  barrel as **`deriveCohortClass`** to avoid colliding with the header-derived
  `audience/visitor-class.ts#deriveVisitorClass`). The `DeriveContext` orchestration (session →
  strip → signals → derive) is performed by the caller via `toCohortSignals` + `deriveCohortClass`.
- `toCohortSignals`: the contract types it as `toCohortSignals(claims, policy, request)`; the runtime
  ships an **options-object** form `toCohortSignals({ claims, policy, locale, referrer, device,
  oneTapRole })`.
- Namespace surface: the contract's `RenderRoutingPolicy` (`isCanonical` / `namespace` /
  `canonicalClass`) + `assertNoIdentityInShared` map to the runtime's free functions `isCanonical`,
  `namespaceFor` (barrel alias **`cohortNamespaceFor`**, returning `'shared' | `class:${string}``),
  `canonicalClass(locale)`, plus the cache-layer guard `assertSharedSafe(key)` / `hasPii(vc)` /
  `assertNoIdentity(signals)` (three guards rather than the single `assertNoIdentityInShared`).
- `CacheNamespace`: the contract / per-class shape is `'shared' | `class:${string}``; the runtime
  cache-engine `CacheNamespace` (`types.ts`) is the coarser `'shared' | 'per-visitor'` policy enum,
  and the personalization layer narrows the per-visitor case to the concrete `class:<id>` segment.

Notes:
- The derivation is **runtime core**, not a plugin: §55 puts visitor-class derivation in request
  normalization and the cache logic in the core ("the cache and tier logic … are the core").
  The *providers it reads* (auth, cache) are swappable; the *policy that PII never keys a shared
  entry* is a core invariant, not a plugin's choice.
- Planned intent: `@ever-zero/core` would own the **types** and `@ever-zero/runtime` the **derivation +
  key assembly + namespace enforcement**. **As shipped, `@ever-zero/runtime` owns both** (the contract
  types stayed in the runtime; `@ever-zero/core` has no personalization type). No OAuth SDK or vendor
  enters either package (§43 "core carries no vendor dependency").
- **Additive hardening seams shipped on top of the plan (documented as new NFRs):** an optional
  `CacheHashAlgorithm` argument on `cacheKey` (default `sha256`); configurable PII patterns on
  `hasPii`/`assertSharedSafe` (default `DEFAULT_PII_PATTERNS`, frozen); `ClassifyOptions` overrides on
  `classifyRequester`/`deriveAudience`; `PolicyResolverOptions` on the cache `PolicyResolver`. See
  NFR-008/NFR-009/NFR-010 in spec.md.

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in §56, §10, §55, §37, §12.1, Appendix F):

1. **Class shape & the coarse-bucket invariant** — `{locale, role?, region?, stage?, device?, referrerCohort?}`, `anon` default; why it must always be coarse (§56, §10 Listing 3).
2. **Signal source under thin scopes** — derive from `locale`+`referrer`+optional one-tap; treat free OIDC/Graph claims as thin; never assume rich fields (§56, research brief).
3. **Optional enrichment** — fold partner-approved claims (headline→role, industry→interest) into the *same* bucketing; degrade if absent/unavailable (§56, FR-005).
4. **Cache-key contribution + per-class namespace** — visitorClass as a key field; personalized renders in a per-class namespace; PII never in a shared key/value (§10, §56, Appendix F).
5. **Crawler / anon canonical render** — `crawler` and default anon resolve to the shared canonical render; SEO/indexability preserved (§10, Principle 11).
6. **Bucketing mechanism & the cohort policy** — declarative bucket set + coarseness floor; rules vs cheap/client-tier classifier for the one-tap answer (§12.1, §56).
7. **Auth consumption boundary** — consume the `AuthProvider` session/RBAC contract; bake in no provider specifics (§37, §72.7, Principle 8).
8. **Identity-as-untrusted-data** — claims are data, request-scoped, stripped before shared writes, never instructions to the model (Appendix F).

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §56/§10/§37 as TS-ish interfaces: `VisitorClass`,
  `ProfileClaims` (request-scoped), `CohortSignals` (non-identifying), `OneTapRoleAnswer`,
  `CohortPolicy` (declarative), `CacheKey` (with `visitorClass`), `CanonicalRender`,
  `AuthSession`, plus validation rules (coarse-only class, PII-never-keyed, crawler→canonical,
  enrichment-optional, locale dimension).
- **`contracts/`**:
  - `visitor-class.ts` — the typed `VisitorClass` / `CohortSignals` / `ProfileClaims` /
    `deriveVisitorClass` surface (claims → coarse class), with the identity-boundary types.
  - `cohort-policy.schema.json` — JSON Schema for the declarative cohort policy (the finite
    role/region/stage bucket set + the coarseness floor), readable/validatable before render.
  - `personalization-cache.ts` — the `cacheKey`-with-class shape, the per-class namespace
    contract, and the `resolveAudienceRender` policy (crawler/anon → canonical).
- **`quickstart.md`** — how a developer exercises the feature once built: anonymous request →
  anon class + shared cache; sign in (thin claims) → coarse class; one-tap role → reordered
  `/jobs` + skin; a second same-class visitor → cache hit; a crawler → canonical render;
  assert no PII in any shared key/value; revert one cohort in isolation.

## Complexity & Risks

- **The coarse-bucket invariant is load-bearing and easy to violate.** The whole privacy +
  cache story collapses if any identity-bearing field (`sub`, `email`, raw token, or a free-text
  one-tap answer) leaks into the class or key. Mitigation: a single chokepoint
  (`derive-class.ts` → `bucket.ts`) that emits only values from the declared bucket set, plus an
  `identity-boundary.test.ts` that fails if PII appears in any shared key/value (FR-006, FR-008).
- **Cohort cardinality vs hit-rate vs de-anonymization.** Too coarse → useless personalization;
  too fine → cache fragmentation *and* a class that fingerprints an individual. **Resolved (FR-019):**
  the cohort policy declares a **configurable minimum cohort-size floor `N`**; a class whose live
  population is below `N` collapses to its parent bucket (next-coarser class → `locale`-only → `anon`),
  and the collapsed class keys the cache. This simultaneously prevents de-anonymizing a sparse cohort
  and stops low-population classes from each paying their own render. Implement at the
  `derive-class.ts` → `bucket.ts` chokepoint and prove it in `bucket-coarseness.test.ts`.
- **Honest-seam discipline.** "Retrieve their role/interests" is gated by OAuth reality (thin
  free scopes). The implementation MUST default to `locale`+`referrer`+one-tap and treat
  enrichment as opt-in behind partner approval — never silently assume rich claims, or the §57
  "not a profile-harvesting tool" non-goal is breached (NFR-003, NFR-007).
- **Crawler leakage.** If a crawler can trigger or receive a personalized variant, indexability
  and SEO break (Principle 11). The crawler/anon → canonical render rule must be enforced at the
  request-normalization layer, before any class-keyed lookup, and a personalized entry must never
  be written to the shared layer (FR-009, FR-010).
- **Provider-failure degradation.** Partner-API enrichment down at request time MUST degrade to
  the thin-claims path, never block the render. **Resolved (FR-020):** enrichment is best-effort —
  on partner/enrichment-API failure the runtime degrades gracefully to the coarse
  `locale + referrer (+ optional one-tap role)` cohort and proceeds; it MUST NOT block, error, or
  stall the render, and identity stays request-scoped throughout. Apply the gateway-style fallback
  in `enrich.ts` (degrade if absent/unavailable) and add an `enrich-failure-degrade.test.ts`
  alongside `enrich-optional.test.ts`.
- **Resolved by Governance:** **cohort coarseness floor** — configurable minimum
  cohort-size `N`; below it, collapse to the parent class (FR-019). **Partner-API failure mode** —
  degrade gracefully to the coarse `locale + referrer (+ optional one-tap role)` cohort, never block
  the render; identity stays request-scoped (FR-020).
- **Open clarifications (genuine doc gaps, still to route):** signal precedence (one-tap vs
  inferred); degrade-to-anon vs degrade-to-locale-class threshold; personalized-cache store topology
  (shared L1/L2 vs separate per-class store). None is a constitutional conflict.

## Progress

> **Status reconciled against shipped code.** Boxes checked below reflect what is verifiably
> in `packages/runtime` (see Project Structure "As shipped"). The two FR-019/FR-020 *spec decisions*
> are RESOLVED (Governance), but their *code* is NOT yet implemented — see "Known gaps / follow-ups"
> in research.md and the dedicated note immediately below.

- [x] Spec read; all FR/NFR/CON traced to design-doc sections (§56, §10, §55, §37, §32, §12.1, §57) or constitution principles
- [x] Phase 0 research complete (`research.md`) — 8 decisions recorded with rationale + alternatives
- [x] Constitution Check passed (no unjustified violations; Principles 2, 4, 5, 8, 11 explicitly honored)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] Coarse-bucket invariant enforced at a single chokepoint (`derive-class.ts` → `bucket.ts`, `assertNoIdentity`); identity-boundary test proves no PII in any shared key/value (`cohort-cache-key.test.ts` + `cache/namespace.ts#assertSharedSafe`/`hasPii`)
- [x] Visitor class confirmed as a `cacheKey` field (`cache/key.ts#canonicalVisitor`, incl. region/stage); same-class request proven a cache hit (no per-person variant) (`cohort-cache-key.test.ts`)
- [x] Crawler/anon → canonical render rule enforced before any class-keyed lookup (`anon-canonical.ts#isCanonical`/`namespaceFor`); personalized render never written to the shared layer (`cache/namespace.ts#namespaceFor`)
- [x] Enrichment proven optional: derivation works on thin claims alone; rich claims fold into the same coarse buckets (`claims.ts#toCohortSignals` enrichment gate; `cohort-cache-key.test.ts`)
- [x] Auth consumed via the swappable `AuthProvider` session contract (the `AuthSession` type in `personalization/contracts.ts`); no LinkedIn/Facebook/Better-Auth specifics baked in (no OAuth SDK imported)
- [x] Cohort coarseness floor **decision** resolved (FR-019): configurable minimum cohort-size `N`; below it, collapse to the parent class. **Code: NOT YET implemented** — `minClassSize` is a declared `CohortPolicy` field (default 50) but no collapse-to-parent logic exists in `bucket.ts`/`derive-class.ts` (carries an in-code `[NEEDS CLARIFICATION]` TODO). See research.md "Known gaps / follow-ups".
- [x] Partner-API failure mode **decision** resolved (FR-020): degrade gracefully to coarse `locale + referrer (+ one-tap role)`, never block; identity request-scoped. **Code: partially present** — enrichment-disabled and enrichment-absent paths degrade to the thin-claims cohort (`toCohortSignals` only folds bucketed hints when `enrichment.enabled`), but there is no explicit partner-API *call* with a timeout/error catch yet (no live enrichment connector — it is consumed-if-present). See research.md "Known gaps / follow-ups".
- [ ] Three remaining `[NEEDS CLARIFICATION]` items (signal precedence; degrade-to-anon vs degrade-to-locale; cache-store topology) routed to Governance before implementation
- [ ] **Follow-up (code, not docs):** implement the FR-019 cohort floor (collapse-to-parent) and a guarded FR-020 partner-API enrichment call (timeout + degrade) when a live enrichment connector lands.
```
