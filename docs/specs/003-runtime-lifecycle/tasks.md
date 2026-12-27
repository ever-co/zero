# Tasks: Runtime: request lifecycle, render tiers, cache

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: `packages/runtime` (`@ever-zero/runtime` — the fixed orchestration band that serves every Ever Zero request through ONE ordered pipeline: Ingress → Resolve → Ground → Cache → Generate(miss) → Validate → Project → Persist, plus the four render tiers, the promotion loop, and the two-layer exact+semantic cache). The runtime owns **only ordering, tier selection, and cache logic**; the Agent, grounding, cache store, render engine, transformer, and deploy target are *resolved* providers it calls behind typed tokens (§75.3). The provider **contracts** live in `@ever-zero/core` (feature 002), are **resolved once at boot** by `@ever-zero/kernel` (feature 001), the constrained-decode/heal grammar (feature 009), the AgentProvider/model-routing internals (feature 007/012), the grounding/RAG impl + data-repo format (feature 013), the CacheProvider storage/vector drivers (feature 010), the render-kit/IR catalog (feature 004), the policy/sandbox gate (feature 016), and the self-improvement review/commit loop (feature 014) all live in other features and are out of scope here.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.

---

> **STATUS LEGEND (added during spec↔code alignment):** `[DONE]` = shipped + verified in
> `packages/runtime`. Tasks without a marker are either superseded by a richer shipped form (noted
> inline) or remain open (e.g. T061). NO task was removed; new tasks T071–T079 were APPENDED for the
> additive seams/subsystems the shipped code grew (FR-031 … FR-043). The shipped test files differ in
> NAME from the planned ones but cover the same guarantees (cross-reference noted on each test phase).

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** [DONE] Create the `@ever-zero/runtime` package manifest at `packages/runtime/package.json` — name `@ever-zero/runtime`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`); dependencies: `unstorage` (KV surface the default `CacheProvider` driver uses — contract only), a Standard-Schema validator (`@standard-schema/spec` + `zod` default, Appendix L.3) for the Validate-stage schema check, and `hookable` for the lifecycle hook bus (the TPR signal); `@ever-zero/kernel` (workspace, boot-resolved tokens) and `@ever-zero/core` (workspace, **types only**) as deps; `vitest` devDep. Assert NO model/Agent SDK, NO vector DB, NO Git host, NO concrete render renderer, NO deploy target dependency (plan "Key dependencies", CON Principle 8, §75.3). **Shipped correction:** the original task named `nitropack`/`h3` (Nitro v3 host substrate) and `@opentelemetry/api` (generation trace) as deps — neither was landed. The runtime is host-agnostic over web-standard `Request`/`Response`; telemetry is a vendor-neutral seam defaulting to no-op. The Nitro host binding (T061/T071) and an OTel exporter (T072) are deferred ADDITIVE seams (NFR-011, research.md G1). Net shipped deps: `@ever-zero/core`, `@ever-zero/kernel`, `@standard-schema/spec`, `hookable`, `unstorage`, `zod`.

- **T002** [P] [DONE] Add `packages/runtime/tsconfig.json` extending the repo `../../tsconfig.base.json` with `strict: true`, `exactOptionalPropertyTypes: true`, and a project reference to `../kernel` and `../core` (types only), so the runtime imports provider contracts as types without a vendor edge (plan "Key dependencies", NFR-006). *Shipped: the package `tsconfig.json` extends the base and includes `src`; `exactOptionalPropertyTypes` is inherited from the base config.*

- **T003** [P] [DONE] Add `packages/runtime/vitest.config.ts` wiring Vitest over `packages/runtime/test/` (unit + contract + golden-trace replay), plus a `tsc --noEmit` typecheck script — the runner choice mirrors the Vite 8 substrate (plan Technical Context "Testing"). *Shipped: `package.json` scripts `test: vitest run` + `typecheck: tsc --noEmit`; suites live under `test/` (and a few co-located `*.test.ts` in `src/watch/`).*

- **T004** [P] [DONE] Add the contract/type scaffolding at `packages/runtime/src/types.ts` and `packages/runtime/src/errors.ts` — stub the data-model interfaces (`RenderRequest`, `Intent`, `Audience`, `VisitorClass`, `GroundingSnapshot`, `CacheKey`, `CachePolicy`, `RenderTier`, `TierDecision`, `RenderPlan`, `ValidationResult`, `RouteManifest`, `RouteEntry`, `Promotion`, `DistilledTemplate`, `TrafficArtifact`, `GenerationTrace`, `Budget`) and a `RuntimeError` taxonomy stub (`validation-failed`, `manifest-miss`, `budget-exceeded`, `backpressure-stall`) so Phase B imports resolve (data-model.md, plan Project Structure `types.ts`/`errors.ts`). Each value-level export throws `not implemented`. *Shipped: realized as full implementations (not stubs). `types.ts` adds `Requester`, `CacheHit`, `CacheNamespace`, `RouteDemand`, `AUDIENCES`; `VisitorClass` adds `region`/`stage` (FR-037). The error taxonomy shipped BROADER (12 codes: per-stage `*-failed` + `manifest-miss`/`budget-exceeded`/`warm-reached-db`/`invariant-violation`) with typed subclasses (FR-035) — the planned `backpressure-stall` was not needed (backpressure is bounded, not error-surfaced).*

- **T005** [P] [DONE] Add the empty source-tree scaffolding for the **pipeline** — stub files (each `throw new Error('not implemented')`) at `packages/runtime/src/index.ts`, `handle.ts`, and `pipeline/{ingress,resolve,ground,cache-probe,generate,validate,project,persist}.ts` (plan Project Structure). *Shipped: all realized; plus `runtime.ts` (the `createRuntime`/`Runtime` surface, split out of `index.ts`), `providers.ts` (provider tokens + capability guards), `hooks.ts` (the hook bus), and `pipeline/context.ts` (`PipelineContext` + `STAGE_ORDER` + guards).*

- **T006** [P] [DONE] Add the empty source-tree scaffolding for **cache / tiers / concurrency** — stub files at `packages/runtime/src/cache/{key,two-layer,policy,invalidate,namespace}.ts`, `tiers/{select,tier0-prebake,tier1-cached,tier2-template-fill,tier3-synthesis,promote,distill}.ts`, and `concurrency/{single-flight,backpressure,offload}.ts` (plan Project Structure). *Shipped: all realized; plus `cache/unstorage-cache.ts` (the default reference `CacheProvider` with `cosineSimilarity`), `util/hash.ts` (shared FNV-1a), and `tiers/synthesis/*` (the self-healing Tier-3 heal loop, FR-041).*

- **T007** [P] [DONE] Add the empty source-tree scaffolding for **links / audience / tier-routing / traffic / trace / budget** — stub files at `packages/runtime/src/links/{manifest,integrity}.ts`, `audience/{classify,visitor-class}.ts`, `tier-routing/model-routing.ts`, `traffic/{record,rollup}.ts`, `trace/{trace,replay,telemetry}.ts`, and `budget/budget.ts` (plan Project Structure). *Shipped: all realized; plus the additive subsystem dirs `personalization/*` (032), `placement/*` (026), `agentic/*` (027), `demand/*` (028), `watch/*` (031), `instant-home/*` + `background-tail/*` (030).*

- **T008** [DONE] Add the shared test fixtures (stub providers) used across the suite under `packages/runtime/test/fixtures/` — `stub-providers.ts` (`stubAgent` recording each `stream()` call, `stubGrounding` recording each `retrieve()` and returning a request-scoped `stubSnapshot`, `stubTwoLayerCache` over an in-memory `unstorage`, `stubRenderEngine` lowering per audience, `stubTransformer`), `stub-manifest.ts` (a `RouteManifest` with `/jobs`, `/jobs/:id`, `/jobs/senior-rust` but NOT `/jobs/does-not-exist`), and `runtime-config.ts` (the quickstart §0 config: `/checkout` exactMatchOnly + `/jobs` semanticThreshold 0.9, `tierModels {2,3}`). Depends on T004 type stubs being import-resolvable; mirrors quickstart §0. *Shipped: realized as `packages/runtime/test/fakes.ts` (the shared fixtures used across suites).*

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

> **[DONE — shipped under different filenames]** The planned per-concern test files (T009–T031) are
> covered by the shipped suites in `packages/runtime/test/`, which consolidate several planned files
> per topic. Mapping (planned → shipped): pipeline-order/fast-path/runtime-api/bimodal →
> `runtime-e2e.test.ts` + `pipeline-improvements.test.ts`; resolve/audience → `audience-classify.test.ts`;
> cache-key → `cache-key.test.ts`; two-layer/policy/namespace/semantic-scope → `two-layer-cache.test.ts`
> + `cache-links-hardening.test.ts` + `cohort-cache-key.test.ts`; invalidation → `two-layer-cache.test.ts`
> (+ `watch-decision*.test.ts`); tier-select/promotion → `tiers-and-promotion.test.ts`;
> stream-and-fill/single-flight/backpressure/offload → `concurrency-improvements.test.ts`; validate +
> link-integrity + project → `validate-and-links.test.ts` + `cache-links-hardening.test.ts`; replay/trace
> → `trace-improvements.test.ts`; traffic-rollup → `demand-traffic-improvements.test.ts`. The
> additive subsystems have their own suites (T071–T079). Every guarantee in T009–T031 is exercised;
> no planned assertion was dropped.

### Pipeline-order & fast-path (the load-bearing invariant)

- **T009** [P] Write `packages/runtime/test/pipeline-order.test.ts` — drive `handle()` for a cold request and assert the recorded provider calls are `ground` **then** `agent` in that order, and that the fixed stage sequence `ingress → resolve → ground → cache → generate → validate → project → persist` holds with **cache consulted before any model call** (FR-001, FR-002, contract `pipeline.ts` StageName invariant, §7 Listing 2, quickstart §1). Must fail (stub throws).

- **T010** [P] Write `packages/runtime/test/fast-path.test.ts` — serve a request once (warms cache), then serve the identical request again and assert `calls` contains **neither** `agent` **nor** `ground`, served `tier === 1` (CachedGen), `cacheHit === "l1"` — an L1 hit skips generation entirely (FR-002, FR-006, acceptance #1, quickstart §2, NFR-001, CON P4). Must fail.

### Resolve / audience / bi-modal

- **T011** [P] Write `packages/runtime/test/resolve.test.ts` — `resolve()` classifies a browser `GET` as `requester: "human"` / `audience: "human-html"` and an `accept: application/json` agent call as `requester: "agent"` / `audience: "agent-json"`, normalizes URL+headers into a `RenderRequest`, and derives a coarse `VisitorClass` (locale/role/device/referrerCohort) that carries **no raw PII** (FR-003, data-model `VisitorClass` INVARIANT, NFR-009, §56). Must fail.

- **T012** [P] Write `packages/runtime/test/bimodal.test.ts` — a human `GET /jobs?team=robotics` and an agent `list_jobs{team:"robotics"}` normalize to the **same** `Intent`, share the **same** `GroundingSnapshot` + `dataVersion`, and produce cache keys differing in **exactly one field** (`audience`); a synthesis paid once for the human is reused as Tier-1 for the agent with **no** second `agent` call; the agent body is JSON, not HTML (FR-011, FR-025, NFR-005, acceptance #7, quickstart §4, CON P7). Must fail.

### Cache key, two-layer probe, policy

- **T013** [P] Write `packages/runtime/test/cache-key.test.ts` against `contracts/cache-key.ts` — `cacheKey(k)` hashes the Listing-3 field set (`route, resolvedIntent, audience, visitorClass, dataVersion, modelVersion, kitVersion`) stably and order-independently; changing **any one** field changes the hash; two requests differing only in `audience` share every other field (FR-005, data-model `CacheKey`, contract `cache-key.ts`, §10 Listing 3). Must fail.

- **T014** [P] Write `packages/runtime/test/two-layer.test.ts` — `probe(key, policy)` checks **L1 exact first, then L2 semantic**; an exact match returns `via: "l1"`; a semantically-near intent (similarity ≥ threshold, same `dataVersion`) returns `via: "l2"` (FR-005, FR-006, acceptance #1/#2, contract `cache-key.ts` probe INVARIANTS, §10, quickstart §3). Must fail.

- **T015** [P] Write `packages/runtime/test/policy.test.ts` — for a route with `exactMatchOnly: true` (`/checkout`), L2 is **skipped** and a semantically-near request is treated as a **miss** (FR-022, acceptance #12, data-model CachePolicy rules, quickstart §3); `CachePolicySchema` (Zod) parses defaults (`exactMatchOnly:false`, `namespace:"shared"`) and round-trips per-route policy (contract `cache-key.ts`). Must fail.

- **T016** [P] Write `packages/runtime/test/namespace.test.ts` — anonymous + crawler responses use the **shared** namespace; a personalized (`per-visitor`) entry is **never** written to or read from a shared layer and **no PII** appears in any shared `CacheKey` field (FR-018, NFR-009, data-model namespace rules, edge case "Personalized vs. shared"). Must fail.

### Invalidation & semantic scoping

- **T017** [P] Write `packages/runtime/test/invalidation.test.ts` against `contracts/cache-key.ts` `invalidate()` — a `{cause:"data", tags:[...]}` event invalidates affected keys **tag-based** (the route re-grounds + re-generates on next hit); a `{cause:"model"}` / `{cause:"kit"}` event invalidates **globally** via the version field; a stale entry is **never** served after its cause fires (FR-017, acceptance #8/#9, quickstart §5, §10 Invalidation). Must fail.

- **T018** [P] Write `packages/runtime/test/semantic-scope.test.ts` — an L2 (semantic) entry written under an old `dataVersion` is **never served** once the current grounding data version moves — a semantic entry never outlives the data it described (FR-023, acceptance edge "Semantic false hit", data-model CacheKey rule, contract `cache-key.ts` probe INVARIANT, §10 false-hit risk). Must fail.

### Tier selection & promotion

- **T019** [P] Write `packages/runtime/test/tier-select.test.ts` against `contracts/render-tier.ts` `selectTier()` — on a miss, returns `TemplateFill` (Tier-2) **iff** a distilled template fits the intent shape (`reason: "template-fit"`, `templateId` set), else `Synthesis` (Tier-3, `reason: "novel"`); Tier-0/1 are **not** chosen here (they are cache/warm outcomes served before selection) (FR-007, acceptance #3, contract `render-tier.ts` INVARIANT, §55 step 4). Must fail.

- **T020** [P] Write `packages/runtime/test/promotion.test.ts` against `contracts/render-tier.ts` `observe()` / `PROMOTIONS` — on a recurring shape the loop emits only cheaper-only transitions `3→1` (cache-on-generate) → `1→2` (distill-template) → `2→0` (prebake-at-warm); a promotion **never** moves to a more expensive tier; distillation requires recurrence and prebake happens "at the next warm", not on the hot path (FR-013, acceptance #6, contract `render-tier.ts` invariants, §8 Figure 5). Must fail.

### Stream-and-fill, single-flight, backpressure, non-blocking

- **T021** [P] Write `packages/runtime/test/stream-and-fill.test.ts` — a Tier-3 synthesis **streams to the first caller** (first bytes arrive before generation completes, low TTFB) **while** being written to the cache, so a later identical request is served as Tier-1; the cache-writer consumes the full generation independent of socket pace (FR-008, acceptance #4, quickstart §1, §10 stream-and-fill, §15.1). Must fail.

- **T022** [P] Write `packages/runtime/test/single-flight.test.ts` — 50 concurrent **identical** cache misses coalesce into exactly **one** `agent` generation (`calls.filter(c=>c==='agent').length === 1`), not 50 (FR-021, acceptance #11, edge "Cache stampede", quickstart §6, §15.1). Must fail.

- **T023** [P] Write `packages/runtime/test/backpressure.test.ts` — when a client consumes the stream slowly, buffers stay **bounded** and, if needed, generation pauses; the slow socket applies backpressure only to its own buffer and does **not** stall the cache-writer (FR-027, edge "Backpressure", plan Risk "Stream-and-fill + backpressure interaction", §15.1). Must fail.

- **T024** [P] Write `packages/runtime/test/offload.test.ts` — inference is awaited/offloaded so it **never blocks the event loop**: a host with one generation in flight still services other connections concurrently (FR-029, §15.1). Must fail.

### Validation / heal gate

- **T025** [P] Write `packages/runtime/test/validate.test.ts` — every generated plan is **schema-checked** (against the kit schema via the Standard-Schema validator) and **faithfulness-checked** against the grounding snapshot; an ungrounded claim is **stripped (omit-or-defer)** into `strippedClaims`; invalid output is **repaired** or **falls back to a safe template**; `action` is one of `{serve, repaired, fallback-template}` and **never** raw (FR-009, FR-010, acceptance #5, edge "Validation failure"/"Grounding gap", data-model ValidationResult rules, quickstart §8, §13). Must fail.

### Link integrity & navigation

- **T026** [P] Write `packages/runtime/test/link-integrity.test.ts` — every `EmittedLink` is validated against the versioned `RouteManifest` (concrete + parameterized); a link to `/jobs/does-not-exist` (not in the manifest) is **repaired or dropped**, never served dangling; a link to `/jobs/senior-rust` survives, and **following it runs the same pipeline** (resolve → ground → cache → project) (FR-019, FR-020, acceptance #10, data-model EmittedLink/RouteManifest rules, quickstart §7, §11). Must fail.

### Project (one plan → per-audience surface)

- **T027** [P] Write `packages/runtime/test/project.test.ts` — `project()` lowers exactly **one** validated `RenderPlan` to the requested audience surface (rendered/inert HTML for `human-html`; Markdown/JSON/MCP for agents) via the resolved `RenderEngine`, **without** a separate pipeline per audience (FR-011, NFR-005, contract `pipeline.ts` project INVARIANT, §55, §75.3, CON P7). Must fail.

### Trace & replay

- **T028** [P] Write `packages/runtime/test/replay.test.ts` — a `GenerationTrace` (intent, grounding snapshot, data/model/kit versions, seed, tier, cacheHit, audience, timestamp) is written for **every** response (hit or miss); replaying it reproduces the projected output **byte-for-byte** for a fixed `(intent, dataVersion, seed)` (FR-024, NFR-002, acceptance scenarios, data-model GenerationTrace INVARIANT, quickstart §9, §15.2, CON P3). Must fail.

### Traffic artifact, prebake, repo-reproducibility

- **T029** [P] Write `packages/runtime/test/traffic-rollup.test.ts` validating the produced artifact against `contracts/traffic-artifact.schema.json` — `rollupTraffic()` rolls per-route demand (counts, recency, `tierHits`, `generationCostMs`/`Usd`, `prebakeCandidate`) into a **versioned, diffable** `TrafficArtifact` written under `.ever/traffic/`; it is **facts/state**, never code (FR-014, data-model TrafficArtifact rules, quickstart §11, §8.1, CON P1). Must fail.

- **T030** [P] Write `packages/runtime/test/prebake.test.ts` — `warm(manifest)` reads **only** the committed traffic artifact + committed data and prebakes **only the head** of the demand curve (hot routes → Tier-0), leaving the long tail to on-demand Tier-1; it **never** reaches a production database and the build is reproducible from the repo alone (FR-015, FR-016, NFR-007, quickstart §10, §8.1, CON P4). Must fail.

### Full pipeline integration

- **T031** Write `packages/runtime/test/runtime-api.test.ts` end-to-end against the `contracts/runtime-api.ts` surface — `createRuntime(providers, config)` returns a `Runtime`; the full quickstart walkthrough runs in order: cold Tier-3 stream-and-fill (§1) → fast path no-model (§2) → L2 rephrasing + exactMatchOnly miss (§3) → agent-twin one-synthesis (§4) → data-change invalidation (§5) → single-flight (§6) → link integrity + navigation (§7) → validate/omit-or-defer (§8) → replay (§9) → warm/prebake (§10) → traffic rollup (§11); asserts the runtime **re-resolves no provider per request** (FR-001–FR-029, full quickstart). Depends on the fixtures (T008) and the unit specs (T009–T030) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

> **[DONE — all core modules shipped]** Every Phase-C module (T032–T057) exists and is exercised by
> Phase-B suites; the shipped forms are often RICHER than the task text (e.g. `selectTier` threads a
> `TemplateRegistry` + versions; the two-layer probe/fill is a `TwoLayerCache` class; the conductor is
> `makeConductor` in `handle.ts`; `createRuntime`/`Runtime` live in `runtime.ts`). The inline notes
> below flag the few places the shipped shape extends the task. No core module is missing.

### Types, errors, cache key (no provider calls — implement first)

- **T032** Implement the data-model interfaces in `packages/runtime/src/types.ts` and the `RuntimeError` taxonomy in `packages/runtime/src/errors.ts` — the full entity set from data-model.md and `contracts/pipeline.ts` (`RenderRequest`, `Intent`, `Audience`, `VisitorClass`, `GroundingSnapshot`, `CacheKey`, `CacheNamespace`, `CachePolicy`, `RenderTier`, `TierDecision`, `RenderPlan`, `ValidationResult`, `RouteManifest`/`RouteEntry`, `Promotion`, `DistilledTemplate`, `TrafficArtifact`/`RouteDemand`, `GenerationTrace`, `Budget`) + `RuntimeError` carrying a typed `code`. Consumed by every C-phase module; no test of its own.

- **T033** Implement the cache-key constructor in `packages/runtime/src/cache/key.ts` — `cacheKey(k: CacheKey): string`, a stable, order-independent hash over the Listing-3 field set per `contracts/cache-key.ts` (FR-005, §10 Listing 3). Makes T013 green. Depends on T032.

### Cache: two-layer probe, policy, invalidation, namespace

- **T034** Implement per-route policy in `packages/runtime/src/cache/policy.ts` — the Zod `CachePolicySchema` (defaults `exactMatchOnly:false`, `namespace:"shared"`; optional `ttlSeconds`/`semanticThreshold`) and a `policyFor(route)` resolver over `RuntimeConfig.cachePolicy` (FR-022, contract `cache-key.ts`). Makes T015 green. Depends on T032.

- **T035** Implement the two-layer probe in `packages/runtime/src/cache/two-layer.ts` — `probe(key, policy)` over the resolved `CacheProvider`: **L1 exact first, then L2 semantic** (similarity ≥ `semanticThreshold`, `dataVersion` matched exactly); skip L2 when `policy.exactMatchOnly`; return `{hit, via, plan}` (FR-005, FR-006, FR-022, FR-023, contract `cache-key.ts` probe INVARIANTS, §10). Makes T014, T015 (L2-skip), T018 green. Depends on T033, T034.

- **T036** [P] Implement invalidation in `packages/runtime/src/cache/invalidate.ts` — `invalidate(ev)` applying **tag-based** invalidation on `cause:"data"` (the changed tags) and **global** invalidation on `cause:"model"|"kit"` via the version field, over the resolved `CacheProvider`; a stale entry is never served after its cause fires (FR-017, contract `cache-key.ts`, §10 Invalidation). Makes T017 green. Depends on T033.

- **T037** [P] Implement namespacing in `packages/runtime/src/cache/namespace.ts` — route a `shared` (anon/crawler) vs `per-visitor` (personalized) key to its layer and **guard** that no PII/identity field reaches a shared layer (FR-018, NFR-009, data-model namespace rules). Makes T016 green. Depends on T032, T034.

### Resolve, audience, ground

- **T038** [P] Implement audience classification in `packages/runtime/src/audience/classify.ts` and the visitor bucket in `packages/runtime/src/audience/visitor-class.ts` — classify `human|agent`, derive `Audience` (`human-html|agent-md|agent-json|mcp|crawler`), and compute the coarse privacy-preserving `VisitorClass` (locale/role/device/referrerCohort) with the no-PII invariant (FR-003, NFR-009, §56). Makes T011 green. Depends on T032.

- **T039** Implement the Resolve stage in `packages/runtime/src/pipeline/resolve.ts` — normalize URL+headers OR an equivalent agent call into a `RenderRequest` (route, `Intent`, audience, visitorClass, requester, pinned `seed`), guaranteeing a human GET and its agent twin produce the **same `Intent`** (FR-003, FR-025, data-model Intent INVARIANT, §55 step 1). Makes T011 (request shape) + part of T012 green. Depends on T038.

- **T040** [P] Implement the Ground stage in `packages/runtime/src/pipeline/ground.ts` — on a **miss only**, call the resolved `GroundingProvider` for a **request-scoped** snapshot (no cross-tenant context), compute the content-hash `dataVersion`, and keep sources as **untrusted** input that cannot inject instructions to the model (FR-004, NFR-003, data-model GroundingSnapshot INVARIANTS, §13, §55 step 3). Makes the grounding half of T012 + T031 green. Depends on T032.

### Concurrency: single-flight, backpressure, offload

- **T041** [P] Implement single-flight in `packages/runtime/src/concurrency/single-flight.ts` — coalesce N concurrent identical-key misses into **one** shared in-flight generation keyed by `cacheKey`, fanning the one result out to all waiters (FR-021, §15.1). Makes T022 green. Depends on T033.

- **T042** [P] Implement backpressure in `packages/runtime/src/concurrency/backpressure.ts` — a tee'd stream where the socket side applies backpressure only to its own bounded buffer (pausing generation if needed) while the cache-writer consumes the full generation independently (FR-027, plan Risk "Stream-and-fill + backpressure", §15.1). Makes T023 green. Depends on T032.

- **T043** [P] Implement offload in `packages/runtime/src/concurrency/offload.ts` — await/offload inference so it never blocks the event loop (FR-029, §15.1). Makes T024 green. Depends on T032.

### Cache probe stage + tiers

- **T044** Implement the Cache stage in `packages/runtime/src/pipeline/cache-probe.ts` — build the `CacheKey` (via T033), resolve the route policy (T034), `probe` (T035), and on a **hit** short-circuit straight to Project (the fast path), recording `cacheHit: "l1"|"l2"` (FR-005, FR-006, contract `pipeline.ts` invariant, §7 Listing 2, §55 step 2). Makes T010 + T014 (integration) green. Depends on T033, T034, T035, T037.

- **T045** Implement tier selection in `packages/runtime/src/tiers/select.ts` — `selectTier(intentShape)`: `TemplateFill` iff a distilled template fits, else `Synthesis`; Tier-0/1 are not selected here (contract `render-tier.ts` INVARIANT, FR-007, §55 step 4). Makes T019 green. Depends on T032.

- **T046** [P] Implement per-tier model routing in `packages/runtime/src/tier-routing/model-routing.ts` — map a tier to its declared backend (small model for classify/embed/Tier-2; large reserved for Tier-3) from `RuntimeConfig.tierModels`, calling the resolved `AgentProvider` with gateway-style fallback (FR-026, §12, contract `runtime-api.ts` RuntimeConfig). Depends on T032.

- **T047** [P] Implement the tier servers in `packages/runtime/src/tiers/tier1-cached.ts`, `tier2-template-fill.ts`, and `tier3-synthesis.ts` — Tier-1 serves a prior generation revalidated by data-version/TTL; Tier-2 constrained template-fill via the small-model tier (calls `AgentProvider`); Tier-3 full synthesis that **streams to the first caller while writing to cache** (stream-and-fill, via T042's tee) so the Tier-3 result becomes Tier-1 for identical intents (FR-007, FR-008, contract `render-tier.ts`, §8, §10 stream-and-fill). Makes T021 green. Depends on T045, T046, T042.

- **T048** [P] Implement promotion + distillation in `packages/runtime/src/tiers/promote.ts` and `distill.ts` — `observe(routeKeyFamily)` emits only the cheaper-only `PROMOTIONS` transitions (3→1 cache, 1→2 distill, 2→0 prebake); `distill` extracts a reusable `DistilledTemplate` (pinned `modelVersion`/`kitVersion`) cached **outside** the data repo (FR-013, contract `render-tier.ts`, data-model Promotion/DistilledTemplate rules, §8). Makes T020 green. Depends on T045.

- **T049** [P] Implement the prebaker in `packages/runtime/src/tiers/tier0-prebake.ts` — at warm, read **only** the committed `TrafficArtifact` + committed data and bake the **head** of the demand curve to Tier-0, leaving the long tail to on-demand Tier-1; never touch a production DB (FR-015, FR-016, NFR-007, §8.1). Makes T030 green. Depends on T032.

### Generate, validate, links, project, persist

- **T050** Implement the Generate stage in `packages/runtime/src/pipeline/generate.ts` — **miss only**: select the cheapest viable tier (T045), route through single-flight (T041), and call the chosen tier server (T047); the large model is reached **only here, only on a miss** (FR-002, FR-007, FR-021, contract `pipeline.ts` invariant, §7, §55 step 4). Makes T009 + T022 (integration) green. Depends on T045, T047, T041, T046.

- **T051** [P] Implement the Validate stage in `packages/runtime/src/pipeline/validate.ts` — schema-check the plan against the kit schema (Standard-Schema/Zod) and faithfulness-check against the grounding snapshot; strip ungrounded claims (omit-or-defer → `strippedClaims`); repair or fall back to a safe template; set `action ∈ {serve, repaired, fallback-template}`, never raw (FR-009, FR-010, data-model ValidationResult rules, §13, §55 step 5). Makes T025 green. Depends on T032, T040.

- **T052** [P] Implement the route manifest + link integrity in `packages/runtime/src/links/manifest.ts` and `integrity.ts` — consult the versioned `RouteManifest` (concrete + parameterized-against-data) and validate every `EmittedLink`, **repairing or dropping** any link that does not resolve (FR-019, data-model EmittedLink/RouteManifest rules, §11). Makes T026 (validation half) green. Depends on T032.

- **T053** Implement the Project stage in `packages/runtime/src/pipeline/project.ts` — lower exactly **one** validated `RenderPlan` to the requested audience surface via the resolved `RenderEngine` (inert HTML for humans; Markdown/JSON/MCP for agents), with link integrity (T052) enforced on emitted links before serving — no per-audience pipeline (FR-011, FR-019, NFR-005, contract `pipeline.ts` project INVARIANT, §55, §75.3). Makes T027 + T026 (navigation half) green. Depends on T051, T052.

- **T054** [P] Implement the generation trace + replay + telemetry in `packages/runtime/src/trace/trace.ts`, `replay.ts`, and `telemetry.ts` — write a `GenerationTrace` for **every** response (hit or miss), reproduce a response byte-for-byte from its trace for a fixed `(intent, dataVersion, seed)`, and emit OpenTelemetry spans + tier/cache analytics (FR-024, NFR-002, data-model GenerationTrace INVARIANT, §15.2). Makes T028 green. Depends on T032.

- **T055** [P] Implement traffic recording + rollup in `packages/runtime/src/traffic/record.ts` and `rollup.ts` — record per-route demand (counts, recency, tier hit/miss, generation cost) and roll it into a versioned, diffable `TrafficArtifact` (validating against `traffic-artifact.schema.json`) written under `.ever/traffic/`, marking `prebakeCandidate` stable high-traffic routes (FR-013, FR-014, data-model TrafficArtifact rules, §8.1). Makes T029 green. Depends on T032.

- **T056** Implement the Persist stage in `packages/runtime/src/pipeline/persist.ts` and the Ingress stage in `packages/runtime/src/pipeline/ingress.ts` — Ingress terminates HTTP/HTTPS/WS and parses URL/headers/cookies/auth (Nitro/h3); Persist streams the response to the client, writes the validated result to the cache (Tier-3 → Tier-1 for identical intents), records demand (T055), and emits the trace (T054) (FR-001, FR-008, FR-012, FR-027, §7 Listing 2, §55 step 8). Depends on T054, T055, T042.

### The conductor + public surface

- **T057** Implement the fixed pipeline conductor in `packages/runtime/src/handle.ts` and the public surface in `packages/runtime/src/index.ts` — `createRuntime(providers, config)` injecting boot-resolved providers (never re-resolved per request) and returning `{ handle, warm, rollupTraffic }`; `handle(req)` runs the stages in immutable order `ingress → resolve → ground → cache → generate(miss) → validate → project → persist`, short-circuiting generate→validate on a cache hit; `warm(manifest)` runs the prebaker (T049); `rollupTraffic()` runs the rollup (T055) (FR-001, FR-002, FR-028, contract `runtime-api.ts` + `pipeline.ts` invariants, §7, §75.3). Makes T009, T010, T031 green. Depends on T039–T056.

---

## Phase D — Integration (wire into kernel/runtime/host as relevant)

- **T058** [DONE] Wire the kit-schema validator into the Validate stage — load the kit schema (Standard-Schema/Zod, owned by feature 004) referenced at construction and run the structural check inside `validate.ts`, with the runtime calling it (never owning the schema/IR) (FR-009, §75.3, plan Technical Context "Structured output"). Updates `packages/runtime/src/pipeline/validate.ts`. *Shipped: the seam is wired (`ValidateDeps.kitSchema` via `RuntimeConfig.validate`); until feature 004 injects the schema, `schemaCheck` conservatively treats a present, non-null IR as structurally valid (documented M1 limit, research.md G3). Faithfulness checking is fully live.*

- **T059** [DONE] Wire the boot-resolved providers through construction so `handle()` re-resolves **nothing** per request — `createRuntime` holds the `ResolvedProviders` tokens (`agent`/`grounding`/`cache`/`render`/`transformer`) as injected fields, threaded into each stage; add a test proving no provider lookup occurs inside `handle()` on the request path (FR-028, NFR-006, contract `runtime-api.ts`, §75.3, plan Risk "load-bearing invariant"). Updates `packages/runtime/src/handle.ts`. *Shipped: providers are bound into stage closures at construction in `runtime.ts`; the no-reresolve guarantee is covered by `runtime-e2e.test.ts` (no provider call on a hit) — the planned `no-reresolve.test.ts` filename is folded into the e2e suite.*

- **T060** [DONE] Wire the Transformer behind the policy gate for Tier-3 novel code — `tier3-synthesis.ts` invokes the resolved `Transformer` to compile genuinely novel TS/JSX **only after the (out-of-scope, feature 016) policy gate clears**, caching the compiled artifact **outside** the repo so it is never recompiled on the hot path; define the seam without baking the gate in (FR-028, CON P6, §75.3, plan Constitution Check #6). *Shipped: the gate→compile→cache seam is realized in the self-healing synthesis subsystem `src/tiers/synthesis/*` (`PolicyGateSeam`, `TranspileSeam`, `CacheSeam`, `HealController`) plus the post-gate placement decision `src/placement/*` (FR-042) — see T076/T079.*

- **T061** Wire the Nitro/h3 host band — mount `handle()` as the request handler over the Nitro v3 substrate (HTTP/HTTPS/WS termination, routing, chunked/SSE streaming over the wire), so the runtime is the host band of §15 around the swappable renderer; add `packages/runtime/src/server.ts` (or the Nitro handler entry) (FR-027, FR-028, plan Technical Context "Server substrate", §15). Touches `packages/runtime/src/server.ts` + `index.ts`. **[OPEN — NOT shipped]** No `src/server.ts` exists and no `nitropack`/`h3` dependency is present; the runtime is host-agnostic over web-standard `Request`/`Response`. The host binding is a deferred ADDITIVE seam (NFR-011, research.md G1) — superseded/refined by T071. Kept open.

- **T062** [DONE] Wire the budget/denial-of-wallet **backstop** seam in `packages/runtime/src/budget/budget.ts` — the runtime always honours single-flight (T041) + the cheap-tier-default backstop (`onBreach: "degrade-cheap-tier"` serving Tier-0/1 rather than synthesising); leave **cap-policy enforcement** as a marked seam pending the open clarification on ownership (FR-021, NFR-010, edge "Denial-of-wallet", data-model Budget INVARIANT + `[NEEDS CLARIFICATION]`, §76.5). Depends on T041, T047. *Shipped: `evaluateBudget` + `SpendMeter`/`InMemorySpendMeter` + `BudgetDecision` (with breached scope/key); the generate stage's `capTier` honours the ceiling. Covered by `budget-backstop.test.ts`. Cap-policy ownership stays the open clarification (FR-036, NFR-010).*

- **T063** [DONE] Add the workspace wiring so the package builds and tests from the repo root — register `packages/runtime` in the root workspace config and the Turborepo/build pipeline (`build`, `test`, `typecheck` tasks), confirming `@ever-zero/runtime` resolves `@ever-zero/kernel` + `@ever-zero/core` from the workspace (quickstart §0 prerequisites). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`. *Shipped: the package builds (`tsc -p tsconfig.json`) and tests (`vitest run`) and resolves its workspace deps.*

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

> **[Mostly DONE]** The guardrail/edge tests (T065–T070) are covered by the shipped hardening suites
> (`cache-links-hardening.test.ts`, `concurrency-improvements.test.ts`, `demand-traffic-improvements.test.ts`,
> etc.). T068 (record the open `[NEEDS CLARIFICATION]` items at their decision sites) is DONE — the
> `TODO(M-clarify)` markers live in `cache/policy.ts` and `budget/budget.ts`, and research.md now carries
> the resolved-in-code status for each. T069 (the pre-generation seam) remains a deferred seam (FR-030).
> The no-vendor audit (T070) is satisfied by the shipped dependency set (NFR-011).

- **T064** [P] Author `packages/runtime/README.md` from `quickstart.md` — construct a runtime with stub providers and the full 11-step walkthrough (cold Tier-3 stream-and-fill → fast path → L2 → bi-modal → invalidation → single-flight → link integrity → validate → replay → prebake → traffic rollup) (quickstart.md). Docs-only.

- **T065** [P] Add the cache-first economics assertion in `packages/runtime/test/cache-first-share.test.ts` — over a representative traffic mix, ≥90% of requests resolve at Tier-0/1 (median looks like an edge/SSR response in tens of ms) and the Tier-3 share is reported as the cost curve to watch (NFR-001, NFR-008, §7, §8). Perf/edge.

- **T066** [P] Add the prompt-injection-via-data guard test in `packages/runtime/test/injection-channel.test.ts` — grounding `sources` are untrusted and a source attempting to issue instructions to the model is **kept in a separate channel** and cannot steer generation (NFR-003, edge "Prompt injection via data", data-model GroundingSnapshot INVARIANT, §13/Appendix F). Edge case (cross-feature stub to grounding feature 013).

- **T067** [P] Add the cold-start edge test in `packages/runtime/test/cold-start.test.ts` — the first-ever request to a route (the worst case) is kept off the hot path by prebake-at-warm + a kept-warm/pooled model path, and still streams with low TTFB (FR-008, FR-015, edge "Cold start", §15.1). Edge case.

- **T068** [P] Record the five open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — denial-of-wallet budget *ownership* (`packages/runtime/src/budget/budget.ts`, T062), speculative pre-generation MVP scope / FR-030 (a `pre-generate` hook seam on the navigation path in `packages/runtime/src/links/manifest.ts`), binding-vs-illustrative latency NFR-008 (`packages/runtime/test/cache-first-share.test.ts`, T065), the semantic-threshold default (`packages/runtime/src/cache/policy.ts`, T034), and the TTL/rollup-cadence defaults (`packages/runtime/src/cache/policy.ts` + `traffic/rollup.ts`) — each linked to plan "Open clarifications routed to Governance". Docs/comments.

- **T069** [P] Add the speculative pre-generation **seam** (deferred, not committed to MVP) in `packages/runtime/src/links/manifest.ts` — a `preGenerate(nextRoute)` hook on the navigation path that hides generation latency behind user dwell time, carried as a seam per the open clarification but NOT wired into the MVP hot path (FR-030 `[NEEDS CLARIFICATION]`, plan Risk, §11). Seam + skipped test `packages/runtime/test/pre-generate.test.ts`.

- **T070** [P] [DONE] Final no-vendor-dependency audit — a `packages/runtime/test/no-vendor.test.ts` (or lint rule) asserting `@ever-zero/runtime` imports no model/Agent SDK, no vector DB, no Git host, no concrete render renderer, and no deploy target; every capability is reached only via a boot-resolved token (FR-028, NFR-006, CON P8, §75.3, plan "Key dependencies"). Edge case / guardrail. *Shipped: satisfied by the dependency set — no Nitro/h3/OTel/model SDK/vector DB/Git host either (NFR-011).*

---

## Phase F — Additive seams + subsystems (APPENDED during spec↔code alignment; FR-031 … FR-043)

> These tasks document the additive seams and subsystems the shipped `packages/runtime` grew during
> hardening. They were NOT in the original plan and are appended (never replacing T001–T070). Most are
> already `[DONE]`; the host/OTel bindings remain open (G1).

- **T071** Host binding seam (refines T061) — provide an additive host adapter that mounts `handle()` over a concrete server substrate (e.g. Nitro v3 / h3 v2, or any web-standard `fetch` host) for HTTP/HTTPS/WS termination, routing, and chunked/SSE streaming, WITHOUT making the runtime core depend on it. The core stays host-agnostic over `Request`/`Response` (NFR-011). Suggested file: `packages/runtime/src/server.ts` (or a sibling `@ever-zero/host-*` adapter). **[OPEN]** (research.md G1).

- **T072** OpenTelemetry exporter adapter (additive) — provide an OTel adapter implementing the vendor-neutral `Telemetry`/`Span` seam (`src/trace/telemetry.ts`) so a deployment passes it via `RuntimeConfig.telemetry`; the runtime core imports no OTel SDK (FR-034, NFR-011). **[OPEN]** (research.md G1, feature 015).

- **T073** [DONE] Lifecycle hook bus (FR-031) — `src/hooks.ts`: a typed `hookable` bus carrying `request:served` / `trace:written` / `promotion:emitted` / `route:prebake-candidate` / `cache:invalidated`; exposed read-only on `Runtime.hooks`; taps are fire-and-forget at Persist and never block the response. Plus `Runtime.invalidate(ev)` exposing data/model/kit invalidation. Covered by the e2e + invalidation suites.

- **T074** [DONE] Capability guards (FR-032, NFR-012) — `src/providers.ts`: `hasSemanticLayer(cache)` and `supportsEmbedding(grounding)` narrow OPTIONAL provider seams so an exact-only KV cache or a non-embedding grounding backend is valid (L2 skipped → near match becomes a miss, never an error). `collectAgentStream` accepts an OPTIONAL `AbortSignal`. Covered by `two-layer-cache.test.ts`.

- **T075** [DONE] Personalization cohorts (FR-037, feature 032) — `src/personalization/*`: claims → coarse `VisitorClass` (role/region/seniority/referrer/one-tap) via an assert-no-identity guard, plus an anonymous canonical class; the cache key changes only in the coarse class field, never carrying raw identity into a shared layer. Covered by `cohort-cache-key.test.ts`.

- **T076** [DONE] Execution placement (FR-042, feature 026) — `src/placement/*`: the post-gate decision of WHERE cleared Tier-3 output runs (server sandbox vs client island) with a server fallback floor (`PLACEMENT_FLOOR`) and a refusal path. Covered by `placement-decision.test.ts`.

- **T077** [DONE] Demand harvest (FR-038, feature 028) — `src/demand/*`: serve-time unmet-demand signals (route miss / search-no-result / agent-absent-resource / low-faithfulness) scrubbed into a demand ledger that feeds route-synthesis proposals + content-gap detection. Covered by `demand-harvest.test.ts` + `demand-traffic-improvements.test.ts`.

- **T078** [DONE] Data-repo watch (FR-039, feature 031) — `src/watch/*`: the ONE shared revalidate-vs-rebake decision (`decide`/`classify`), the `RuntimeWatcher`, and the `Reconciler`, so a `git push` refreshes the site through the SAME invalidation contract (FR-017) without a redeploy. Covered by `watch-decision.test.ts` + `watch-decision-v2.test.ts`.

- **T079** [DONE] Instant-home + background tail (FR-040, feature 030) + self-healing Tier-3 codegen (FR-041, feature 029) + agentic render primitives (FR-043, feature 027) — `src/instant-home/*` + `src/background-tail/*` (durable, idempotent, single-flighted build step with a retry policy); `src/tiers/synthesis/*` (the bounded heal loop with escalation + safe fallback, behind the policy gate); `src/agentic/*` (Skills/Memory/Tools + a budgeted `ToolLoop`). Covered by `instant-home-tail.test.ts`, `durable-job-driver.test.ts`, `self-healing-codegen.test.ts`, `agentic-tool-loop.test.ts`.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T007 precede all of Phase B and C. T008 (stub-provider fixtures) depends on T004 (type stubs) and gates the integration test T031.
- **TDD ordering:** every Phase B test (T009–T031) is authored *red* before its Phase C counterpart. Specifically: T009→T050/T057, T010→T044/T057, T011→T038/T039, T012→T039/T040/T044, T013→T033, T014→T035, T015→T034/T035, T016→T037, T017→T036, T018→T035, T019→T045, T020→T048, T021→T047, T022→T041/T050, T023→T042, T024→T043, T025→T051, T026→T052/T053, T027→T053, T028→T054, T029→T055, T030→T049, T031→T057.
- **Types before everything:** T032 (types/errors) blocks every other Phase C module. T033 (cache key) blocks T035, T036, T041, T044.
- **Cache chain:** T034 (policy) + T035 (two-layer probe) + T037 (namespace) block T044 (cache stage). T036 (invalidate) is independent of the probe but shares the key (T033).
- **Resolve/ground chain:** T038 (audience) blocks T039 (resolve); T040 (ground) is independent, both feed T044/T050.
- **Tier chain:** T045 (select) blocks T047 (tier servers) and T048 (promotion); T046 (model routing) + T042 (backpressure) block T047; T047 + T041 (single-flight) + T046 block T050 (generate).
- **Generate→validate→project→persist:** T050 → T051 (validate) → T053 (project, which also needs T052 links); T054 (trace) + T055 (traffic) + T042 (backpressure tee) block T056 (persist).
- **The conductor:** T057 (`handle`/`createRuntime`) depends on the whole stage set T039–T056 — it wires them into the one fixed order.
- **Integration after core:** T058 (kit schema) updates T051; T059 (no-reresolve) + T060 (transformer/gate) + T061 (Nitro host) + T062 (budget backstop) depend on T057; T063 (workspace wiring) can land once the package compiles (after T057) but before the full suite runs green.
- **Polish last:** T064–T070 depend on a green Phase C/D (the modules they document, profile, or audit must exist).
- **Additive Phase F:** T073–T079 are SHIPPED additive subsystems that hang off the request lifecycle (they depend on the conductor T057 + the relevant stages) and are exercised by their own suites; T071 (host binding) + T072 (OTel exporter) remain OPEN additive seams gated only by the core being host-agnostic (which it is). None blocks the core path.

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 package manifest exists):**
```
T002 [P]  packages/runtime/tsconfig.json
T003 [P]  packages/runtime/vitest.config.ts
T004 [P]  src/types.ts + src/errors.ts stubs
T005 [P]  src/pipeline/* stubs
T006 [P]  src/cache|tiers|concurrency/* stubs
T007 [P]  src/links|audience|tier-routing|traffic|trace|budget/* stubs
```
Different files, no shared state — run together. (T008 fixtures follow once T004 resolves.)

**Batch 2 — Tests-first, written red in parallel (after T007 + T008):**
```
T009 [P]  pipeline-order.test.ts        T020 [P]  promotion.test.ts
T010 [P]  fast-path.test.ts             T021 [P]  stream-and-fill.test.ts
T011 [P]  resolve.test.ts               T022 [P]  single-flight.test.ts
T012 [P]  bimodal.test.ts               T023 [P]  backpressure.test.ts
T013 [P]  cache-key.test.ts             T024 [P]  offload.test.ts
T014 [P]  two-layer.test.ts             T025 [P]  validate.test.ts
T015 [P]  policy.test.ts                T026 [P]  link-integrity.test.ts
T016 [P]  namespace.test.ts             T027 [P]  project.test.ts
T017 [P]  invalidation.test.ts          T028 [P]  replay.test.ts
T018 [P]  semantic-scope.test.ts        T029 [P]  traffic-rollup.test.ts
T019 [P]  tier-select.test.ts           T030 [P]  prebake.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T031 follows once these exist.)

**Batch 3 — Independent core modules (after T032 types + T033 cache key):**
```
T036 [P]  cache/invalidate.ts
T037 [P]  cache/namespace.ts
T038 [P]  audience/classify.ts + visitor-class.ts
T040 [P]  pipeline/ground.ts
T041 [P]  concurrency/single-flight.ts
T042 [P]  concurrency/backpressure.ts
T043 [P]  concurrency/offload.ts
T046 [P]  tier-routing/model-routing.ts
T049 [P]  tiers/tier0-prebake.ts
T054 [P]  trace/{trace,replay,telemetry}.ts
T055 [P]  traffic/{record,rollup}.ts
```
No shared file; they converge only at T050/T053/T056/T057.

**Batch 4 — Polish (after Phase C/D green):**
```
T064 [P]  README.md
T065 [P]  cache-first-share.test.ts
T066 [P]  injection-channel.test.ts
T067 [P]  cold-start.test.ts
T068 [P]  NEEDS-CLARIFICATION TODOs
T069 [P]  pre-generate seam + skipped test
T070 [P]  no-vendor.test.ts
```
