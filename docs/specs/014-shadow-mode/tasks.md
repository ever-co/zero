# Tasks: Shadow-mode adoption

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the shadow contracts in `packages/core/src/shadow/*` (`@ever-zero/core` — `ReverseProxyFront`, `Observer`, `Learner`, `ParityScorer`, `CutoverController`, `PrivacyGate` interfaces + the corpus/route/parity/cut-over model types) and the runtime-installed plugin `packages/plugins/shadow` (`@ever-zero/shadow` — token `shadow`: proxy handler, observer, privacy gate, learner, shadow-renderer, parity-scorer, cut-over controller, unstorage-backed storage), plus the shadow-aware branch in `packages/runtime` and the `0 shadow` / `0 shadow promote` verbs in `apps/cli`. The plugin kernel/SDK (`@ever-zero/plugin`, `@ever-zero/kernel`, feature 001), the render path (`RenderEngine`/json-render), the `AgentProvider` backend, the §35 data-source binders, and the projection/cache tiers are **consumed here, not redefined** (plan "out of scope" / "consumed, not redefined").
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green. The transparent-proxy guarantee (AS-1), the PII-strip-before-persist gate (FR-015), and the never-replay-mutations invariant (FR-013) are each pinned by a red test before any code that could violate them is written.

---

## Status

> No task below is removed. This banner records which tasks are genuinely done in code and which remain open, so the plan and the tree agree.
>
> **Done in code (CLI verb surface — feature 005 delivered FR-023/FR-024, this feature's FR-020–FR-022):**
> - **The `0 shadow` + `0 shadow promote` surface (subset of T044)** — `apps/cli/src/commands/shadow/index.ts` and `apps/cli/src/commands/shadow/promote.ts` exist and ship as the oclif `shadow` topic. They are M2 *surface stubs*: URL validation + shadow-domain derivation, variadic promote with `isMutationRoute` mutation exclusion and a `Cutover { originFallback:true, reversible:true }` record. The eligibility gate and the proxy/parity wiring remain `TODO(M2)`. The `0 shadow progress`/`0 shadow demote` half of T044 is **not** shipped.
> - **Part of T024 (CLI test)** — `apps/cli/test/commands/shadow-promote.test.ts` ships, pinning `isMutationRoute`. The `0 shadow <url>` and `0 shadow progress` assertions of T024 remain to write.
>
> **Not yet started (all of the feature-014 runtime):** T001–T023, T025–T043, T045–T052, and the remainder of T024/T044. None of `packages/core/src/shadow/*` or `packages/plugins/shadow/*` exists in the tree. The TDD-red ordering below still governs once Phase A starts.
>
> New surface-seam tasks discovered in shipped code are appended as **T053–T056** (Phase F) — they do not renumber or replace anything above.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** Add the shadow contract surface to `@ever-zero/core` — extend `packages/core/package.json` `exports` with `./shadow` → `./src/shadow/index.ts`, add `zod` (validation sketches travel with the contract) and a `standard-schema` peer, and ensure `vitest` is a devDep. Core stays vendor-free: NO Nitro/h3, NO AI SDK, NO render engine, NO unstorage dependency — those belong to the plugin only (plan "Project Structure"; Constitution Principle 8).

- **T002** [P] Create the `@ever-zero/shadow` plugin manifest at `packages/plugins/shadow/package.json` — name `@ever-zero/shadow`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`); `peerDependencies` on `@ever-zero/core` + `@ever-zero/plugin`; dependencies: `h3`/`nitropack` (proxy substrate, Appendix L.1), `unstorage` (corpus + parity series, Appendix L.4), `zod` (Standard Schema validation, Appendix L.3); `@ever-zero/runtime`/`@ever-zero/core` as type deps only; `vitest` devDep. The Agent and render engine are reached only through provider tokens, NOT depended on directly (NFR-008, plan "Agent / Render").

- **T003** [P] Add `packages/core/tsconfig.json` (or extend the existing one) so `src/shadow/*` is included, extending `../../tsconfig.base.json` with `strict: true` and `exactOptionalPropertyTypes: true` (the `piiStripped: true` / `originFallback: true` literal-true invariants are load-bearing — data-model "Validation").

- **T004** [P] Add `packages/plugins/shadow/tsconfig.json` extending `../../../tsconfig.base.json` with `strict: true` and project references to `../../core` and `../../plugin` (types only), so the plugin imports contracts as types without a vendor edge into core (plan "Project Structure"; D8 of feature 001).

- **T005** [P] Add `packages/core/vitest.config.ts` coverage for `src/shadow/test/*` and `packages/plugins/shadow/vitest.config.ts` wiring Vitest over `packages/plugins/shadow/test/`, including a `tsc --noEmit` typecheck script so the literal-true and `RouteKind` discriminant invariants are compile-checked (data-model enums; FR-013).

- **T006** [P] Add the empty contract scaffolding for `@ever-zero/core` shadow surface — stub files (each exporting `{}` or `throw new Error('not implemented')`) at `packages/core/src/shadow/index.ts`, `proxy.ts`, `corpus.ts`, `learn.ts`, `parity.ts`, `cutover.ts`, `privacy.ts`, so plugin + test imports resolve while tests are written red (plan "Project Structure").

- **T007** [P] Add the empty source-tree scaffolding for `@ever-zero/shadow` — typed stubs that throw `not implemented` at `packages/plugins/shadow/src/index.ts`, `proxy-handler.ts`, `observer.ts`, `privacy-gate.ts`, `learner.ts`, `shadow-renderer.ts`, `parity-scorer.ts`, `cutover-controller.ts`, `storage.ts`, so Phase B tests compile and fail (plan "Project Structure").

- **T008** Add the shared test fixtures used across the suite under `packages/plugins/shadow/test/fixtures/` — `fake-origin.mjs` (a throwaway origin serving `GET /products`, `GET /product/:id`, `GET /search?q=`, and `POST /cart` — the mutation, quickstart §0), `drive-traffic.mjs` (a GET-only traffic mix + one authenticated request carrying a fake cookie/secret + a PII field, quickstart §2), and an `ever.yml` selecting the `shadow` token. Depends on T006/T007 exports being import-resolvable; gates the integration tests T020–T024.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### `@ever-zero/core` shadow-contract tests

- **T009** [P] Write `packages/core/src/shadow/test/contract-shape.test.ts` validating the Zod sketches in `contracts/shadow.contract.ts` against fixture data — `zRequestResponsePair` rejects a pair whose `piiStripped` is not `literal(true)` (FR-015, data-model "RequestResponsePair"); `zParityScore.contentParity` is constrained to `[0,1]` and rejects 1.4 (data-model "ParityScore"); `zCutoverBar` requires `requireBoundDataSource` (R3); `zRouteKind`/`zRouteState` reject unknown members (data-model "Enumerations"). Must fail (stub throws).

- **T010** [P] Write `packages/core/src/shadow/test/model-invariants.test.ts` as positive + **negative** type fixtures — a `MutationRoute` with `kind:"mutation"` MUST have `state:"excluded"` and a `// @ts-expect-error` proves `kind:"mutation"` with `state:"cutover"` fails `tsc --noEmit` (FR-013, data-model "MutationRoute"); `Cutover.originFallback` and `RequestResponsePair.piiStripped` are `literal true` (a `false` assignment must `@ts-expect-error`). Must fail until the discriminated model types exist.

### Step 1 — Proxy & observe tests

- **T011** [P] Write `packages/plugins/shadow/test/proxy-passthrough.test.ts` — drive `ReverseProxyFront.handle(req)` against the fake origin and assert, for a non-cut-over route, the served `Response` body is **byte-identical** to the direct origin response (transparent-proxy guarantee, FR-002, AS-1, NFR-007, quickstart §1); assert observation does NOT alter or delay the served response (capture is off the hot path, R7, plan "Performance"). Must fail.

- **T012** [P] Write `packages/plugins/shadow/test/observer.test.ts` — `Observer.capture()` records a `RequestResponsePair` (URL/params/headers/method/visitorClass + status/bodyKind/body) and associates `UpstreamCall`s (a SPA XHR / headless back-end call observed through the proxy) with the request they served (FR-003, FR-004, AS-2, data-model "RequestResponsePair"/"UpstreamCall"); an `UpstreamCall` whose `observable:false` is recorded so the learner can fall back (FR-016). Must fail.

- **T013** [P] Write `packages/plugins/shadow/test/privacy-gate.test.ts` — the **gate before persist**: `PrivacyGate.classify()` buckets a request by visitor class (§56) and `strip()` removes PII/secrets (Set-Cookie, password, ssn, email) so the resulting pair carries `piiStripped:true`; assert no pair reaches storage until `strip()` has run and that learning is scoped per request/tenant and never crosses tenants (FR-015, NFR-005, AS-9, quickstart §2, data-model "VisitorClassRef"). Must fail.

### Step 2 — Learn tests

- **T014** [P] Write `packages/plugins/shadow/test/learner.test.ts` — `Learner.learn(corpus)` infers routes (FR-005), the data behind each route from responses (FR-006), repeated component shapes proposed as `candidateKitSchemas` (FR-007, §9.2), and the endpoint→route call graph proposed as `candidateTools` (FR-008, §24.1); the Agent is reached ONLY through an injected `AgentProvider` (no direct SDK import — assert via a mock provider, NFR-008); where upstream calls are `observable:false`, `learn` falls back to response-diff inference (FR-016, AS-edge "invisible call graph"). Must fail.

- **T015** [P] Write `packages/plugins/shadow/test/classify-kind.test.ts` — `Learner.classifyKind()` is **default-deny**: a `GET`/idempotent read → `"read"`; a `POST /cart` (and any side-effecting method) → `"mutation"`; anything ambiguous → `"unknown"`; a `mutation`/`unknown` route MUST land in `state:"excluded"` and is never replayed nor auto-promoted (FR-013, AS-7, R10, plan "Mutation misclassification", data-model "MutationRoute"). Must fail.

### Step 3 — Shadow-render tests

- **T016** [P] Write `packages/plugins/shadow/test/shadow-renderer.test.ts` — `ShadowRenderer.render(route)` produces a `ShadowRender` through the **standard deterministic render path** (injected `RenderEngine` token, json-render IR): the same `(intent, dataVersion, seed)` yields byte-identical output (NFR-003, data-model "ShadowRender"); the render is published only on the owner-only `ShadowDomain` and an ordinary-visitor request to that domain is denied (FR-009, NFR-005, data-model "ShadowDomain"). Must fail.

### Step 4 — Continuously evaluate tests

- **T017** [P] Write `packages/plugins/shadow/test/parity-scorer.test.ts` — `ParityScorer.score()` diffs a shadow render against the live origin response and returns a `ParityScore` with `contentParity` in `[0,1]` plus `latencyVsOrigin` (FR-010, §24.2); scoring is a **time-series, not one-shot** — a second score after more traffic appends to per-route history (FR-010, FR-018, quickstart §4); a **mutation route is never scored** (no replay, no `ParityScore`, FR-013, data-model "ParityScore"). Must fail.

### Step 5 — Cut-over tests

- **T018** [P] Write `packages/plugins/shadow/test/cutover-controller.test.ts` — `isEligible` is true only when the latest `ParityScore` meets the `CutoverBar` AND (if `requireBoundDataSource`) `boundDataSourceRef` is set (R2, R3, data-model "CutoverBar"); `promote()` requires eligibility, retains the origin as fallback (`originFallback:true`, FR-012), preserves the origin URL (NFR-006), and **refuses** a below-bar route (`/search`) and a mutation (`/cart`) (FR-011, FR-013, quickstart §5); `demote()` reverses a cut-over back to origin (NFR-004). Must fail.

- **T019** [P] Write `packages/plugins/shadow/test/cold-routes.test.ts` — a route with little/no traffic is `state:"cold"` and stays on the origin, and a cold route MUST NOT block promotion of an already-`eligible` route; it leaves `cold` only when the §8.1 traffic signal marks enough traffic (FR-014, AS-8, R5, data-model "ColdRoute"). Must fail.

### Storage & manifest tests

- **T020** [P] Write `packages/plugins/shadow/test/storage.test.ts` — the corpus, parity time-series, and route catalog persist through an injected **unstorage** driver (memory in test) and **never** the data repo; corpora are scoped per tenant and MUST NOT be merged across tenants (NFR-002, FR-015, data-model "LearningCorpus", plan "Storage"). Depends on the fixtures (T008). Must fail.

- **T021** [P] Write `packages/plugins/shadow/test/manifest.test.ts` — the `@ever-zero/shadow` plugin manifest declares `token:"shadow"`, `provides` the six contract interfaces, and **least-privilege capabilities**: `networkHosts` is exactly the origin host(s), `secrets` are referenced by name only, `storage:"unstorage"`; assert NO undeclared host and NO secret value embedded in `ever.yml` (R1, FR-015, contract `ShadowPluginManifest`, plan Constitution rows 8–9). Must fail.

### End-to-end integration tests

- **T022** Write `packages/plugins/shadow/test/loop-e2e.test.ts` end-to-end against the fake origin, exercising the full five-step loop — start shadow → drive GET-only traffic → learn routes (incl. `/cart` as mutation-excluded) → shadow-render → score parity → promote a cleared route with origin-as-fallback, and refuse `/search` (below bar) and `/cart` (mutation) (quickstart §1–6; FR-002→FR-014). Depends on the fixtures (T008) and all unit specs (T011–T021) existing red.

- **T023** [P] Write `packages/plugins/shadow/test/origin-down.test.ts` — after a route is cut over, stopping the origin and hitting that route MUST NOT hard-error: `CutoverController.onOriginUnavailable()` serves the last-good render (R4 default), and the route stays addressable at the same URL (NFR-006). Encode the open `[NEEDS CLARIFICATION: origin-down fallback]` as a TODO/skipped assertion pending Governance (spec Clarification 3). Must fail.

- **T024** [P] Write `packages/cli`/`apps/cli` command test `apps/cli/test/shadow.test.ts` — `0 shadow <url>` returns a `shadowDomainUrl`, `0 shadow promote <route...>` cuts routes over, and `0 shadow progress` reports learned routes, per-route parity + latency, and mutation exclusions (`/cart — mutation, never replayed`) (FR-018, contract `ShadowCliSurface`, quickstart §1/§3/§5, §71.3). Must fail.
  > **Partially shipped:** `apps/cli/test/commands/shadow-promote.test.ts` exists and pins `isMutationRoute` (the mutation-exclusion arm of `0 shadow promote`). Still to write: the `0 shadow <url>` → `shadowDomainUrl` assertion (against `commands/shadow/index.ts`) and the `0 shadow progress` assertion (verb not yet built). Keep this task; complete the remaining arms.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/core` shadow contracts (no plugin dependency — implement first)

- **T025** Implement the shared enums + scalar/model types in `packages/core/src/shadow/corpus.ts` and the enum block in `index.ts` — `RouteKind`, `RouteState`, `BodyKind`, `VisitorClassRef`, `RequestResponsePair`, `UpstreamCall`, `LearningCorpus` with the `piiStripped: true` literal invariant, mirroring `contracts/shadow.contract.ts` + data-model "Enumerations"/"RequestResponsePair"/"UpstreamCall"/"LearningCorpus". Makes the corpus half of T009/T010 green. No plugin dependency.

- **T026** [P] Implement `packages/core/src/shadow/learn.ts` — `LearnedRoute`, `RouteKind` discrimination, `KitSchemaProposal`, `ToolProposal`, and the `MutationRoute`/`ColdRoute` specialisations with their hard invariants (`kind:"mutation" ⇒ state:"excluded"`; `cold` never blocks) and the `Learner` interface (`learn`, `classifyKind`) (FR-005–FR-008, FR-013, FR-016, data-model "LearnedRoute"/"MutationRoute"/"ColdRoute"). Makes the route-type half of T010 green. Depends on T025.

- **T027** [P] Implement `packages/core/src/shadow/proxy.ts` — `OriginSite`, `ShadowDomain`, `ShadowRender`, `ReverseProxyFront` (`handle`/`cutoverRoutes`), and `Observer` interfaces with the byte-faithful pass-through invariant noted (FR-002, FR-003, FR-009, data-model "OriginSite"/"ReverseProxyFront"/"ShadowRender"/"ShadowDomain"). Depends on T025.

- **T028** [P] Implement `packages/core/src/shadow/parity.ts` — `ParityScore`, `ParityScorer`, and `CutoverBar` (with `requireBoundDataSource` and the `[NEEDS CLARIFICATION] minContentParity` default left as a documented field) (FR-010, R2, R3, data-model "ParityScore"/"CutoverBar"). Makes the parity half of T009 green. Depends on T025, T026.

- **T029** [P] Implement `packages/core/src/shadow/cutover.ts` — `Cutover` (with `originFallback:true`/`reversible:true` literals) and the `CutoverController` interface (`isEligible`, `promote`, `demote`, `onOriginUnavailable`) (FR-011, FR-012, NFR-004, NFR-006, R4, data-model "Cutover"). Depends on T026, T028.

- **T030** [P] Implement `packages/core/src/shadow/privacy.ts` — `PrivacyGate` (`classify`/`strip`) binding `VisitorClassRef` (§56) and the PII/secret-strip contract (Appendix F), with the gate-before-persist precondition documented (FR-015, NFR-005, data-model "VisitorClassRef"). Depends on T025.

- **T031** Re-export the full shadow contract surface from `packages/core/src/shadow/index.ts` (enums, all model types, the six interfaces + `PrivacyGate`), so `@ever-zero/shadow` consumes a single stable entry. Makes T009 fully green. Depends on T025–T030.

### `@ever-zero/shadow` plugin

- **T032** Implement `packages/plugins/shadow/src/storage.ts` — the unstorage-backed corpus + parity time-series + route catalog, keyed per tenant, with an injectable driver (memory/FS/Redis/CF-KV) and a hard no-data-repo-write rule (NFR-002, FR-015, plan "Storage"). Makes T020 green. Consumed by most modules below.

- **T033** Implement `packages/plugins/shadow/src/privacy-gate.ts` — visitor-class bucketing (§56) + PII/secret stripping (Appendix F) as a synchronous gate that runs **before** any persist; per-request, per-tenant scoping enforced here (FR-015, NFR-005, R9). Makes T013 green. Depends on T030 (contract), T032.

- **T034** Implement `packages/plugins/shadow/src/proxy-handler.ts` — the Nitro/h3 handler implementing `ReverseProxyFront.handle()`: for a non-cut-over route, stream the **byte-faithful** origin response straight to the visitor (synchronous path); for a cut-over route, serve the Ever Zero render with origin as fallback (FR-002, AS-1, NFR-007, R7, data-model "ReverseProxyFront"). Makes T011 green. Depends on T027 (contract), T029.

- **T035** Implement `packages/plugins/shadow/src/observer.ts` — record the served exchange **off the hot path**: build the `RequestResponsePair` + associated `UpstreamCall`s, run them through the PrivacyGate, and persist via storage (best-effort, never delaying the response) (FR-003, FR-004, R7). Makes T012 green. Depends on T033, T032, T027.

- **T036** Implement `packages/plugins/shadow/src/learner.ts` — corpus → routes/data/shapes/call-graph via an injected `AgentProvider` (AI SDK 6 + AI Gateway default, `Output.object` + Zod), plus the **default-deny** `classifyKind` (mutations/unknown → excluded) and the `observable:false` response-diff fallback (FR-005–FR-008, FR-013, FR-016, NFR-008, R10). Makes T014 + T015 green. Depends on T026 (contract), T032.

- **T037** Implement `packages/plugins/shadow/src/shadow-renderer.ts` — render learned routes through the injected `RenderEngine` (json-render IR + constrained kit) onto the owner-only `ShadowDomain`, deterministic by `(intent, dataVersion, seed)`; deny ordinary-visitor access to the shadow domain (FR-009, NFR-003, NFR-005). Makes T016 green. Depends on T027 (contract), T036.

- **T038** Implement `packages/plugins/shadow/src/parity-scorer.ts` — the default `ParityScorer`: content diff + coverage + warm-latency-vs-origin, appended to the per-route time-series in storage; mutation routes are skipped (never scored) (FR-010, FR-018, FR-013, §24.2, R6). Makes T017 green. Depends on T028 (contract), T032, T037.

- **T039** Implement `packages/plugins/shadow/src/cutover-controller.ts` — `isEligible` (latest score ≥ bar AND bind-before-promote where required), owner-driven `promote` (origin retained as fallback, URL preserved, refuses below-bar + mutation/unknown), `demote` (reverse), and `onOriginUnavailable` (R4 last-good-render default); update `RouteState` and the proxy's `cutoverRoutes` set (FR-011, FR-012, FR-013, NFR-004, NFR-006, R4). Makes T018 + T023 green. Depends on T029 (contract), T038, T034.

- **T040** Implement the cold-route handling within `packages/plugins/shadow/src/learner.ts` (state machine `observed→cold→learning→shadowing→eligible→cutover`) and wire the §8.1 traffic signal so a cold route waits without blocking eligible routes (FR-014, AS-8, R5, data-model "ColdRoute"/"RouteState"). Makes T019 green. Depends on T036.

- **T041** Implement the plugin entry + manifest in `packages/plugins/shadow/src/index.ts` — `definePlugin` declaring `token:"shadow"`, providing the six interfaces, with **least-privilege capabilities** (`networkHosts` = origin host(s), `secrets` by name, `storage:"unstorage"`), assembling proxy-handler/observer/privacy-gate/learner/shadow-renderer/parity-scorer/cutover-controller/storage into the bootable plugin (R1, FR-015, contract `ShadowPluginManifest`). Makes T021 + T022 green. Depends on T032–T040.

---

## Phase D — Integration (wire into runtime / CLI / kernel as relevant)

- **T042** Add the shadow-aware branch to the runtime request lifecycle in `packages/runtime/src/index.ts` — a promoted (`cutover`) route is served by Ever Zero, a miss/non-cut-over route falls through to the origin proxy, and a cut-over route whose origin is down hits `onOriginUnavailable` (FR-002, FR-011, FR-012, R4, R7, plan "Project Structure: runtime"). Threads the `ReverseProxyFront`/`CutoverController` from the `shadow` plugin token; no vendor wiring — token-resolved only.

- **T043** Wire least-privilege grants into the plugin boot path so the kernel hands `@ever-zero/shadow` only its declared `networkHosts` (the one origin) and named secrets, and the proxy-handler/observer call sites receive exactly those handles (FR-014→ NFR-005, R1, plan Constitution row 9). Updates `packages/plugins/shadow/src/index.ts` capability wiring against the kernel `PluginContext` (feature 001 seam).

- **T044** Implement the `0 shadow` CLI verbs (oclif + Ink) — `0 shadow <url>` (start proxy + return shadow domain URL), `0 shadow promote <route...>` (cut over via `CutoverController`, refuse below-bar + mutation), and `0 shadow progress [--parity] [--dump-corpus]` (learned routes, per-route parity + latency, mutation exclusions) per `ShadowCliSurface` (FR-011, FR-013, FR-018, §71.3, quickstart §1/§3/§5). Makes T024 green. Depends on T041.
  > **Drift fix:** the verbs ship as an oclif **topic** — `apps/cli/src/commands/shadow/index.ts` (`0 shadow <url>`) and `apps/cli/src/commands/shadow/promote.ts` (`0 shadow promote <route…>`) — not a single `apps/cli/src/commands/shadow.ts`. The `shadow` + `shadow:promote` *surface* is shipped (FR-020–FR-022) but as **M2 stubs**: `index.ts` validates the URL and derives the shadow-domain URL with a `TODO(M2)` for standing up the `ReverseProxyFront`; `promote.ts` excludes mutations and records a `Cutover` with a `TODO(M2)` for the `CutoverController.isEligible` gate. **Remaining for T044:** (a) wire the eligibility/parity gate into `promote.ts` once T039 lands (also FR-023); (b) add the missing `0 shadow progress` verb at `apps/cli/src/commands/shadow/progress.ts`; (c) add `0 shadow demote` at `apps/cli/src/commands/shadow/demote.ts` (quickstart §5e); (d) replace the surface stubs' `TODO(M2)` with real proxy/parity wiring threaded from the `shadow` plugin token.

- **T045** Wire the confirmed-facts data-repo writer — only confirmed route config, confirmed kit schemas, and bound data-source references flow into `.ever/` via the existing reviewable-commit writer, **never code and never a corpus/render** (NFR-002, Constitution Principles 1 & 10). Updates `packages/plugins/shadow/src/cutover-controller.ts` (commit-on-promote) and adds `packages/plugins/shadow/test/data-repo-facts.test.ts` proving nothing executable is written.

- **T046** Add the workspace wiring so the package + plugin build and test from the repo root — register `packages/plugins/shadow` (and the `@ever-zero/core` shadow export) in the root workspace config and the Turborepo pipeline (`build`, `test`, `typecheck`), confirming `@ever-zero/shadow` resolves from the workspace and the `ever.yml` token selection loads it (quickstart "Prereqs"). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T047** [P] Author `packages/plugins/shadow/README.md` from `quickstart.md` — the five-step loop (proxy & observe → learn → shadow-render → evaluate → cut over), the fake-origin verification walkthrough, and the `0 shadow` commands (FR-001, plan §, quickstart). Docs-only.

- **T048** [P] Add the hot-path performance assertion in `packages/plugins/shadow/test/hot-path.test.ts` — prove observation/scoring never sits on the visitor request path: a pass-through response is served with capture stubbed to block, and the served response still returns within budget (NFR-007, R7, plan "Live-traffic safety"). Edge case / perf.

- **T049** [P] Add the deterministic-render guard in `packages/plugins/shadow/test/determinism.test.ts` — same `(intent, dataVersion, seed)` ⇒ byte-identical shadow render across runs, so parity scoring compares stable output (NFR-003, quickstart "done" table). Edge case.

- **T050** [P] Add the tenant-isolation guard in `packages/plugins/shadow/test/tenant-isolation.test.ts` — assert no corpus/route/parity entity joins across `tenantId`, and an authenticated/personalised response from tenant A never appears in tenant B's corpus (FR-015, NFR-005, data-model "Tenant isolation invariant"). Edge case / guardrail.

- **T051** [P] Add the no-direct-vendor audit in `packages/core/src/shadow/test/no-vendor.test.ts` (or lint rule) — assert `@ever-zero/core`'s shadow surface imports NO Nitro/h3, NO AI SDK, NO render engine, NO unstorage (contracts only); the plugin reaches the Agent and render engine ONLY through provider tokens (NFR-008, Constitution Principle 8, plan "Project Structure"). Edge case / guardrail.

- **T052** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — the cut-over bar default (`packages/core/src/shadow/parity.ts`, `CutoverBar.minContentParity`, R2), the fresh-not-frozen bind-before-promote threshold (`packages/plugins/shadow/src/cutover-controller.ts`, R3), origin-down fallback (`packages/plugins/shadow/src/cutover-controller.ts#onOriginUnavailable`, R4, T023), cold-route warming threshold (`packages/plugins/shadow/src/learner.ts`, R5), and proxy-as-core-vs-plugin residual (`packages/plugins/shadow/src/index.ts`, R1) — each linked to research.md "Open items". Docs/comments.

---

## Phase F — Surface seams discovered in shipped code (additive; never replaces A–E)

> These pin behaviour already in the tree (the M2 CLI surface) plus the small verbs it implies, so the shipped surface is itself tested and documented while the feature-014 runtime is built out. None renumbers an existing task.

- **T053** [DONE] The `0 shadow <url>` surface — `apps/cli/src/commands/shadow/index.ts`: validate the origin is an absolute `http(s)` URL (reject non-HTTP + malformed with `bad-url`, exit `2`), require an Ever Zero repo (`not-an-ever-repo`, exit `2`), derive the owner-only shadow-domain URL, return `{ phase:"shadow", origin, shadowDomainUrl, ownerOnly:true }` (FR-020; feature 005 FR-023). *Shipped as an M2 surface stub — the `ReverseProxyFront` standup remains a `TODO(M2)` realized by T034/T041/T042.*

- **T054** [DONE] The `0 shadow promote <route…>` surface + `isMutationRoute` heuristic — `apps/cli/src/commands/shadow/promote.ts`: variadic routes (globs allowed), exclude mutation routes via `isMutationRoute` (keywords `cart|checkout|login|logout|signup|account|order|payment`, case-insensitive), record a `Cutover { originFallback:true, reversible:true }` per non-mutation route attributed to `resolveAuthor()`, return `{ phase:"shadow:promote", cutovers, excludedMutations }`; unit-test the heuristic in `apps/cli/test/commands/shadow-promote.test.ts` (FR-021, FR-022; feature 005 FR-024). *Shipped as an M2 surface stub — the `CutoverController.isEligible` gate remains a `TODO(M2)` realized by T039 (also FR-023).*

- **T055** Add the `0 shadow progress` verb at `apps/cli/src/commands/shadow/progress.ts` — report learned routes, per-route parity + latency, and mutation exclusions (`/cart — mutation, never replayed`), with `--parity` and `--dump-corpus` flags (FR-018, quickstart §2/§3/§4/§6, §71.3). Completes the progress arm of T024/T044. Depends on T041 (needs the runtime's progress data).

- **T056** Add the `0 shadow demote <route>` verb at `apps/cli/src/commands/shadow/demote.ts` — reverse a cut-over so the route returns to the origin (NFR-004, quickstart §5e). Threads `CutoverController.demote`. Depends on T039.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T007 precede all of Phase B and C. T008 (fixtures) depends on T006/T007 (contract + src stubs) and gates the integration tests T020–T024.
- **TDD ordering:** every Phase B test (T009–T024) is authored *red* before its Phase C counterpart. Specifically: T009→{T025,T028,T031}, T010→{T025,T026}, T011→T034, T012→T035, T013→T033, T014→T036, T015→T036, T016→T037, T017→T038, T018→T039, T019→T040, T020→T032, T021→T041, T022→T041, T023→T039, T024→T044.
- **`@ever-zero/core` contracts before the plugin:** T025 (corpus/enums) blocks T026, T027, T028, T030 and the plugin modules that import them; T026 blocks T028/T029; T028 blocks T029; T025–T030 block T031 (the index re-export), which the whole plugin consumes.
- **Plugin internal chain:**
  - T032 (storage) blocks T033, T035, T036, T038, T039 (everything that persists).
  - T033 (privacy gate) blocks T035 (observer must strip before persist).
  - T034 (proxy handler) and T029 contract block T039 (cut-over flips the proxy's route set).
  - T036 (learner) blocks T037 (render needs learned routes), T038 (score needs renders), T040 (cold-route state machine).
  - T037 → T038 → T039 (render → score → eligibility/promote).
  - T032–T040 all block T041 (the plugin entry wires them into the manifest).
- **Integration after core:** T042–T045 depend on T041; T046 (workspace wiring) can land once both targets compile (after T031 + T041) but before the full suite runs green.
- **Polish last:** T047–T052 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001/T002 manifests exist):**
```
T003 [P]  packages/core/tsconfig.json (shadow include)
T004 [P]  packages/plugins/shadow/tsconfig.json
T005 [P]  vitest configs (core + plugin)
T006 [P]  packages/core/src/shadow/* stubs
T007 [P]  packages/plugins/shadow/src/* stubs
```
Different files, no shared state — run together.

**Batch 2 — Tests-first, written red in parallel (after T007 + T008):**
```
T009 [P]  core/src/shadow/test/contract-shape.test.ts
T010 [P]  core/src/shadow/test/model-invariants.test.ts
T011 [P]  plugins/shadow/test/proxy-passthrough.test.ts
T012 [P]  plugins/shadow/test/observer.test.ts
T013 [P]  plugins/shadow/test/privacy-gate.test.ts
T014 [P]  plugins/shadow/test/learner.test.ts
T015 [P]  plugins/shadow/test/classify-kind.test.ts
T016 [P]  plugins/shadow/test/shadow-renderer.test.ts
T017 [P]  plugins/shadow/test/parity-scorer.test.ts
T018 [P]  plugins/shadow/test/cutover-controller.test.ts
T019 [P]  plugins/shadow/test/cold-routes.test.ts
T020 [P]  plugins/shadow/test/storage.test.ts
T021 [P]  plugins/shadow/test/manifest.test.ts
T023 [P]  plugins/shadow/test/origin-down.test.ts
T024 [P]  apps/cli/test/shadow.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T022 follows once these exist.)

**Batch 3 — Independent core contract files (after T025 enums/corpus):**
```
T026 [P]  core/src/shadow/learn.ts
T027 [P]  core/src/shadow/proxy.ts
T028 [P]  core/src/shadow/parity.ts   (after T026)
T030 [P]  core/src/shadow/privacy.ts
```
No shared file; they converge only at T031 (the index re-export).

**Batch 4 — Polish (after Phase C/D green):**
```
T047 [P]  plugin README
T048 [P]  plugins/shadow/test/hot-path.test.ts
T049 [P]  plugins/shadow/test/determinism.test.ts
T050 [P]  plugins/shadow/test/tenant-isolation.test.ts
T051 [P]  core/src/shadow/test/no-vendor.test.ts
T052 [P]  NEEDS-CLARIFICATION TODOs
```
