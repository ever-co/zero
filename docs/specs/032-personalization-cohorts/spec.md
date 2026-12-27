# Feature Specification: Login personalization via cohorts

**Feature Key**: `032-personalization-cohorts` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §56 (Personalization, i18n & visitor classes — "a login can set the class"; cohort-level personalization; personalization without a combinatorial explosion), §10 (the caching subsystem — `cacheKey` Listing 3; `visitorClass # anon | segment; NEVER raw PII in shared cache`; shared-vs-per-user; crawler responses use the shared cache), §55 (the request lifecycle — arrive → normalize to route + intent + audience + visitor class → cache probe), §37 / §72.7 (auth is a provider behind one session/RBAC contract — `AuthProviderRef`, Better Auth default / Clerk / WorkOS adapters), §32 (providers vs contributions — `AuthProvider`, `CacheProvider`, `RenderEngine` are single providers; Table 15), §12.1 (the server-optional client tier — in-browser classification & light personalization), §57 (Non-goals — "Not a profile-harvesting tool"), §66.2 (the closer — "Sign in with LinkedIn/Facebook and the same `/jobs` route renders a skin and ordering for your cohort … cached per `(route, class)` so the next similar visitor reuses it"). Constitution: Principle 2 (Agent is the request handler), Principle 4 (cache-first), Principle 5 (no hallucinated facts — grounded), Principle 8 (everything swappable except the fixed substrate), Principle 11 (stable, crawlable URLs). Research brief: the design (Part B — login-personalized skin with cohort reuse).

## Summary

A visitor authenticates with a thin OAuth/OIDC provider (LinkedIn / Facebook). From the
claims that provider *actually* returns — for the free scopes that is essentially
`name, locale, email, picture` (LinkedIn) or id+name+picture (Facebook), nothing richer —
Ever Zero derives a **coarse visitor class** (a cohort), not a per-person variant. Because the
free scopes are deliberately thin, the cohort is built from `locale` + `referrer` + an
**optional one-tap role question**, with richer claims (headline→role, industry→interest)
folded in *only* when the deployer holds partner/Graph approval. The Agent then renders the
route with the visitor class as one more grounding input — reordering and filtering content
(surface backend roles first), swapping theme tokens for a skin, and adjusting copy/tone.

The render is cached per `(route, visitor-class)` so the first EU-senior-backend visitor
pays one render and every similar visitor is a **cache hit** — personalization without a
combinatorial variant matrix. The identity-bearing claims stay **request-scoped** and MUST
NEVER enter a shared cache key; anonymous and crawler requests resolve to the **canonical
(anon) render** on the shared cache so the site stays indexable. This feature covers the
visitor-class derivation, the cohort cache-key contribution, the request-scoped identity
boundary, and the crawler/anon canonical-render rule. It does NOT cover the auth provider
adapters themselves (Better Auth / Clerk — those are `AuthProvider` plugins) or the cache
engine (`CacheProvider`).

## User Scenarios & Testing

### Primary user story

As a visitor to an Ever Zero-generated site (e.g. a jobs site), I want to sign in with LinkedIn or
Facebook and have the page adapt to people like me — my locale, my role's content surfaced
first, a matching skin — without the site harvesting or storing my full profile, and without
the deployer having to pre-build a page per person. As the site deployer, I want that
adaptation to cost a first-request render per *cohort* (not per person), to stay correct and
cacheable, and to never leak one visitor's identity into another visitor's cached render or
into a crawler's indexable page.

### Acceptance Scenarios

1. **Given** an anonymous visitor (no session) requests `/jobs`, **When** the runtime resolves the request, **Then** the visitor class is the coarse `anon` bucket (locale/device/referrer only, no identity), and the response is served from / written to the **shared** cache under `(route, intent, audience, anon-class, versions)` (§10, §56).

2. **Given** a visitor authenticates via LinkedIn with only the free OIDC claims (`name, locale, email, picture`), **When** Ever Zero derives the visitor class, **Then** the class is built from `locale` + `referrer` + (if answered) the one-tap role — and NO identity-bearing claim (`name`, `email`, `sub`, `picture`) is part of the class or the cache key (§56, Appendix F).

3. **Given** a visitor has answered the optional one-tap "what role are you hiring/applying for?", **When** the Agent maps that answer plus `locale`+`referrer` to a cohort, **Then** the cohort is a coarse bucket (e.g. `{role: backend-eng, region: EU, stage: senior}`) and the `/jobs` render reorders backend roles first, applies the EU locale, and swaps to a matching skin (§56, §66.2).

4. **Given** a first EU-senior-backend visitor has rendered `/jobs` (a cache miss that paid one render), **When** a second, *different* EU-senior-backend visitor requests `/jobs`, **Then** the second request is a **cache hit** on `(route=/jobs, class=eu-senior-backend, …versions)` — no new render, no per-person variant (§56 "the second EU-senior-backend visitor is a cache hit, not a new build").

5. **Given** a deployer **without** partner/Graph approval, **When** a visitor signs in, **Then** the system derives role/interest only from `locale` + `referrer` + the optional one-tap role, and MUST NOT assume or require headline/company/industry claims (research brief "the design must not assume them").

6. **Given** a deployer **with** partner/Graph approval that returns richer claims (e.g. `headline`, `industry`), **When** a visitor signs in, **Then** those claims feed the *same coarse bucketing* (headline→role bucket, industry→interest bucket) and still resolve to a coarse class — the cache key gains no per-person dimension (§56, research brief).

7. **Given** a search-engine crawler (audience = `crawler`) requests `/jobs`, **When** the runtime resolves the request, **Then** it is served the **canonical (anon) render** from the shared cache, identical to the anonymous human-HTML render's content, so the page stays crawlable and indexable (§10 shared-vs-per-user, Principle 11, research open question 4).

8. **Given** a personalized render is produced for a cohort, **When** it is written to cache, **Then** it is written under a **per-visitor-class namespace** that keeps identity-bearing data out of the shared layer, and the shared (anon/crawler) layer is never polluted with a personalized render (§10 "personalized responses use a per-visitor namespace and must keep PII out of shared layers").

9. **Given** a cohort whose live population is below the configured minimum cohort-size floor `N`, **When** the class is computed, **Then** the system MUST collapse that class to its **parent bucket** (the next-coarser class, ultimately `locale`-only then `anon`) so no class ever identifies an individual, and the collapsed class is what keys the cache (privacy by construction + cache hit-rate, §56). [RESOLVED — see FR-019: configurable minimum cohort-size floor.]

10. **Given** the visitor class is derived, **When** the Agent renders, **Then** the class is an input to the **same** Agent + the **same** render kit (a render input, not a separate codebase) — reordering/filtering/skin/copy are all generated on demand and validated like any other output (§56 "who and in what context is just more input", Principle 2, Principle 3).

11. **Given** a bad personalized render lands for one cohort, **When** it is observed, **Then** its blast radius is exactly that one cohort's cached entry, and reverting/invalidating that one class restores it without affecting other classes or the anon/crawler render (§56 "the blast radius of a bad render stays small").

12. **Given** a visitor declines the one-tap role question and the provider returns only thin claims, **When** the class is derived, **Then** the system still produces a usable coarse class from `locale` + `referrer` alone (degrading gracefully to a returning-visitor / locale-only variant, §56 "coarse … bounded by the visitor class").

13. **Given** a deployer with partner/Graph approval but the partner/enrichment API is unavailable (down, rate-limited, timing out) at request time, **When** the runtime derives the visitor class, **Then** it MUST degrade gracefully to the coarse `locale + referrer (+ optional one-tap role)` cohort and proceed with the render — it MUST NOT block, error, or stall the render waiting on enrichment — and identity-bearing claims stay request-scoped throughout (gateway-style fallback discipline, §11/§37; §56). [RESOLVED — see FR-020: partner-API-failure degrade.]

### Edge Cases

- A visitor's `locale` claim is absent or malformed — the class falls back to the request-derived locale (Accept-Language / route prefix) or the `anon` default; identity is still never keyed. [Mechanism present in §56 "locale in the intent"; exact precedence order unspecified.]
- Two different cohorts would, after bucketing, collapse to the same coarse class — that is *correct* (they share one cached render); cohort coarseness is a feature, not a collision to resolve (§56).
- A personalized render is requested for a route that has no anonymous canonical baseline yet — the anon/crawler canonical render must still be derivable independently so crawlers are never served (or able to trigger) a personalized variant (Principle 11; research open question 4).
- The one-tap role answer is adversarial / nonsense — the Agent maps it to the nearest coarse bucket or to `unknown-role`; a free-text answer MUST NOT become a per-person cache dimension (bounded buckets only, §56).
- A deployer has partner approval but the partner API is rate-limited/down at request time — the class derivation MUST degrade to the thin-claims path (`locale`+`referrer`+optional one-tap), never block the render (gateway-style fallback discipline, §11/§37). [RESOLVED — FR-020.]
- A cohort's live population drops below the configured floor `N` — the class MUST collapse to its parent bucket (coarser class → `locale`-only → `anon`) before it keys the cache, so a sparse class can neither de-anonymize a person nor fragment the cache. [RESOLVED — FR-019.]
- Identity claims must never reach the model prompt as instructions — they are data, scoped to the request, stripped before anything shared is written (Appendix F prompt-injection / exfiltration mitigations).

## Requirements

### Functional Requirements

- **FR-001**: The runtime MUST derive a **visitor class** (a coarse cohort bucket) for every request as part of request normalization (route + intent + audience + visitor class), per §55 step 1 and §56.

- **FR-002**: For an anonymous request (no authenticated session), the visitor class MUST be the coarse `anon` bucket composed only of non-identifying signals (locale, device, referrer cohort) and MUST resolve against the **shared** cache (§10, §56).

- **FR-003**: When a visitor authenticates via an OAuth/OIDC provider, the system MUST derive the cohort from the claims the provider **actually returns**, and MUST treat the free scopes as thin — `name, locale, email, picture` for LinkedIn; id/name/picture for Facebook — never assuming richer fields are present (§56, research brief).

- **FR-004**: The cohort derivation MUST use `locale` + `referrer` + an **optional one-tap role question** as its baseline signals, and MUST produce a usable coarse class even when the role question is unanswered (locale+referrer only) (§56, FR/edge "declines the one-tap").

- **FR-005**: When (and only when) the deployer holds partner/Graph approval, richer claims (e.g. headline→role, industry→interest) MAY feed the **same coarse bucketing**; enriched claims MUST NOT add a per-person dimension to the class or cache key (§56, research brief).

- **FR-006**: The visitor class MUST be a **coarse bucket** (e.g. `{role, region, stage}`), never a per-individual identifier; a free-text or adversarial one-tap answer MUST be mapped to a bounded bucket (or `unknown-*`), never carried verbatim into the class (§56 "a coarse, privacy-preserving bucket … rather than an individual identity").

- **FR-007**: The visitor class MUST be a contributing field of the cache key alongside `route, resolvedIntent, audience, dataVersion, modelVersion, kitVersion` (§10 Listing 3), such that the cached render is keyed per `(route, visitor-class, …versions)`.

- **FR-008**: Identity-bearing claims (`sub`, `name`, `email`, `email_verified`, `picture`, raw provider tokens) MUST remain **request-scoped** and MUST NEVER enter a shared cache key, a shared cache value, or another request's context (§56, §10 "NEVER raw PII in shared cache", Appendix F).

- **FR-009**: Personalized renders MUST be written under a **per-visitor-class namespace** that keeps PII out of the shared layer; the shared (anonymous/crawler) cache layer MUST NOT be polluted by a personalized render (§10 "personalized responses use a per-visitor namespace").

- **FR-010**: A request whose audience is `crawler` (and, by default, any anonymous human request) MUST be served the **canonical (anon) render** from the shared cache, so the URL stays crawlable and indexable; a crawler MUST NOT receive or be able to trigger a personalized variant (§10 shared-vs-per-user, Principle 11, research open question 4).

- **FR-011**: The same render MUST be reusable across **all** visitors of one class: the first request of a `(route, class)` pair pays one render (a cache miss); every subsequent same-class request is a cache hit — no variant is built ahead of time (§56 "personalization without a combinatorial explosion").

- **FR-012**: The visitor class MUST be consumed as an ordinary **render input** to the same Agent and the same render kit — driving reordering/filtering, theme-token (skin) selection, and copy/tone — never a separate code path or a forked component set (§56, Principle 2, Principle 8).

- **FR-013**: Personalization MUST range from coarse (a returning-visitor / locale-only variant) to fine (a role-specific ordering), **bounded** by the visitor class so the cache stays effective and a bad render's blast radius is one cohort (§56).

- **FR-014**: Authentication itself MUST be obtained through the swappable `AuthProvider` (Better Auth default / Clerk / WorkOS), behind the one session/RBAC contract the Agent references; this feature MUST consume that session, not re-implement an auth provider (§37, §72.7, Principle 8).

- **FR-015**: The visitor-class derivation MUST be expressible as a policy/configuration that maps available signals → coarse bucket, so a deployer can declare the cohort dimensions (e.g. which roles/regions/stages exist) without writing code — declarative, Agent-editable (Principle 1, §56 "just more input").

- **FR-016**: Localization MUST be handled as a `locale` dimension of the class/intent: one data set renders many languages, cached per `(route, locale[, class])`, with no duplicated page tree (§56 "Localization is a locale in the intent").

- **FR-017**: Identity-bearing claims MUST be treated as untrusted data, never as instructions to the model, and MUST be stripped from anything written to a shared/cached layer (Appendix F prompt-injection & exfiltration mitigations; §13 grounding scoped per request).

- **FR-018**: When the optional one-tap role question is offered, classifying the answer into a bucket MAY run in the cheap/client tier (in-browser or small-model classification) but MUST still be policy-gated and MUST resolve to the same bounded bucket set (§12.1, §56).

- **FR-019 (cohort-coarseness floor)**: The cohort policy MUST declare a **configurable minimum cohort-size floor `N`**. When a derived class's live population is below `N`, the runtime MUST **collapse it to its parent bucket** — the next-coarser class along the policy hierarchy (e.g. `{role, region, stage}` → `{role, region}` → `{locale}` → `anon`) — and the collapsed (coarser) class is what is used to key the cache. This MUST hold by construction so a sparse class can never de-anonymize an individual and never fragments the cache into per-person entries. *Rationale: §56 requires classes be "buckets, not people" but sets no numeric floor; a configurable `N` makes the privacy invariant enforceable and simultaneously protects cache hit-rate by preventing low-population classes from each paying their own render. The floor is a property of the declarative cohort policy (FR-015), so deployers tune it per dataset without code (resolves the §56 / research open-question-2 gap).*

- **FR-020 (partner-API-failure degrade)**: When enrichment depends on a partner/Graph API and that API is unavailable at request time (down, rate-limited, timing out, or returning an error), the class derivation MUST **degrade gracefully** to the coarse `locale + referrer (+ optional one-tap role)` cohort and continue the render. Enrichment MUST be best-effort: the runtime MUST NOT block, fail, or stall the render waiting on enrichment, and the visitor MUST receive the coarse-cohort render rather than an error or the anon render. Identity-bearing claims remain **request-scoped** throughout the degrade path and MUST NOT leak into a shared key/value. *Rationale: §11/§37 establish gateway-style fallback for providers generally; this applies that discipline specifically to enrichment claims, keeping availability and the "never block the render" cache-first posture (Principle 4) intact while honoring the honest-seam / not-a-profile-harvesting-tool stance (§57, NFR-007) — enrichment failing simply returns the same coarse experience an unapproved deployer already gets (resolves the §11/§37 ↔ auth-claims gap, research-aligned).*

> **Implementation status (verified against `packages/runtime`).** FR-019 and FR-020 are
> RESOLVED as *decisions* (Governance), and their declarative surface ships — `CohortPolicy.coarseness.minClassSize`
> (default 50) and the `enrichment.enabled` gate exist. However the *enforcement code* is not yet
> complete: (a) no collapse-to-parent logic reads `minClassSize` (FR-019), and (b) there is no live
> partner-enrichment connector with a timeout/error-catch path (FR-020) — enrichment is currently
> consumed-only-if-present and degrades when disabled/absent, which covers the thin-claims half of
> FR-020 but not the "API down/timing-out → catch and degrade" half. These are tracked as code
> follow-ups in `research.md` ("Known gaps / follow-ups") and `tasks.md` (T018/T019/T035). The spec
> requirements stand as the target; this note prevents the RESOLVED markers from being read as
> "shipped and enforced." NOTHING is removed.

### Non-Functional Requirements & Constraints

- **NFR-001 (Constitution Principle 4 — cache-first):** Personalization MUST NOT defeat the cache. Coarse cohorts keep hit-rate high; the cohort is a *key dimension*, not a per-request bypass of the cache-first pipeline. Most same-class traffic MUST be served from cache without inference (§10, §56).

- **NFR-002 (Constitution Principle 11 — stable, crawlable URLs):** The personalized layer MUST live behind the same stable URL; the crawler/anon canonical render keeps the HTML projection indexable with structured data. A personalized variant MUST NOT change the URL or break shareability (§10, §66.2).

- **NFR-003 (privacy by construction — Appendix F / §56):** Classes are buckets, not people. Identity-bearing data is request-scoped and never enters a shared cache key or another tenant's context. The system MUST be defensible against the explicit "not a profile-harvesting tool" non-goal (§57): it personalizes from a coarse, consented cohort and the claims the provider actually returns — it does not scrape or assume full profiles.

- **NFR-004 (Constitution Principle 8 — swappable):** The auth provider, the cache engine, and the render engine are all swappable providers behind typed tokens (`AuthProviderRef`, `CacheProviderRef`, `RenderEngineRef`). This feature MUST NOT bake in LinkedIn/Facebook/Better Auth specifics; it consumes normalized claims behind the `AuthProvider` session contract and contributes a class to the cache key (§32, §37, §72.7).

- **NFR-005 (Constitution Principle 5 — grounded):** Reordering/filtering/copy driven by the cohort MUST stay grounded in the data repo / connected sources and validated — the cohort changes *which* grounded facts are surfaced and *how*, never invents content for a persona (§13, §56).

- **NFR-006 (Constitution Principle 2 & 3 — Agent handler, deterministic output):** The class is an input to the request-time Agent render, recovered to determinism at projection: for a fixed `(route, class, data-version, model-version, kit-version, seed)` the render MUST be reproducible and pinnable as a golden snapshot (§10, §15.2).

- **NFR-007 (consent & honesty):** The one-tap role question and any enrichment MUST be consented; the honest seam (free scopes are thin; rich fields need partner approval or an explicit profile-completion step) MUST be visible in the design — Ever Zero never claims to "read your full LinkedIn for free" (research brief "the honest seam"; §57).

- **NFR-008 (configurable cache-key digest — additive seam, shipped):** The cache-key hash MUST default to a fixed digest (`sha256`) so existing keys are stable, while exposing the digest algorithm as an OPTIONAL deploy-time constant (`cacheKey(key, algorithm?)`, `CacheHashAlgorithm`, `DEFAULT_CACHE_HASH_ALGORITHM` in `packages/runtime/src/cache/key.ts`). Changing the algorithm is itself a cache-busting operation and MUST be a deploy-time constant, never varied per request — so it never weakens the same-class-is-a-hit invariant (FR-011). *Rationale: hardening added an additive seam so a deployment can opt into a longer/faster digest without a runtime change; documented here so the spec stays aligned/ahead of the code.*

- **NFR-009 (PII-shape shared-cache guard — configurable, shipped):** Before any write to the shared layer, the runtime MUST reject a cache key whose coarse visitor-class fields carry raw-PII-shaped values (email-like, long digit runs, raw URLs), via `assertSharedSafe(key, patterns?)` / `hasPii(visitorClass, patterns?)` over a default frozen `DEFAULT_PII_PATTERNS` set (`packages/runtime/src/cache/namespace.ts`). The scanned fields MUST include the cohort buckets folded into the key — `role`, `referrerCohort`, `locale`, `device`, **`region`, `stage`** — so an identity-shaped `region`/`stage` can never reach a shared key unchecked. Supplying custom patterns may only ever flag MORE inputs as unsafe, never fewer. *Rationale: this is the load-bearing FR-008 invariant made enforceable-by-construction with an additive, configurable seam; documented so the spec captures the shipped guard.*

- **NFR-010 (tunable audience/crawler detection & policy resolution — additive seams, shipped):** Crawler/agent/human classification MUST default to the built-in `CRAWLER_UA` / `AGENT_UA` / `MACHINE_ACCEPT` patterns while accepting OPTIONAL overrides (`ClassifyOptions` on `classifyRequester`/`deriveAudience`, `packages/runtime/src/audience/classify.ts`), so a deployment can widen detection (e.g. a new crawler UA) WITHOUT forking the module — keeping the crawler→canonical rule (FR-010) correct as the bot landscape changes. Likewise the per-route cache policy resolver accepts an OPTIONAL `PolicyResolverOptions` (`defaultSemanticThreshold`) so the conservative L2 fallback is tunable in one place. *Rationale: additive configuration seams added during hardening; documented so the spec stays aligned/ahead.*

- **CON-001 (scope boundary):** This feature owns the **visitor-class derivation policy**, the **cohort cache-key contribution**, the **request-scoped identity boundary**, and the **crawler/anon canonical-render rule**. It does NOT own: the `AuthProvider` adapter implementations (separate plugins), the `CacheProvider` engine, the render kit, or the partner-API connectors. Those are integration points consumed here.

### Key Entities

- **Visitor class (cohort)** — a coarse, privacy-preserving bucket (`{locale, role?, region?, stage?, device?, referrerCohort?}`) that keys personalization and the cache. The `anon` class is the default. Never an individual identity (§56, glossary "Visitor class").

- **Profile claims (request-scoped)** — the claims the OAuth/OIDC provider returns this request: free-scope (`name, locale, email, email_verified, picture, sub, iss, aud, …`) and, only with partner approval, richer (`headline, industry, company`). Identity-bearing fields are request-scoped and never keyed/shared (§56, research brief, Appendix F).

- **Cohort signal set** — the *non-identifying* signals the class is actually derived from: `locale`, `referrer`, the optional one-tap role answer, device, and (if approved) bucketed richer claims. This is the only thing that flows into the class (§56).

- **One-tap role answer** — an optional, consented coarse self-declaration ("hiring backend?" / "applying for backend?") the Agent maps to a bounded role bucket; never carried verbatim into the class (§56, research open question 1).

- **Cohort policy (declarative)** — the deployer-declared mapping of available signals → the finite set of coarse buckets (which roles/regions/stages exist), the **parent-bucket hierarchy** classes collapse along, and the **configurable minimum cohort-size floor `N`** (FR-019). Declarative, Agent-editable; the kernel/runtime reads it (Principle 1, §56).

- **Cache key (with visitor class)** — `hash(route, resolvedIntent, audience, visitorClass, dataVersion, modelVersion, kitVersion)`; the visitor-class field is the only personalization dimension and is always coarse (§10 Listing 3).

- **Canonical (anon) render** — the shared-cache render served to anonymous humans and crawlers; the indexable baseline that keeps the URL crawlable (§10, Principle 11).

- **AuthProvider session** — the normalized session/RBAC object produced by the swappable `AuthProvider` (Better Auth / Clerk / WorkOS) that this feature consumes to obtain claims; not implemented here (§37, §72.7).

## Out of Scope

- The `AuthProvider` adapter implementations (Better Auth local, Clerk hosted, WorkOS, Auth.js) and the OAuth handshake/token storage — separate plugins behind `AuthProviderRef` (§37, §72.7).
- The `CacheProvider` engine (unstorage drivers, the two-layer L1/L2 exact+semantic store) and the cache invalidation machinery — this feature only *contributes a field to the key* and the per-class namespace rule (§10, separate feature).
- The render kit, the skin/theme-token system, and the JobsBoard / job-card components themselves — this feature feeds a class to the render, it does not define the components (§58, §72; the jobs-site example is feature `033` Part A).
- Partner/Graph API connectors (LinkedIn Talent/Marketing, Facebook Graph beyond `public_profile`) — enrichment integrations behind a data source / auth scope, consumed if present, never required (research brief).
- PDF/Markdown extraction and the self-updating jobs site (research Part A) — a separate feature; this is Part B only.
- The exact UI/placement of the one-tap role prompt and the consent dialog copy — a kit/UX concern; this spec requires it exists, is consented, and produces a bounded bucket.
- The HOW: the claim-normalization mechanism, the bucketing classifier (rules vs small model vs client tier), the cache-namespace implementation, and the cohort-floor algorithm — deferred to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc section (§56, §10, §55, §37, §32, §12.1, §57) or a constitution principle — no invented behavior.
- [ ] The cohort-not-individual rule is central: the class is always a coarse bucket; identity stays request-scoped and never keys a shared cache entry.
- [ ] The thin-scopes reality is honored: derivation works from `locale`+`referrer`+optional one-tap and does NOT assume rich claims; enrichment is opt-in behind partner approval.
- [ ] Cache discipline is captured: visitor class is a key field (§10 Listing 3); same-class = cache hit; personalized renders use a per-class namespace; anon/crawler use the shared canonical render.
- [ ] Crawlability/SEO is preserved: crawlers get the canonical (anon) render; the URL is unchanged (Principle 11).
- [ ] Personalization is a render input to the same Agent + same kit (Principle 2), grounded (Principle 5), and deterministic at projection (Principle 3).
- [ ] Auth is consumed via the swappable `AuthProvider`, not re-implemented (Principle 8); no LinkedIn/Facebook/Better-Auth specifics are baked in.
- [ ] The "not a profile-harvesting tool" non-goal (§57) is demonstrably honored; the honest seam is explicit (NFR-007).
- [ ] No HOW (classifier choice, cache internals, namespace mechanics) appears in requirements; all implementation is deferred to the plan.
- [ ] The shipped additive hardening seams are captured as requirements: configurable cache-key digest (NFR-008), the configurable PII-shape shared-cache guard incl. region/stage (NFR-009), and tunable audience/crawler detection + policy resolution (NFR-010).
- [ ] The implementation-status note is present so RESOLVED FR-019/FR-020 decisions are not misread as enforced-in-code; the code follow-ups are tracked in research.md and tasks.md.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine doc gaps, not avoidable omissions.

## Clarifications

- [RESOLVED — Governance] **Minimum cohort size / coarseness floor.** The cohort policy declares a **configurable minimum cohort-size floor `N`**; below `N` live population, a class collapses to its parent bucket (next-coarser class → `locale`-only → `anon`), and the collapsed class keys the cache. This avoids de-anonymizing small cohorts and keeps cache hit-rate high. See **FR-019** and acceptance scenario 9.
- [NEEDS CLARIFICATION: Role/interest source when partner APIs are absent — default to the one-tap role question, or infer purely from referrer + locale + on-site behavior? §56 lists all three signals but does not rank them. Research open question 1.]
- [NEEDS CLARIFICATION: Whether a low-confidence / unanswered cohort renders the canonical anon variant or a "best-guess locale-only" personalized variant — i.e. the precedence between "degrade to anon" and "degrade to coarse locale class." §56 implies the latter ("coarse … returning-visitor variant") but does not state the threshold.]
- [RESOLVED — Governance] **Partner-API failure mode at request time.** On partner/enrichment-API failure (down, rate-limited, timing out, erroring), class derivation MUST degrade gracefully to the coarse `locale + referrer (+ optional one-tap role)` cohort and proceed — never block the render. Enrichment is best-effort; identity stays request-scoped throughout. See **FR-020** and acceptance scenario 13.
- [NEEDS CLARIFICATION: Whether an authenticated visitor's personalized `(route, class)` entry is part of the same L1/L2 two-layer cache as anon or a separate per-class store with its own TTL/eviction policy. §10 says "per-visitor namespace" but not the store topology.]
