# Tasks: Login personalization via cohorts

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: `packages/core` (the `VisitorClass` / `ProfileClaims` / `CohortPolicy` / `AuthSession` contract types + the `cacheKey` field set) and `packages/runtime` (the visitor-class derivation, the cohort cache-key contribution, the per-class namespace + identity boundary, and the crawler/anon canonical-render rule, wired into request normalization §55). The `AuthProvider` adapters (`packages/plugins/auth-*`), the `CacheProvider` engine, the render kit, and partner-API connectors live in other features and are out of scope here.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its Phase C implementation begins. Phase C makes them green.
>
> **Status reconciliation (verified against `packages/runtime`).** The feature shipped inside `@ever-zero/runtime` rather than split across `@ever-zero/core` + `@ever-zero/runtime` as Phase A/C below assumed; the contract types live in `packages/runtime/src/types.ts` and `packages/runtime/src/personalization/contracts.ts` (NOT `@ever-zero/core`). The many small Phase-B test files were consolidated into one spec, `packages/runtime/test/cohort-cache-key.test.ts`, plus `cache-key.test.ts` / `audience-classify.test.ts` / `two-layer-cache.test.ts`. Tasks are marked `[x]` when their *behavior* shipped (regardless of the file split), `[~]` when partially shipped, and left `[ ]` when genuinely outstanding. **No task is removed**; where a task's planned file was not created as-named, the actual landing site is noted inline. New tasks T038–T044 capture the additive hardening seams (NFR-008/009/010) and the FR-019/FR-020 code follow-ups surfaced during alignment.

---

## Phase A — Setup (contract types, policy schema, scaffolding)

- **T001** [x] Add the personalization contract types to `@ever-zero/core` — create `packages/core/src/personalization/visitor-class.ts`, `cohort-policy.ts`, `claims.ts` mirroring `contracts/visitor-class.ts` (`VisitorClass`, `RoleBucket`/`RegionBucket`/`StageBucket`, `ProfileClaims`, `CohortSignals`, `OneTapRoleAnswer`, `CohortPolicy`). Types only; NO OAuth SDK, NO vendor dep (§43 "core carries no vendor dependency", NFR-004). *AS SHIPPED: the types landed in `@ever-zero/runtime` instead — `packages/runtime/src/types.ts` (`VisitorClass`) and `packages/runtime/src/personalization/contracts.ts` (`ProfileClaims`/`OneTapRoleAnswer`/`CohortSignals`/`CohortPolicy`). `@ever-zero/core` was not used; behavior delivered, placement differs (see research.md "Where it shipped"). No vendor dep was introduced.*

- **T002** [x] [P] Add the consumed auth + cache contract types to `@ever-zero/core` — `packages/core/src/auth/session.ts` (`AuthSession` per §37/§72.7) and extend/confirm `packages/core/src/cache/cache-key.ts` so `CacheKeyInput` carries `visitorClass` (§10 Listing 3, FR-007). Import the `AuthProvider` session as a type only. *AS SHIPPED: `AuthSession` lives in `packages/runtime/src/personalization/contracts.ts`; `CacheKey` (with `visitorClass`) lives in `packages/runtime/src/types.ts`. Behavior delivered in the runtime, not `@ever-zero/core`.*

- **T003** [x] [P] Vendor the cohort-policy JSON Schema — copy `docs/specs/032-personalization-cohorts/contracts/cohort-policy.schema.json` to a bundled location under `packages/runtime/src/personalization/` (or reference it) so the runtime can validate the declarative policy before render (FR-015, Principle 1). *AS SHIPPED: the policy shape is enforced in code via `DEFAULT_COHORT_POLICY` + `isKnownRole/Region/Stage` (`personalization/cohort-policy.ts`); the JSON Schema in `contracts/` is the authoritative declarative validator. A bundled copy under `src/` is optional — see T027.*

- **T004** [~] [P] Add the runtime source-tree scaffolding — stub files (throwing `not implemented`) at `packages/runtime/src/personalization/{derive-class,bucket,enrich,anon-canonical}.ts`, `packages/runtime/src/cache/{key,namespace}.ts`, and touch points in `packages/runtime/src/request/{normalize,probe}.ts`, so Phase B tests compile and fail. *AS SHIPPED: `personalization/{derive-class,bucket,anon-canonical}.ts` + `cache/{key,namespace}.ts` exist (real, not stubs). There is NO separate `enrich.ts` (enrichment folds inline in `claims.ts#toCohortSignals` + `derive-class.ts`) and NO `request/{normalize,probe}.ts` (the §55 step-1/2 wiring is split across `audience/classify.ts` + `personalization/*` + `cache/*`). See research.md follow-up #3.*

- **T005** [x] [P] Add shared test fixtures under `packages/runtime/test/fixtures/` — a thin-claims id_token (`{sub,name,email,picture,locale}`), a partner-enriched claims set (`+headline,+industry`), a `CohortPolicy` fixture, a crawler-UA request, and an anonymous request. Mirrors quickstart §1–7. *AS SHIPPED: the equivalent fixtures are inline in `packages/runtime/test/cohort-cache-key.test.ts` (thin claims, enriched claims, `DEFAULT_COHORT_POLICY`, crawler/anon paths) rather than a separate `fixtures/` dir.*

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Derivation + bucketing tests

- **T006** [x] [P] Write `packages/runtime/test/derive-class.test.ts` — `deriveVisitorClass` on thin claims returns a coarse `VisitorClass` built from `locale`+`referrer`+optional one-tap; NO identity-bearing value (`sub`/`name`/`email`/`picture`) appears on the class (FR-001..004, FR-008, acceptance #2, #3; quickstart §2–3). Must fail (stub throws). *AS SHIPPED: covered by `cohort-cache-key.test.ts` describe-block "the identity boundary" + "deriveVisitorClass — a coarse class, never an identity".*

- **T007** [~] [P] Write `packages/runtime/test/bucket-coarseness.test.ts` — a free-text/adversarial one-tap answer maps to a bounded bucket (or `unknown-role`) and is NEVER carried verbatim; every emitted bucket is drawn from the `CohortPolicy` set; a sub-floor cohort collapses to its parent (FR-006, NFR-003, acceptance #9; quickstart §3). Encode the `[NEEDS CLARIFICATION]` floor as a TODO/skipped assertion. *AS SHIPPED: bucketing/adversarial-answer/closed-set assertions covered by `cohort-cache-key.test.ts` describe-block "bucketing". The sub-floor collapse (FR-019) is NOT covered — the collapse logic is not implemented (see research.md follow-up #1, new task T042).*

- **T008** [x] [P] Write `packages/runtime/test/enrich-optional.test.ts` — with `enrichment.enabled=false`, rich claims are ignored and derivation still yields a usable class; with `enabled=true`, `headline→role` / `industry→interest` fold into the SAME coarse buckets and add no per-person dimension (FR-005, acceptance #5, #6; quickstart §7). Must fail. *AS SHIPPED: covered by `cohort-cache-key.test.ts` "enrichment is OFF by default …" assertions.*

- **T009** [x] [P] Write `packages/runtime/test/anon-default.test.ts` — an unauthenticated request yields the `anon` class (locale/device/referrer only) and resolves to the `shared` namespace (FR-002, acceptance #1; quickstart §1). Must fail. *AS SHIPPED: covered by `cohort-cache-key.test.ts` ("anon is the default when there is no session"; crawler/anon → shared).*

### Cache-key + identity-boundary tests

- **T010** [x] [P] Write `packages/runtime/test/cache-key-class.test.ts` — `cacheKey` includes `visitorClass`; two DIFFERENT visitors of the SAME coarse class produce the SAME key (a cache hit); a different class produces a different key (FR-007, FR-011, acceptance #4; quickstart §4). Must fail. *AS SHIPPED: covered by `cohort-cache-key.test.ts` "the cache-key contribution …" describe-block (same-class hit, different-cohort miss, region/stage join the key) plus `cache-key.test.ts`.*

- **T011** [x] [P] Write `packages/runtime/test/identity-boundary.test.ts` — `assertNoIdentityInShared('shared', …)` throws when any of `sub`/`name`/`email`/`email_verified`/`picture`/raw-token/free-text-one-tap appears in a shared key/value, and passes for coarse-only fields; PII is stripped before any shared write (FR-008, FR-017, §10, Appendix F; quickstart §6). Must fail. *AS SHIPPED: realized as `assertNoIdentity(signals)` (`cohort-cache-key.test.ts`) at the derivation layer + `assertSharedSafe(key)` / `hasPii(vc)` at the cache layer (`cache-links-hardening.test.ts` / `two-layer-cache.test.ts`). The contract name `assertNoIdentityInShared` itself is not in `@ever-zero/runtime` — see new task T044.*

- **T012** [x] [P] Write `packages/runtime/test/namespace.test.ts` — a personalized render routes to `class:<coarse-id>` (derived from the class only, never identity) and NEVER to `shared`; the shared layer is never polluted with a personalized variant (FR-009; quickstart §6). Must fail. *AS SHIPPED: covered by `cohort-cache-key.test.ts` "crawler/anon → shared canonical render + per-class namespace" (`cohortNamespaceFor` → `class:${visitorClassId(vc)}`; anon class collapses to shared).*

### Crawler / canonical-render tests

- **T013** [x] [P] Write `packages/runtime/test/crawler-canonical.test.ts` — audience `crawler` (and anonymous human by default) resolves to the canonical (anon) render on the `shared` cache; a crawler cannot receive or trigger a personalized variant; the URL is unchanged (FR-010, NFR-002, acceptance #7, Principle 11; quickstart §5). Must fail. *AS SHIPPED: covered by `cohort-cache-key.test.ts` "a crawler ALWAYS resolves to the shared canonical render …" + the audience classification in `audience-classify.test.ts` (`deriveAudience` → `crawler`).*

### Policy-validation test

- **T014** [~] [P] Write `packages/runtime/test/cohort-policy.test.ts` validating fixtures against `contracts/cohort-policy.schema.json` — valid policies pass; a free-form (non-enum) bucket, a missing `coarseness`, or `enrichment` defaulting non-false fails; the policy is declarative data, not code (FR-015, Principle 1). Must fail. *AS SHIPPED: the closed-set invariant is enforced + tested via `isKnownRole/Region/Stage` in `cohort-cache-key.test.ts`; a dedicated JSON-Schema validation test against `cohort-policy.schema.json` is not yet present (see T027).*

### Integration test

- **T015** [~] Write `packages/runtime/test/request-personalization.test.ts` end-to-end across §55 step 1→2 — `normalize()` derives the class, `resolveProbe()` returns `{key, namespace}`; assert the anon path → shared/canonical, the authenticated cohort path → per-class namespace + class-keyed render, and the same-class second request → hit (FR-001, FR-007, FR-010, FR-011; quickstart §1–6). Depends on fixtures (T005) and the unit specs (T006–T014) existing red. *AS SHIPPED: the step-1→2 path is exercised end-to-end across `cohort-cache-key.test.ts` (derive → key → namespace, same-class hit, crawler/anon → shared) but not via a single `normalize()`/`resolveProbe()` orchestrator (those modules were not created — see research.md follow-up #3). The assertions exist; the single integration file does not.*

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/core` contracts (no runtime dependency — implement first)

- **T016** [x] Implement the personalization contract types in `packages/core/src/personalization/*` and `packages/core/src/auth/session.ts` + `cache/cache-key.ts` per `contracts/visitor-class.ts` + `contracts/personalization-cache.ts` (the `VisitorClass` coarse-bucket types, `ProfileClaims` identity-bearing markers, `CohortPolicy`, `AuthSession`, `CacheKeyInput` with `visitorClass`). Makes the type imports in all Phase B tests resolve. Depends on T001, T002. *AS SHIPPED in `@ever-zero/runtime`: `types.ts` (`VisitorClass`, `CacheKey`) + `personalization/contracts.ts` (`ProfileClaims`, `CohortPolicy`, `AuthSession`, `RenderRouting`). All type imports resolve from `@ever-zero/runtime`, not `@ever-zero/core`.*

### `@ever-zero/runtime` derivation

- **T017** [x] Implement the identity-stripping boundary in `packages/runtime/src/personalization/derive-class.ts` (`toCohortSignals`) — strip `sub`/`name`/`email`/`email_verified`/`picture` from claims, keep only `locale` + derive `referrer`/`device` from the request; produce `CohortSignals` (FR-008, FR-017, D8). Makes the strip-half of T006 green. Depends on T016. *AS SHIPPED: `toCohortSignals` + `IDENTITY_FIELDS` + `assertNoIdentity` live in `packages/runtime/src/personalization/claims.ts` (not `derive-class.ts`); same chokepoint behavior.*

- **T018** [~] Implement bucketing in `packages/runtime/src/personalization/bucket.ts` — map signals + the one-tap answer to bounded buckets from the `CohortPolicy` set; map a free-text/adversarial answer to a bucket or `unknown-*`; enforce the coarseness floor (collapse to parent below `minClassSize`) (FR-006, NFR-003, D6). Makes T007 green. Depends on T016. *AS SHIPPED: bucketing + adversarial-answer mapping + closed-set enforcement done in `bucket.ts`. The coarseness-floor collapse (`minClassSize`) is NOT implemented (still a `[NEEDS CLARIFICATION]` TODO) — see new task T042 / research.md follow-up #1.*

- **T019** [~] [P] Implement optional enrichment in `packages/runtime/src/personalization/enrich.ts` — when `enrichment.enabled`, fold `headline→role` / `industry→interest` into the SAME buckets; when disabled or unavailable, no-op and degrade to the thin path (FR-005, D3). Makes T008 green. Depends on T016, T018. *AS SHIPPED: there is NO `enrich.ts`; enrichment folding lives inline in `claims.ts#toCohortSignals` (gated on `policy.enrichment.enabled`) + `derive-class.ts` (uses `signals.enriched.roleHint/interestHint`). The disabled/absent degrade works; an explicit partner-API timeout/error degrade has no connector to wrap yet — see new task T043 / research.md follow-up #2.*

- **T020** [x] Implement `deriveVisitorClass` in `packages/runtime/src/personalization/derive-class.ts` — orchestrate strip → signals → (optional) enrich → bucket → `VisitorClass`; the single chokepoint that emits ONLY coarse, policy-bounded, identity-free values; deterministic for a fixed `(signals, policy)` (FR-001..006, NFR-006, D1, D2). Makes the rest of T006 green. Depends on T017, T018, T019. *AS SHIPPED: `deriveVisitorClass(signals, policy)` in `derive-class.ts`, barrel-exported as `deriveCohortClass`; `assertNoIdentity` guard at entry; `visitorClassId` for the namespace id. (Signature is `(signals, policy)`, not the contract's `DeriveContext` — see plan.md "Contract ↔ code signature drift".)*

- **T021** [x] [P] Implement the anon/canonical class in `packages/runtime/src/personalization/anon-canonical.ts` — the `anon` default class (locale/device/referrer) and the `canonicalClass()` reduction used for crawler + anonymous traffic (FR-002, FR-010, D5). Makes T009 green. Depends on T016. *AS SHIPPED: `anon-canonical.ts` ships `isCanonical`, `namespaceFor` (aliased `cohortNamespaceFor`), `canonicalClass(locale)`; the `anonClass(locale, signals?)` helper lives in `derive-class.ts`.*

### `@ever-zero/runtime` cache contribution

- **T022** [x] Implement the cache-key assembly in `packages/runtime/src/cache/key.ts` — `cacheKey(input)` = hash over `route, resolvedIntent, audience, visitorClass, dataVersion, modelVersion, kitVersion`; same-class → same key (FR-007, FR-011, §10 Listing 3). Makes T010 green. Depends on T016. *AS SHIPPED: `cacheKey(k, algorithm?)` + `canonicalizeKey(k)` in `cache/key.ts`; `canonicalVisitor` folds the coarse class incl. `region`/`stage`; order-independent + deterministic. (Additive optional digest algorithm — see new task T038 / NFR-008.)*

- **T023** [x] Implement the namespace + identity guard in `packages/runtime/src/cache/namespace.ts` — `namespace()` routes personalized renders to `class:<coarse-id>` and anon/crawler to `shared`; `assertNoIdentityInShared()` throws if any forbidden field reaches a shared key/value (FR-008, FR-009, D4). Makes T011 + T012 green. Depends on T016, T021. *AS SHIPPED: `cache/namespace.ts` ships `namespaceFor(key, policyNamespace)` (→ `'shared' | 'per-visitor'`) + `assertSharedSafe(key)` + `hasPii(vc, patterns?)`; the concrete `class:<id>` segment is produced by `personalization/anon-canonical.ts#namespaceFor` (`cohortNamespaceFor`). The guard is realized as `assertSharedSafe`/`hasPii`/`assertNoIdentity` rather than the single `assertNoIdentityInShared` — see new task T044.*

### Request wiring (§55)

- **T024** [~] Wire derivation into request normalization in `packages/runtime/src/request/normalize.ts` — §55 step 1: produce `{route, resolvedIntent, audience, visitorClass, hasSession}` by calling `deriveVisitorClass`; classify audience (incl. `crawler`) (FR-001, FR-010). Depends on T020, T021. *AS SHIPPED: there is no `request/normalize.ts`; the step-1 pieces ship as `audience/classify.ts` (`classifyRequester`/`deriveAudience`, incl. `crawler`) + `personalization` derivation + `pipeline/resolve.ts` (`intentFromUrl`). A single `normalize()` aggregator is an optional follow-up — see research.md follow-up #3.*

- **T025** [~] Implement the probe resolution in `packages/runtime/src/request/probe.ts` — §55 step 2: `resolveProbe(req, versions, routing)` returns `{key, namespace}`; crawler/anon → shared/canonical, authenticated cohort → per-class; `RenderRoutingPolicy.isCanonical/namespace/canonicalClass` per `contracts/personalization-cache.ts` (FR-007, FR-009, FR-010). Makes T013 + T015 green. Depends on T022, T023, T024. *AS SHIPPED: the probe pieces ship as `cache/key.ts#cacheKey` + `personalization/anon-canonical.ts#{isCanonical,cohortNamespaceFor,canonicalClass}`; the two-layer probe itself is `cache/two-layer.ts#TwoLayerCache`. A single `resolveProbe()` aggregator matching the contract is an optional follow-up — see research.md follow-up #3.*

---

## Phase D — Integration (wire into runtime / auth / cache / kit seams)

- **T026** [ ] Consume the `AuthProvider` session at the request edge — in `packages/runtime/src/request/normalize.ts`, read the resolved `AuthProviderRef` provider's `AuthSession` (Better Auth / Clerk, selected in `ever.yml`) and pass `claims` into derivation; bake in NO provider specifics (FR-014, NFR-004, §37, §72.7). Integration point only — the adapter is out of scope. *AS SHIPPED: the `AuthSession` *type* exists (`personalization/contracts.ts`) and `toCohortSignals` accepts `claims`, but the runtime does not yet read a resolved `AuthProviderRef` to populate them (no `normalize.ts` edge). The platform consumer (025-saas-personalization) wires Clerk claims via `clerk-claims.ts`. Outstanding in the framework runtime.*

- **T027** [~] Validate the cohort policy at boot/render — load `cohort-policy.schema.json` and validate the `personalization` block of `ever.yml`; reject a non-enum/free-form bucket set before any render (FR-015, Principle 1). Updates `packages/runtime/src/personalization/` policy loader. Makes T014 green. *AS SHIPPED: the closed-set invariant is enforced at bucketing time (`isKnownRole/Region/Stage`) and `DEFAULT_COHORT_POLICY` is the built-in; a boot-time JSON-Schema validation pass over `ever.yml`'s `personalization` block (loading `cohort-policy.schema.json`) is not yet wired. Outstanding.*

- **T028** [ ] Pass the visitor class as a render input to the Agent — thread `req.visitorClass` into the grounding/render call so the SAME Agent + SAME kit reorder/filter/skin/copy by cohort (FR-012, NFR-005, §56); assert the class never authorizes ungrounded content (grounding + validation unchanged). Touches the runtime render path; the kit/skin tokens are out of scope (consumed). *AS SHIPPED: `RenderRequest.visitorClass` exists (`types.ts`) and the class is in the cache key, but threading it as a render-input that drives reorder/skin/copy is part of the render-kit integration (feature 033) and not exercised in this feature's tests. Outstanding here.*

- **T029** [x] Wire the per-class namespace into the `CacheProvider` write/read path — personalized renders write/read under `class:<id>`; anon/crawler under `shared`; a personalized entry is never written to `shared` (FR-009, §10). Touches the runtime cache adapter seam; the engine itself is out of scope. *AS SHIPPED: `cache/two-layer.ts#storageKeyFor` calls `namespaceFor` + `assertSharedSafe` and prefixes the keyspace via `namespacePrefix` so shared and per-visitor entries never collide; the L2 namespace is scoped per `(namespace, route)`. Proven in `two-layer-cache.test.ts`.*

- **T030** [~] Add the locale dimension to intent/class — ensure `locale` resolves from claim → Accept-Language → route prefix → default and keys per `(route, locale[, class])` with no duplicated page tree (FR-016, §56). Updates `normalize.ts` + `derive-class.ts`. *AS SHIPPED: `Intent.locale` is part of the cache key (`cache/key.ts#canonicalIntent`) and `VisitorClass.locale` is always present; `localeFromAcceptLanguage` (`audience/visitor-class.ts`) resolves Accept-Language → default. The full claim → Accept-Language → route-prefix → default precedence chain is partly present (claim + Accept-Language + default); route-prefix precedence is not explicitly wired. See spec edge case "locale claim absent/malformed" (precedence still a `[NEEDS CLARIFICATION]`).*

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T031** [ ] [P] Author `packages/runtime/src/personalization/README.md` from `quickstart.md` — the anon path, the thin-claims cohort, the one-tap reorder/skin, same-class cache hit, crawler canonical render, and the identity boundary (FR-001..018). Docs-only. *AS SHIPPED: not present; the module-header doc comments in `personalization/*.ts` carry the equivalent grounding, and `quickstart.md` is the developer guide. Outstanding (docs-only follow-up).*

- **T032** [ ] [P] Add a same-class-hit-rate perf assertion in `packages/runtime/test/cache-hitrate.test.ts` — N distinct visitors of one cohort produce exactly ONE render (one miss + N−1 hits), proving "no combinatorial matrix" (FR-011, NFR-001, §56, §10). Edge case / perf. *AS SHIPPED: the same-class-equals-same-key invariant is proven in `cohort-cache-key.test.ts`; a dedicated N-visitor hit-rate counter test is not yet present. Outstanding.*

- **T033** [ ] [P] Add a golden-snapshot determinism test in `packages/runtime/test/personalization-golden.test.ts` — a fixed `(route, class, data/model/kit version, seed)` pins a reproducible render (NFR-006, Principle 3, §15.2). Edge case. *AS SHIPPED: key/derivation determinism is covered (stable `canonicalizeKey`, deterministic `deriveCohortClass`); a render-level golden snapshot keyed by class+seed depends on the render kit (feature 033). Outstanding here.*

- **T034** [~] [P] Add a privacy-leak guard test in `packages/runtime/test/no-pii-leak.test.ts` (or a lint/CI rule) — assert no identity-bearing claim, raw token, or free-text one-tap can reach a shared cache key/value or the model prompt across any code path (FR-008, FR-017, NFR-003, §57 non-goal, Appendix F). Guardrail. *AS SHIPPED: the shared-key leak guard is realized + tested (`assertSharedSafe`/`hasPii` in `cache-links-hardening.test.ts`; `assertNoIdentity` in `cohort-cache-key.test.ts`). A single consolidated `no-pii-leak.test.ts` across every path (incl. the model prompt) is not yet a standalone file. The platform consumer adds `no-pii-guards.test.ts` + a store guard.*

- **T035** [x] [P] Add the partner-API degradation test in `packages/runtime/test/enrich-degrade.test.ts` — when `enrichment.enabled=true` but the partner API is unavailable, derivation degrades to the thin-claims path and never blocks the render (FR-005 edge case, §11/§37). Encode the `[NEEDS CLARIFICATION]` failure-mode as a tracked TODO. Edge case. *AS SHIPPED: covered — the degrade is now tested THROUGH the live request path (not a standalone `enrich-degrade.test.ts` file, but the same behavior end-to-end) in `packages/runtime/test/resolve-cohort-wiring.test.ts` scenarios (h) throwing-enricher-caught / (i) slow-enricher-times-out / (j) healthy-enricher-folds-a-bucketed-hint, each driving `createRuntime({ cohort: { enricher } }).handle()`. The module-level `enrichSignals` throwing/slow/healthy cases remain in `cohort-cache-key.test.ts`.*

- **T036** [x] [P] Record the five open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — cohort floor (`bucket.ts`, T018), signal precedence (`derive-class.ts`, T020), degrade-to-anon-vs-locale (`anon-canonical.ts`, T021), partner-API failure (`enrich.ts`, T019/T035), cache-store topology (`namespace.ts`, T023) — each linked to research.md "Open items routed to Governance." Docs/comments. *AS SHIPPED: in-code `[NEEDS CLARIFICATION]` TODOs are present in `personalization/cohort-policy.ts` (floor + degrade-to-anon/locale) and `personalization/bucket.ts` (rules-vs-model bucketing); the cache topology/semantic-threshold gaps carry `TODO(M-clarify)` in `cache/policy.ts`. (The partner-API note lives in research.md follow-up #2 since there is no `enrich.ts`.)*

- **T037** [x] [P] Final no-vendor / no-harvest audit — `packages/runtime/test/no-vendor.test.ts` asserting the personalization modules import no OAuth SDK / LinkedIn / Facebook / Better-Auth package (claims arrive via the `AuthProvider` session) and that the §57 "not a profile-harvesting tool" posture holds (NFR-003, NFR-004, NFR-007, Principle 8). Guardrail. *AS SHIPPED: by construction — the personalization modules import only `./contracts.js` / `../types.js` and `node:crypto` (no OAuth/LinkedIn/Facebook/Better-Auth package anywhere in `packages/runtime/src/personalization`). A dedicated `no-vendor.test.ts` assertion file is optional (the import graph is vendor-free); the platform consumer ships its own no-harvest/no-PII-store guards.*

---

## Phase F — Alignment follow-ups (all additive)

> These tasks were surfaced while bringing the specs into alignment with the shipped runtime. They cover the additive hardening seams now documented as NFR-008/009/010 and the FR-019/FR-020 code gaps recorded in research.md "Known gaps / follow-ups". No prior task is removed.

- **T038** [x] [P] Configurable cache-key digest seam — `cacheKey(key, algorithm?)` with `CacheHashAlgorithm` + `DEFAULT_CACHE_HASH_ALGORITHM` (`packages/runtime/src/cache/key.ts`); default `sha256` keeps keys stable, the algorithm is a deploy-time constant never varied per request (NFR-008, FR-011). *Already shipped; documenting it as a tracked task.*

- **T039** [x] [P] Configurable PII-shape shared-cache guard — `assertSharedSafe(key, patterns?)` + `hasPii(vc, patterns?)` over the frozen `DEFAULT_PII_PATTERNS`, scanning the coarse fields incl. `region`/`stage` (`packages/runtime/src/cache/namespace.ts`); custom patterns may only flag MORE inputs (NFR-009, FR-008/FR-018). *Already shipped; documenting it.*

- **T040** [x] [P] Tunable audience/crawler detection — `ClassifyOptions` overrides on `classifyRequester`/`deriveAudience` (`packages/runtime/src/audience/classify.ts`) so crawler/agent detection widens without forking, keeping the crawler→canonical rule (FR-010) correct (NFR-010). *Already shipped; documenting it.*

- **T041** [x] [P] Tunable policy resolution — `PolicyResolverOptions.defaultSemanticThreshold` on the cache `PolicyResolver` (`packages/runtime/src/cache/policy.ts`) so the conservative L2 fallback is tunable in one place (NFR-010). *Already shipped; documenting it.*

- **T042** [x] Implement the FR-019 cohort-coarseness floor (CODE follow-up) — at the `derive-class.ts` → `bucket.ts` chokepoint, read `CohortPolicy.coarseness.minClassSize` and collapse a sub-floor class to its parent bucket (`{role,region,stage}` → `{role,region}` → `{locale}` → `anon`) before it keys the cache; replace the in-code `[NEEDS CLARIFICATION]` TODO in `cohort-policy.ts`/`bucket.ts`. Add `bucket-coarseness` floor assertions (the FR-019 half of T007). Needs a live cohort-population signal source (TBD). Resolves research.md follow-up #1. *AS SHIPPED: the collapse logic (`personalization/collapse.ts#collapseToFloor` + the `ClassPopulationEstimator` seam) was already wired into `derive-class.ts#deriveVisitorClass` (`DeriveOptions.populationEstimator`). This session WIRED the seam onto the LIVE request path: `ResolveDeps.populationEstimator` (`pipeline/resolve.ts`) + `createRuntime.cohort.populationEstimator` (`runtime.ts`) thread the estimator through so a sub-floor cohort collapses to its parent BEFORE it keys the cache on a real `handle()` request. Default-permissive when unbound (no collapse — byte-identical). Proven end-to-end in `test/resolve-cohort-wiring.test.ts` scenarios (f)/(g) (a sparse fine cohort collapses so two members SHARE a render; without the estimator they MISS separately).*

- **T043** [x] Implement the FR-020 guarded partner-API enrichment degrade (CODE follow-up) — when a partner/Graph enrichment connector lands, wrap the call in a timeout + try/catch that degrades to the thin-claims cohort and never blocks the render; identity stays request-scoped throughout. Then complete T035 (`enrich-degrade.test.ts`). Resolves research.md follow-up #2. *AS SHIPPED: the bounded + fail-open `enrichSignals` (`personalization/claims.ts`, `ClaimsEnricher` seam) was already built + unit-tested but had no live call site. This session WIRED it onto the request path: `ResolveDeps.enricher` (`pipeline/resolve.ts`, called via `await enrichSignals(stripped, seams.enricher)` between identity-stripping and class derivation) + `createRuntime.cohort.enricher` (`runtime.ts`). A down/slow/throwing partner is caught and the render proceeds on the coarse thin-claims (never a 500, never blocked past the bound); a healthy partner folds ONLY bucketed hints (never a raw claim). Default-permissive when unbound. The `enrich-degrade` behavior is now proven THROUGH `handle()` in `test/resolve-cohort-wiring.test.ts` scenarios (h)/(i)/(j).*

- **T044** [ ] [P] Add a contract-parity `assertNoIdentityInShared` alias (CODE follow-up, optional) — export a thin `assertNoIdentityInShared(namespace, payloadKeyFields)` from `@ever-zero/runtime` delegating to `assertSharedSafe`/`hasPii`, so callers porting from `contracts/personalization-cache.ts` find the contract name. Resolves research.md follow-up #4. *Outstanding — optional ergonomics.*

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede all of Phase B and C. T005 (fixtures) gates the integration test T015.
- **TDD ordering:** every Phase B test (T006–T015) is authored *red* before its Phase C counterpart: T006→T017/T020, T007→T018, T008→T019, T009→T021, T010→T022, T011/T012→T023, T013→T025, T014→T027, T015→T024/T025.
- **`@ever-zero/core` before runtime consumers:** T016 (contract types) blocks T017–T025 (the runtime imports the types).
- **Runtime internal chain:**
  - T017 (strip) + T018 (bucket) + T019 (enrich) block T020 (`deriveVisitorClass`).
  - T021 (anon/canonical) blocks T023 (namespace) and T025 (probe).
  - T022 (key) + T023 (namespace) block T025 (probe).
  - T020 + T021 block T024 (normalize); T024 blocks T025.
- **Integration after core:** T026–T030 depend on T024/T025 and the resolved providers. T028/T029 are seam wirings that depend on the out-of-scope Agent/cache features being present.
- **Polish last:** T031–T037 depend on a green Phase C/D.
- **Phase F (alignment follow-ups):** T038–T041 are already shipped (the additive seams) and have no further dependency. **T042** (FR-019 floor) extends T018 and needs a cohort-population signal source. **T043** (FR-020 enrichment degrade) extends T019 and unblocks T035; it depends on a partner-API enrichment connector landing. **T044** (contract-parity alias) extends T023 and is optional ergonomics.

## Parallel Execution Examples

**Batch 1 — Setup (after T001/T002 contract types exist):**
```
T003 [P]  vendor cohort-policy.schema.json
T004 [P]  runtime src/* stubs
T005 [P]  test fixtures
```

**Batch 2 — Tests-first, written red in parallel (after T004 + T005):**
```
T006 [P]  derive-class.test.ts
T007 [P]  bucket-coarseness.test.ts
T008 [P]  enrich-optional.test.ts
T009 [P]  anon-default.test.ts
T010 [P]  cache-key-class.test.ts
T011 [P]  identity-boundary.test.ts
T012 [P]  namespace.test.ts
T013 [P]  crawler-canonical.test.ts
T014 [P]  cohort-policy.test.ts
```
Each writes a distinct test file; all must fail before Phase C. (T015 follows once these exist.)

**Batch 3 — Independent runtime modules (after T016 types):**
```
T019 [P]  personalization/enrich.ts
T021 [P]  personalization/anon-canonical.ts
T022 [P]  cache/key.ts
```
No shared file; they converge at T024/T025.

**Batch 4 — Polish (after Phase C/D green):**
```
T031 [P]  README
T032 [P]  cache-hitrate.test.ts
T033 [P]  personalization-golden.test.ts
T034 [P]  no-pii-leak.test.ts
T035 [P]  enrich-degrade.test.ts
T036 [P]  NEEDS-CLARIFICATION TODOs
T037 [P]  no-vendor.test.ts
```
