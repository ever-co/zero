# Phase 0 Research — Login personalization via cohorts

**Feature**: `032-personalization-cohorts` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §56
(personalization, i18n & visitor classes — "a login can set the class"; cohort-level
personalization; no combinatorial explosion), §10 (the caching subsystem — `cacheKey`
Listing 3; shared-vs-per-user; crawler on the shared cache), §55 (the request lifecycle —
visitor class derived at normalization, used at cache probe), §37 / §72.7 (auth is a provider
behind one session/RBAC contract), §32 (providers vs contributions), §12.1 (the client/cheap
tier for classification & light personalization), §57 (non-goal: not a profile-harvesting
tool), Appendix F (threat model — per-request scoping, PII never shared). Cross-checked
against the design (Part B — the
OAuth-reality constraints). Nothing here is invented; genuine gaps are marked
`[NEEDS CLARIFICATION]`.

---

## D1 — Visitor class shape & the coarse-bucket invariant

**Decision.** A visitor class is a **coarse bucket**:
`{ locale, role?, region?, stage?, device?, referrerCohort? }`, with `anon` as the default
(no authenticated session). It is the *only* personalization dimension of the cache key, and
it is **always coarse** — never an individual identity.

**Rationale.** §56: "The cache key already carries a visitor class (§10): a coarse,
privacy-preserving bucket (locale, role, device, referrer cohort) rather than an individual
identity." §10 Listing 3 types the field directly: `visitorClass # anon | segment; NEVER raw
PII in shared cache`. Glossary: "Visitor class — a coarse, privacy-preserving bucket
(locale/role/device) that keys personalization and the cache." Satisfies FR-001, FR-002,
FR-006, FR-007.

**Alternatives considered.** A per-individual profile keyed by `sub` — rejected: explodes the
cache, de-anonymizes the visitor, and breaks §56's "rather than an individual identity" plus
§10's "NEVER raw PII." A free-form persona string — rejected: not bounded, so it would
fragment the cache and could carry identity (FR-006).

---

## D2 — Signal source under thin OAuth scopes

**Decision.** Derive the cohort from **non-identifying** signals the provider actually
returns: `locale` + `referrer` + an **optional one-tap role question**. Treat free OIDC/Graph
scopes as thin and never assume rich fields are present.

**Rationale.** §56: "because free OIDC/Graph scopes are deliberately thin (name, locale,
email, picture; richer fields like headline/company need partner approval), it derives
role/interest from `locale` + referrer + an optional one-tap role question." Research brief:
LinkedIn "Sign In" (OIDC) is free but THIN — the only no-review scopes are `openid, profile,
email`, and the id_token carries exactly `iss, aud, iat, exp, sub, name, given_name,
family_name, picture, email, email_verified, locale`. Facebook Login is similarly thin
(`public_profile` + `email`). "So neither provider hands you role + interests for free." This
is the honest seam (§57, NFR-007). Satisfies FR-003, FR-004.

**Alternatives considered.** Assume `headline`/`company`/`industry` are available — rejected:
those need a partner program (an application, not a toggle), and the design "must not assume
them" (research brief). Infer role purely from on-site behavior — possible but deferred; the
one-tap question is the honest default. [NEEDS CLARIFICATION: default to the one-tap question
vs. infer from referrer+locale+behavior — §56 lists all three but does not rank them; research
open question 1.]

---

## D3 — Optional enrichment from partner-approved claims

**Decision.** When (and only when) the deployer holds partner/Graph approval, richer claims
fold into the **same coarse bucketing**: `headline → role` bucket, `industry → interest`
bucket. Enrichment never adds a per-person dimension to the class or key; if approval is
absent or the partner API is unavailable, derivation degrades to the thin-claims path (D2).

**Rationale.** §56: "enriching from partner APIs only if the deployer has them." Research
brief: "If the deployer has partner/Graph approval, richer claims (headline→role,
industry→interest) feed the same bucketing — but the design must not assume them." Satisfies
FR-005. Keeps the §57 non-goal intact (no profile harvesting).

**Alternatives considered.** Require partner approval for any personalization — rejected:
breaks the "works on thin claims" guarantee (FR-004) and would block the demo's default path.
Add enriched claims as new key fields — rejected: violates the coarse-bucket invariant (D1)
and would fragment the cache. [NEEDS CLARIFICATION: partner-API failure at request time MUST
degrade to thin claims, never block the render — assumed from §11/§37 gateway-style fallback
but not stated for auth claims specifically.]

---

## D4 — Cache-key contribution + per-class namespace + PII boundary

**Decision.** The visitor class is a field of
`cacheKey = hash(route, resolvedIntent, audience, visitorClass, dataVersion, modelVersion,
kitVersion)`. Personalized renders are written under a **per-visitor-class namespace**;
identity-bearing claims (`sub`, `name`, `email`, `email_verified`, `picture`, raw tokens) stay
**request-scoped** and never enter a shared cache key, a shared cache value, or another
request's context. PII is stripped before any shared write.

**Rationale.** §10 Listing 3 already names `visitorClass` and annotates `NEVER raw PII in
shared cache`. §10 shared-vs-per-user: "personalized responses use a per-visitor namespace and
must keep PII out of shared layers." §56: "identity-bearing data is scoped to the request and
never enters a shared cache key or another tenant's context (Appendix F)." Appendix F Table 13:
data exfiltration mitigated by "per-request data scoping; no cross-tenant context; secrets
never enter the prompt"; cache poisoning mitigated by "keys bind to validated input + versions;
only schema-valid, policy-passing plans cached." Satisfies FR-007, FR-008, FR-009, FR-017.

**Alternatives considered.** One shared cache for everything keyed by raw claims — rejected:
poisons the shared/SEO layer with PII and per-person entries (§10). Encrypt PII into the key —
rejected: still a per-person key (cache fragmentation) and still identity-bearing; the rule is
*coarse class only*, not "obfuscated identity."

---

## D5 — Crawler / anon canonical render (SEO preserved)

**Decision.** A request with audience `crawler` (and, by default, any anonymous human request)
resolves to the **canonical (anon) render** on the **shared** cache. A crawler never receives
or triggers a personalized variant; the personalized layer lives behind the same stable URL.

**Rationale.** §10: "Anonymous and crawler responses use a shared cache (maximizing hit-rate
and SEO stability)." Audience enum includes `crawler` (§10 Listing 3 `audience # … | crawler`;
§3 `type Audience = 'human-html' | 'agent-json' | 'mcp' | 'crawler'`). Constitution Principle
11: "URLs MUST remain addressable, shareable, bookmarkable, and crawlable; the HTML projection
MUST be indexable with structured data." Research open question 4 explicitly asks to confirm
the shared-cache-for-anonymous/crawler rule still serves the canonical render so the jobs site
stays indexable — confirmed here. Satisfies FR-010, NFR-002.

**Alternatives considered.** Personalize for crawlers based on referrer — rejected: breaks
indexability and shareability (one URL, many bodies confuses crawlers). Serve a 401/redirect to
unauthenticated/crawler traffic — rejected: breaks the stable-URL contract; the canonical
render is the public, indexable baseline.

---

## D6 — Bucketing mechanism & the declarative cohort policy

**Decision.** The deployer declares a **cohort policy** (declarative data): the finite set of
coarse buckets that exist (which roles/regions/stages), plus the coarseness floor. The runtime
maps signals → a bucket from that set. The one-tap role answer is classified into a bounded
bucket; this classification MAY run in the cheap/client tier (in-browser or a small model),
policy-gated, but MUST resolve to the same finite bucket set.

**Rationale.** §56: "who and in what context is just more input — not a separate codebase," and
the Agent "maps the available profile claims to a coarse cohort." §12.1 (the server-optional
client tier): "Further navigation, filtering, and personalization render client-side … This
client tier is policy-gated like every other"; "What it's good for: Personalization,
classification, and re-rendering known components." The policy is declarative & Agent-editable
(Constitution Principle 1). Satisfies FR-006, FR-015, FR-018.

**Alternatives considered.** A purely model-driven, unbounded bucketing — rejected: would
produce open-ended classes (cache fragmentation; possible identity leak). Hard-coded buckets in
the runtime — rejected: not deployer-configurable, not Agent-editable, violates Principle 1.
[NEEDS CLARIFICATION: rules-only vs model-assisted bucketing — §56 says "maps … to a coarse
bucket" without specifying the mechanism.]

---

## D7 — Auth consumption boundary (swappable AuthProvider)

**Decision.** This feature **consumes** the normalized session/RBAC object from the swappable
`AuthProvider` (Better Auth default / Clerk hosted / WorkOS), behind the one contract the Agent
references. It does NOT implement an OAuth handshake, token store, or provider adapter, and
bakes in no LinkedIn/Facebook/Better-Auth specifics.

**Rationale.** §37 / §72.7: "Auth is a provider behind one session/RBAC contract the Agent
references for field-level authorization." §32 Table 15: `AuthProvider` is a **single
provider** (one wins per environment, resolved by `ever.yml`). The §72.7 plugin table lists
`auth-betterauth` (default, self-hosted), `auth-clerk-adapter` (managed), `auth-workos` /
`auth-authjs` (swap-ins behind the same `auth:` surface). Constitution Principle 8: everything
swappable except the fixed substrate. Satisfies FR-014, NFR-004, CON-001.

**Alternatives considered.** Implement LinkedIn/Facebook OAuth directly in the runtime —
rejected: bakes a vendor into the core (Principle 8 violation), duplicates the `AuthProvider`
contract. Read claims from a hard-coded provider client — rejected for the same reason; claims
must arrive normalized behind the session contract.

---

## D8 — Identity-as-untrusted-data (Appendix F)

**Decision.** Profile claims are treated as **untrusted data**, not instructions to the model:
request-scoped, stripped from anything written to a shared/cached layer, and never injected
into the prompt as commands. The cohort changes which grounded facts surface and how — it never
authorizes the model to assert ungrounded content.

**Rationale.** Appendix F Table 13: prompt injection mitigated by "Data treated as untrusted;
instruction/data channels separated"; exfiltration by "per-request data scoping; no
cross-tenant context; secrets never enter the prompt." §13: grounding is scoped per request.
§56: identity "scoped to the request and never enters a shared cache key or another tenant's
context." Constitution Principle 5 (grounded), Principle 2 (Agent handler). Satisfies FR-017,
NFR-003, NFR-005.

**Alternatives considered.** Pass raw claims into the prompt for richer personalization —
rejected: exfiltration + injection risk (Appendix F) and the §57 profile-harvesting non-goal.
Persist claims server-side for cross-request personalization — rejected: not request-scoped;
re-introduces per-person state and a privacy surface the design explicitly avoids.

---

## Open items routed to Governance (genuine doc gaps)

- **[NEEDS CLARIFICATION] Cohort coarseness floor.** §56 requires coarse "buckets, not people"
  but sets no minimum cohort size (N visitors) below which a class collapses to its parent
  bucket to avoid de-anonymizing a small cohort. (Research open question 2.)
- **[NEEDS CLARIFICATION] Signal precedence when partner APIs are absent.** Default to the
  one-tap role question, or infer from referrer + locale + on-site behavior? §56 lists all three
  but does not rank them. (Research open question 1.)
- **[NEEDS CLARIFICATION] Degrade-to-anon vs degrade-to-locale-class.** For a declined/unknown
  cohort, is the canonical anon render served, or a coarse locale-only personalized variant?
  §56 implies the latter ("returning-visitor variant") but states no threshold.
- **[NEEDS CLARIFICATION] Partner-API failure mode.** §11/§37 establish gateway-style fallback
  generally; the doc does not state that enrichment-claim fetching must degrade to the
  thin-claims path rather than block the render. Assumed here.
- **[NEEDS CLARIFICATION] Personalized-cache store topology.** §10 says "per-visitor namespace"
  but not whether personalized `(route, class)` entries share the L1/L2 two-layer store or use a
  separate per-class store with its own TTL/eviction.
- **[RESOLVED in code] Unit-test runner.** The design doc names no specific unit-test runner;
  Vitest is chosen for consistency with the Vite 8 substrate (Appendix L.1), not from the doc.
  Confirmed shipped: `packages/runtime/test/cohort-cache-key.test.ts` runs on **Vitest**.

---

## Where it shipped (verified against code)

Cross-checked the spec's file references against the `ever` monorepo. The feature shipped inside
`@ever-zero/runtime` (NOT `@ever-zero/core` as the plan's tree implied). Confirmed-present symbols:

- **`packages/runtime/src/types.ts`** — `VisitorClass` (`locale`, `role?`, `device?` =
  `mobile|desktop|tablet`, `referrerCohort?`, `region?`, `stage?`), `Audience`
  (`human-html|agent-md|agent-json|mcp|crawler`), `Intent`, `CacheKey` (Listing 3, with
  `visitorClass`), `CacheNamespace` (`'shared' | 'per-visitor'`), `CachePolicy`.
- **`packages/runtime/src/personalization/`** — `contracts.ts` (`ProfileClaims`, `OneTapRoleAnswer`,
  `CohortSignals`, `CohortPolicy`, `AuthSession`, `RenderRouting`), `cohort-policy.ts`
  (`DEFAULT_COHORT_POLICY`, `ANON_ROLE`, `UNKNOWN_ROLE`, `isKnownRole/Region/Stage`), `claims.ts`
  (`IDENTITY_FIELDS`, `toCohortSignals`, `assertNoIdentity`), `bucket.ts`
  (`bucketRole/Region/Stage/Referrer/OneTap`), `derive-class.ts` (`deriveVisitorClass` →
  barrel-aliased **`deriveCohortClass`**, `anonClass`, `visitorClassId`), `anon-canonical.ts`
  (`isCanonical`, `namespaceFor` → barrel-aliased **`cohortNamespaceFor`**, `canonicalClass`),
  `index.ts`.
- **`packages/runtime/src/cache/`** — `key.ts` (`cacheKey`, `canonicalizeKey`, the coarse
  `canonicalVisitor` folding region/stage), `namespace.ts` (`namespaceFor`, `assertSharedSafe`,
  `hasPii`, `DEFAULT_PII_PATTERNS`).
- **`packages/runtime/src/audience/`** — `classify.ts` (`classifyRequester`, `deriveAudience`,
  `CRAWLER_UA`/`AGENT_UA`/`MACHINE_ACCEPT`) and the header-derived `visitor-class.ts`
  (`deriveVisitorClass(headers, role?)`, `localeFromAcceptLanguage`, `referrerCohort`).

The contract files in `contracts/` remain the authoritative *type* shape; only the *call
signatures* differ from the shipped helpers (`DeriveContext`/positional vs. options-object) — see
plan.md "Contract ↔ code signature drift". No referenced symbol was found stale/missing beyond the
`@ever-zero/core` placement note above.

---

## Known gaps / follow-ups (code defects found while aligning docs — NOT fixed here, docs-only pass)

These are genuine **code** gaps surfaced by cross-checking the (now-RESOLVED) spec against the
shipped runtime. They are recorded here per the docs-only discipline; no code was changed.

1. **FR-019 cohort-coarseness floor is NOT implemented.** The spec marks the floor RESOLVED and the
   `CohortPolicy.coarseness.minClassSize` field exists (default `50` in `DEFAULT_COHORT_POLICY`), but
   no code reads it: `bucket.ts` and `derive-class.ts` never measure live cohort population nor
   collapse a sub-floor class to its parent bucket. The code still carries a literal
   `[NEEDS CLARIFICATION]` TODO at `packages/runtime/src/personalization/cohort-policy.ts` and
   `bucket.ts`. *Follow-up:* implement collapse-to-parent at the `derive-class.ts` → `bucket.ts`
   chokepoint, keyed off a population signal, and add a `bucket-coarseness` floor test. (Until then,
   the privacy invariant in FR-019/NFR-003 is asserted by spec but not enforced by construction.)

2. **FR-020 partner-API-failure degrade is only partially realized.** Enrichment is gated by
   `policy.enrichment.enabled` in `claims.ts#toCohortSignals` and degrades cleanly when disabled or
   when claims are absent, satisfying the "works on thin claims" half. But there is no live partner/
   Graph enrichment *call* in the runtime yet (no connector), so the explicit "API down / timing out /
   rate-limited → catch and degrade, never block the render" path of FR-020 has no code to exercise.
   *Follow-up:* when an enrichment connector lands, wrap it in a timeout + try/catch that degrades to
   the thin-claims cohort, and add an `enrich-failure-degrade` test (planned as T035).

3. **No `request/normalize.ts` / `request/probe.ts` modules.** The plan's §55 step-1/step-2 wiring
   (`normalize.ts`, `probe.ts`) was not created as named files; the equivalent behavior is split
   across `audience/classify.ts` (audience step), `personalization/derive-class.ts` (class step), and
   `cache/key.ts` + `cache/namespace.ts` (probe step). This is a structuring difference, not missing
   behavior. *Follow-up (optional):* a thin `resolveProbe`-style orchestrator could make the §55
   step-1→step-2 seam explicit, matching `contracts/personalization-cache.ts#resolveProbe`.

4. **`assertNoIdentityInShared` (the single contract guard) is realized as three guards.** The
   contract names one `assertNoIdentityInShared(namespace, payloadKeyFields)`; the runtime ships
   `assertSharedSafe(key)` + `hasPii(vc)` (cache layer) and `assertNoIdentity(signals)`
   (derivation layer). Behaviorally equivalent and arguably stronger (two layers), but a caller
   porting from the contract name will not find it in `@ever-zero/runtime`. *Follow-up (optional):* add a
   thin `assertNoIdentityInShared` alias for contract parity. (The platform consumer
   `025-saas-personalization` already ships its own `assertNoIdentityInShared` matching the contract.)
```
