# Tasks: Instant home + background build of the tail

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: **(a)** the instant-home critical-path policy (`packages/runtime/src/instant-home`) — home
> selection + return-on-home + the crawlable skeleton; **(b)** the background-tail orchestration seam
> (`packages/runtime/src/background-tail`) — the `BackgroundBuild` provider, the short-work-vs-durable
> split, idempotency/single-flight, the declared-site-map bootstrap, and the §8.1 hand-off; plus the
> three default drivers (`packages/plugins/background-{waituntil,workflow,local-worker}`) and the
> `BackgroundBuildRef` token (`packages/plugin`). The §9.3 heal loop (029), the §8.1 ranking internals
> (012), the streaming projector (004), the policy gate (016), and the deploy presets (010) are
> consumed, not owned.
>
> **Conventions:** tasks are numbered T001…; a `[P]` suffix marks a task that can run in parallel with
> its siblings (different files, no shared state); every task names the concrete file path it touches.
> Order: Setup → Tests-first (TDD, written red) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* before its Phase C
> implementation begins. Phase C makes them green.
>
> **STATUS LEGEND (added at the M0 alignment pass; refreshed at the M1 alignment pass):** `[x]` done &
> verified; `[~]` partially done (the behavior is implemented/tested via a narrower or in-runtime form than
> the task describes); `[ ]` not yet started. Statuses reflect the **as-shipped implementation** in
> `packages/runtime` (the THREE test files `instant-home-tail.test.ts` + `durable-job-driver.test.ts` +
> `local-durable-driver.test.ts`, **57 tests green** — 19 + 16 + 22). NOTE: the implementation deviated
> from the original layout — the seam lives in `@ever-zero/runtime` (not `@ever-zero/core`/`@ever-zero/plugin`), the
> drivers are an in-runtime seam (not `packages/plugins/background-*`), and the 030 tests are consolidated
> into THREE files rather than the per-task files named below. **NEW since M0:** a creds-free, in-process
> durable driver shipped (`local-durable-driver.ts`: `LocalDurableDriver` + `StepStore` + real
> `submit`/`resume` + cross-restart rehydration), which advances several previously `[~]`/`[ ]` durable
> tasks (T011, T013, T027). No task was removed.

---

## Phase A — Setup

- **T001** `[ ]` Add the `BackgroundBuildRef` provider token to `packages/plugin/src/tokens.ts` — a
  `ProviderRef<BackgroundBuild>` (compile-time identity, imported never string), interface imported as a
  type from `@ever-zero/core`; re-export from `packages/plugin/src/index.ts` (FR-006, Principle 8, contract `background-build.ts`).
  **M0 status: NOT done** — no `BackgroundBuildRef` token exists in `@ever-zero/plugin`; at M0 the
  `BackgroundBuild` is constructed directly via `createDefaultBackgroundBuild()`.

- **T002** `[~]` [P] Add the `BackgroundBuild` / `BuildStep` / `BuildKey` / `BuildOutcome` / `PrebakeSignal`
  interfaces to `@ever-zero/core` (the home of the seam interface) mirroring `contracts/background-build.ts`;
  no vendor dependency (NFR-003).
  **M0 status: PARTIAL** — the interfaces exist and are vendor-free, but live in
  `packages/runtime/src/background-tail/contracts.ts` (exported from `@ever-zero/runtime`), not `@ever-zero/core`.
  `contracts.ts` carries `TODO(M0): collapse the seam shapes to a re-export from @ever-zero/core`.

- **T003** `[x]` [P] Scaffold `packages/runtime/src/instant-home/` and `packages/runtime/src/background-tail/`
  with typed stubs (`throw new Error('not implemented')`) for `select-home.ts`, `critical-path.ts`,
  `skeleton.ts`, `orchestrator.ts`, `short-work.ts`, `build-step.ts`, `site-map.ts`, `signal.ts`,
  `idempotency.ts`, `outcome.ts` so Phase B tests compile and fail.
  **M0 status: DONE (superseded)** — both dirs exist and are fully implemented (plus `contracts.ts`,
  `durable-job.ts`, `index.ts`), not stubs.

- **T004** `[ ]` [P] Scaffold the three driver packages `packages/plugins/background-waituntil/`,
  `packages/plugins/background-workflow/`, `packages/plugins/background-local-worker/` — each a
  `definePlugin` providing `BackgroundBuildRef`, with a stub `BackgroundBuild` impl and its
  `capabilities` flags (D3).
  **M0 status: NOT done** — no `packages/plugins/background-*` packages exist; the driver seam ships
  in-runtime (`durable-job.ts`) with a default `WaitUntilDriver` (see new task T038).

- **T005** `[~]` [P] Add a **fake durable `BackgroundBuild` driver** test util at
  `packages/runtime/test/fixtures/fake-background-build.ts` — records `completed`/`rebuilt`, supports
  `crashAfter(n)` + `resume()` and a `startingFunction.timeout()` simulation (quickstart §4), so
  crash/resume and function-timeout are deterministically testable.
  **Status: SUPERSEDED in practice** — no `test/fixtures/` dir, but crash/resume is now proven against the
  REAL creds-free `LocalDurableDriver` in `local-durable-driver.test.ts` (a persisted `running` record is
  re-driven on `resume()`; attempts carry across; completed steps are not rebuilt) plus inline fakes for the
  render pipeline / store / clock. A dedicated named `fake-background-build` fixture + an explicit
  `startingFunction.timeout()` simulation are still not extracted into `test/fixtures/`.

- **T006** `[~]` [P] Add a multi-route intent fixture + `deriveSiteMap` stub at
  `packages/runtime/test/fixtures/site-map.ts` (`/`, `/jobs`, `/about`, `/contact`) and a single-route
  fixture (the degenerate no-tail case) (FR-016, spec edge case).
  **M0 status: PARTIAL** — the multi-route + single-route fixtures exist INLINE in
  `instant-home-tail.test.ts` (no separate `fixtures/site-map.ts`).

---

## Phase B — Tests first (written to FAIL before impl, TDD)

> **Note (refreshed at M1):** the per-task test files below were consolidated into THREE files —
> `packages/runtime/test/instant-home-tail.test.ts` (19 tests),
> `packages/runtime/test/durable-job-driver.test.ts` (16 tests), and
> `packages/runtime/test/local-durable-driver.test.ts` (22 tests). All **57 are GREEN** (not red — the impl
> shipped alongside). The original per-file task names are kept; the as-shipped location is noted.

- **T007** `[x]` [P] `packages/runtime/test/select-home.test.ts` — `selectHome` deterministically picks `/`
  (explicit index), else the first nav route; a single-route map ⇒ home is the only route and the tail
  is empty (FR-016, D6, spec edge case). Encode the no-obvious-landing-page case as a skipped
  `[NEEDS CLARIFICATION]` assertion.
  **M0: DONE** — in `instant-home-tail.test.ts` ("home selection" describe: index, first-nav, first,
  empty-throws, `buildSiteMap`/`isSingleRoute`). The no-landing-page clarification stays a code TODO.

- **T008** `[x]` [P] `packages/runtime/test/critical-path.test.ts` — `runInstantHomeTurn` returns
  `previewUrl` on home-resolve and `tail.steps` = declared routes minus home, **without awaiting** the
  tail (FR-001, FR-002, acceptance #1, quickstart §1).
  **M0: DONE** — in `instant-home-tail.test.ts` ("runInstantHomeTurn" describe), incl. the single-route
  empty-tail edge case.

- **T009** `[x]` [P] `packages/runtime/test/skeleton.test.ts` — a not-yet-built route serves a **200** with a
  stable, indexable placeholder (never a 404/redirect), replaced in place once built (FR-003, NFR-006,
  Principle 11, acceptance #2, quickstart §2).
  **M0: DONE** — in `instant-home-tail.test.ts` ("the per-route skeleton" describe), incl. an HTML-escape
  (XSS) assertion.

- **T010** `[x]` [P] `packages/runtime/test/short-work.test.ts` — `bg.runShortWork` runs cache-warm +
  telemetry on the after-response hook and does NOT extend the user-visible response (FR-004,
  acceptance #3, quickstart §3).
  **M0: DONE** — covered in `instant-home-tail.test.ts` ("warms the nav targets as bounded SHORT work")
  and `durable-job-driver.test.ts` ("runShortWork rides the after-response hook directly").

- **T011** `[x]` [P] `packages/runtime/test/resume.test.ts` — using the fake durable driver: `enqueue` all
  steps, `crashAfter(1)`, `resume()` ⇒ remaining steps complete, completed steps are NOT rebuilt, and a
  `startingFunction.timeout()` does NOT lose the durable tail (FR-005, acceptance #4, quickstart §4).
  **DONE (via the real durable driver, different file)** — `local-durable-driver.test.ts` proves the durable
  resume contract: `submit()` runs off the request path and persists the lifecycle; `resume()` re-drives a
  step left `running` in the store (in-process via the live closure, AND cross-restart via
  `makeStepRehydrator` rebuilding from data); attempts carry across the resume (only the remaining budget is
  spent); a completed step is NOT rebuilt (idempotent replay on the cache key). `durable-job-driver.test.ts`
  separately proves the serverless hand-off (`submit()` does not await the build) + bounded retry + abandon,
  with `resume()` an honest no-op for the non-durable default. *(Residual: a single `resume.test.ts` filename
  and an explicit `startingFunction.timeout()` simulation are not extracted; the behavior they assert is
  covered.)*

- **T012** `[x]` [P] `packages/runtime/test/idempotency.test.ts` — two concurrent callers (background tail +
  on-demand) `singleFlight.run(key, …)` ⇒ exactly ONE build, shared result; a completed key re-run is a
  no-op cache hit (FR-014, FR-015, acceptance edge cases, quickstart §5).
  **M0: DONE** — in `instant-home-tail.test.ts` ("build-step idempotency + single-flight": one render for
  two concurrent same-key builds; different keys do not single-flight; stable key string).

- **T013** `[~]` [P] `packages/runtime/test/portability.test.ts` — across the three drivers the **declared
  work** (`tail.steps` route list + order) is identical; only `capabilities` differs (`waituntil` ⇒
  `{durable:false,survivesDeploy:false}`, `workflow` ⇒ `{true,true}`) (FR-006, §15.3, acceptance #5,
  quickstart §6).
  **PARTIAL (advanced)** — `durable-job-driver.test.ts` proves the adapter surfaces a driver's true
  `capabilities` without overstating (durable fake ⇒ `{true,true}`; `WaitUntilDriver` ⇒ `{false,false}`),
  and `local-durable-driver.test.ts` proves a REAL durable driver (`LocalDurableDriver` ⇒ `{durable:true,
  survivesDeploy:<store>}`) reports honest capabilities and builds the SAME `tail.steps` via `enqueueTail`.
  So "two real drivers, identical declared work, only durability differs" holds today; the three-NAMED-driver
  (`waituntil`/`workflow`/`local-worker`) `ever.yml` swap assertion still awaits the extracted packages +
  the durable-WORKFLOW vendor driver (T025–T027).

- **T014** `[x]` [P] `packages/runtime/test/bootstrap-handoff.test.ts` — `prebake({kind:'declared-site-map'})`
  and `prebake({kind:'traffic-curve'})` resolve to the **same** prebake engine instance (FR-007, FR-008,
  FR-009, §8.1 "same machinery", acceptance #6, #7, quickstart §7).
  **M0: DONE (via the signal union)** — in `instant-home-tail.test.ts` ("the prebake signal hand-off"):
  no traffic ⇒ `declared-site-map` (bootstrap), accrued traffic ⇒ `traffic-curve`, the same union feeds
  one engine. The literal SAME-engine-instance assertion against the real 012 engine awaits T029.

- **T015** `[~]` [P] `packages/runtime/test/build-step.test.ts` — `makeBuildStep().build()` runs through the
  request tiers + the (stubbed) §9.3 heal loop, caches at most once, and returns `live`; output is
  deterministic for a fixed `(intent, data-version, seed)` and the policy gate ran (FR-010, FR-012,
  NFR-005, acceptance #8, #10, quickstart §8).
  **M0: PARTIAL** — `makeBuildStep().build()` runs through the injected `RenderPipeline`, single-flighted,
  returning `live` (proven). The literal golden-snapshot determinism + policy-gate-ran assertions await
  the real-pipeline wiring (T030).

- **T016** `[~]` [P] `packages/runtime/test/fallback.test.ts` — a heal-budget-exhausted / ungroundable step
  returns `{state:'fell-back'}` (never broken code), does NOT block the rest of the tail, and records a
  `BuildOutcome` (FR-011, FR-017, §9.3, acceptance #9, quickstart §9). Encode the silent-vs-flagged
  `[NEEDS CLARIFICATION]` as a skipped assertion.
  **M0: PARTIAL** — the `BuildOutcome` `fell-back` shape + `isLive`/`didFallBack`/`stateLabel` are tested
  (`instant-home-tail.test.ts` "build-outcome state"), and `WaitUntilDriver` retries-then-abandons
  without poisoning the tail (`durable-job-driver.test.ts`). An end-to-end ungroundable build step
  returning `fell-back` awaits the real heal loop (T030).

- **T017** `[~]` `packages/runtime/test/instant-home-e2e.test.ts` — full quickstart §1–9 walkthrough against
  the contracts: killer-demo turn → preview URL on home → skeleton → short work → resume → idempotency →
  portability → hand-off → fallback (FR-001, FR-002, FR-010).
  **M0: PARTIAL** — the end-to-end orchestrator tail (`enqueueTail` → default driver → builds run
  post-response) is proven in `durable-job-driver.test.ts` ("drives the orchestrator tail end-to-end");
  a single file walking literal §1–9 awaits the fixtures (T005/T006) + the remaining integration.

---

## Phase C — Core implementation

### Instant-home policy (`packages/runtime/src/instant-home`)

- **T018** `[x]` Implement `select-home.ts` — deterministic home selection over the declared site map; single
  route ⇒ no-tail short-circuit (FR-016, D6). Makes T007 green.
  **M0: DONE** — `selectHome(routes)` (index→nav→first ladder) + `buildSiteMap` + `isSingleRoute`.

- **T019** `[x]` Implement `skeleton.ts` — a 200 indexable placeholder, replaced in place (FR-003, NFR-006,
  Principle 11). Makes T009 green.
  **M0: DONE** — `renderSkeleton(route)`; HTML-escaped, indexable, `x-ever-build-state: building` header.

- **T020** `[x]` Implement `critical-path.ts` — `runInstantHomeTurn`: synthesize home, return `previewUrl` on
  resolve, enqueue the tail (never await), route short work to `bg.runShortWork` and the durable tail to
  `bg.enqueue` (FR-001, FR-002, FR-004, NFR-007). Makes T008 + T010 green. Depends on T018, T019, and
  the seam (T024).
  **M0: DONE** — with injected `pipeline`/`singleFlight`/`versions`/`resolveHome`/optional `warm`.

### Background-tail orchestration (`packages/runtime/src/background-tail`)

- **T021** `[x]` Implement `idempotency.ts` — the `BuildKey` (route + kitVersion + dataVersion) and a
  `SingleFlight` keyed on it (one build per key; completed key = no-op cache hit) (FR-014, FR-015, D5).
  Makes T012 green.
  **M0: DONE** — `buildKeyString` + `BuildSingleFlight` (implements `SingleFlightRegistry`).

- **T022** `[x]` Implement `build-step.ts` — `makeBuildStep` calling the existing `RenderPipeline` (request
  tiers, cache-first) + the 029 §9.3 heal loop, single-flighted via T021; `fell-back` on
  budget/ungroundable; deterministic + grounded + policy-gated (FR-010, FR-011, FR-012, D5/D8). Makes
  T015 + T016 green. Depends on T021.
  **M0: DONE (via injected pipeline)** — `makeBuildStep` single-flights `pipeline.render(...)`; the real
  029 heal loop + literal determinism/policy-gate proof is wired at T030.

- **T023** `[x]` Implement `site-map.ts` + `signal.ts` — derive the `DeclaredSiteMap` from the intent; the
  `PrebakeSignal` selection (declared-site-map on bootstrap → traffic-curve thereafter) feeding the ONE
  §8.1 prebake engine (FR-007, FR-008, FR-009, D4). Makes T014 green.
  **M0: DONE** — `declaredSiteMapRef`/`bootstrapSignal`/`tailRoutes` + `selectPrebakeSignal`/`isBootstrap`.

- **T024** `[x]` Implement `orchestrator.ts` + `short-work.ts` + `outcome.ts` — drive the tail home-first,
  enqueue the ranked declared tail through the resolved `BackgroundBuild`, run short work on
  `waitUntil`/`after()`, and track `BuildOutcome` for the console (FR-002, FR-004, FR-005, FR-017).
  Depends on T021–T023.
  **M0: DONE** — `enqueueTail` + `warmNavCache`/`recordFirstRenderTelemetry` + `isLive`/`didFallBack`/
  `stateLabel`/`RouteBuildState`.

### Drivers (`packages/plugins/background-*`)

> **Note (refreshed at M1):** instead of three plugin packages, the runtime ships an in-runtime driver seam
> with TWO creds-free drivers: the serverless `WaitUntilDriver` (`durable-job.ts`, see task T038) AND the
> creds-free `LocalDurableDriver` (`local-durable-driver.ts`, see new tasks T044–T047) — the latter realizes
> the background-local-worker behavior (T027) in-runtime with real `submit`/`resume` + a persisted
> `StepStore`. The three EXTRACTED plugin packages below still remain to be built; only the durable-WORKFLOW
> VENDOR driver (T026) needs external durable infra (`TODO(infra)`, the residual D3 question).

- **T025** `[~]` [P] Implement `background-waituntil` — `runShortWork` via `waitUntil`/`after()`; a thin
  fire-and-forget queue for `enqueue` with `capabilities {durable:false, survivesDeploy:false}` (D2,
  D3). Serverless default.
  **M0: PARTIAL** — the behavior ships as the in-runtime `WaitUntilDriver` (correct capabilities); the
  separate `packages/plugins/background-waituntil` package is not yet extracted.

- **T026** `[ ]` [P] Implement `background-workflow` — a durable-workflow VENDOR driver (`'use workflow'`/`'use step'`
  style; 3× retries; replay-on-crash) with `capabilities {durable:true, survivesDeploy:true}`; the tail
  is handed to the job, not the request (FR-005, D2). Makes the durable path of T011 green.
  **NOT done — the ONLY remaining gated driver** — documented seam/TODO; needs external durable infra (a live
  workflow engine: Vercel Workflows / Temporal / Cloudflare Workflows). NOTE: the durable path of T011 is
  ALREADY green via the creds-free `LocalDurableDriver` (T027/T044); this task adds deterministic-replay
  durability where a vendor engine is provisioned (the residual D3 sub-question).

- **T027** `[~]` [P] Implement `background-local-worker` — an in-process / sidecar worker for Node/Bun/Deno/VPS
  with `enqueue`/`resume` and `capabilities {durable:true, survivesDeploy:<persisted?>}` (D3). Makes the
  Node/VPS path of T011/T013 green.
  **BEHAVIOR DONE in-runtime (creds-free); package extraction pending** — the in-process worker SHIPPED as
  `LocalDurableDriver` (`local-durable-driver.ts`): `enqueue`/`resume` with a persisted `StepStore`
  (default `InMemoryStepStore`; file/KV stores flip `survivesDeploy`), `capabilities {durable:true,
  survivesDeploy:<store>}`, and `createLocalDurableBackgroundBuild()`. It needs NO external service or
  secret. Proven by `local-durable-driver.test.ts` (22 tests), which makes the Node/VPS path of T011/T013
  green. The separate `packages/plugins/background-local-worker` PACKAGE is not yet extracted (T004/T043).
  See new tasks T044–T047.

---

## Phase D — Integration

- **T028** `[ ]` Wire `BackgroundBuildRef` selection into `ever.yml` resolution — the kernel resolves the
  per-target driver once at boot; the killer-demo turn consumes the resolved provider (FR-006, Principle
  8/9, §31). Touches the runtime boot path + an `ever.yml` `providers.backgroundBuild` selection.
  **M0: NOT done** — no token (T001) and no `ever.yml`/kernel wiring; `createDefaultBackgroundBuild()` is
  used directly.

- **T029** `[ ]` Wire the §8.1 prebake engine (012-traffic-prerender) so the bootstrap declared-site-map pass
  and the steady-state traffic pass are literally the same engine instance (FR-009). Makes the
  "same-engine" assertion of T014 green against the real engine, not a stub.
  **M0: NOT done** — the signal union/selection is implemented; the literal 012 engine instance is not
  yet wired in.

- **T030** `[ ]` Wire the per-route build into the real request/render tiers + the 029 §9.3 heal loop (replace
  the T022 stub seam with the real `RenderPipeline`), ensuring cache-at-most-once and golden-snapshot
  determinism hold for a background route (FR-010, FR-012, NFR-005).
  **M0: NOT done** — `makeBuildStep` consumes an injected `RenderPipeline`; the real tiers + 029 heal
  loop + golden-snapshot proof are not yet wired.

- **T031** `[ ]` Wire the build-outcome state into the console/preview "filling-in" UX seam (006-cli-console
  consumes it) — which routes are live / building / fell-back (FR-017). No console rendering here; just
  the observable state contract.
  **M0: PARTIAL contract only** — `RouteBuildState` + `isLive`/`didFallBack`/`stateLabel` + the
  `StepObserver` (`onComplete`/`onAbandon`) exist as the observable state contract; the 006-cli-console
  consumer is not yet wired.

---

## Phase E — Polish

- **T032** `[ ]` [P] Author `packages/runtime/README` section + the three driver READMEs from `quickstart.md`
  — the killer-demo turn, the short-work-vs-durable split, the per-target driver table, and the
  bootstrap → traffic hand-off. Docs-only.
  **M0: NOT done** — the source files carry rich module docs; a README section + driver READMEs are pending
  (driver READMEs await the extracted driver packages, T025–T027).

- **T033** `[~]` [P] Add `packages/runtime/test/crawlable-urls.test.ts` — assert NO declared route 404s once
  the preview is live (every URL is a 200 skeleton-or-render), locking Principle 11 / NFR-006.
  **M0: PARTIAL** — the skeleton-is-200-never-404 invariant is asserted in `instant-home-tail.test.ts`
  ("serves a 200 indexable placeholder — NEVER a 404 or redirect"); a dedicated all-declared-routes sweep
  file is not yet added.

- **T034** `[~]` [P] Add `packages/runtime/test/no-double-build.test.ts` — a concurrency stress test: N
  concurrent on-demand requests + the background tail for the same keys ⇒ exactly N distinct builds, one
  per key (FR-014, FR-015).
  **M0: PARTIAL** — two-concurrent-callers single-flight + different-keys-do-not-share are proven in
  `instant-home-tail.test.ts`; an N-way stress file is not yet added.

- **T035** `[ ]` [P] Add `packages/runtime/test/facts-only.test.ts` — assert a build step writes only to the
  cache + the `.ever/` demand rollup and NEVER emits code to the data repo (FR-013, NFR-004, Principle 1).
  **M0: NOT done** — the `BuildSink` contract (cache + demand rollup, no `repoCode` sink) documents the
  invariant; a runtime assertion test is pending the real persistence wiring.

- **T036** `[x]` [P] Record the four open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision
  sites — retry budget/escalation (cross-ref 029, `build-step.ts`), durable-vs-portability off-Vercel
  (`background-workflow`/`background-local-worker`), home-selection rule (`select-home.ts`), and
  partial-failure UX (`outcome.ts`) — each linked to research.md "Open items routed to Governance".
  **DONE (where decision sites exist)** — `select-home.ts` carries the home-rule TODO; `outcome.ts`
  carries the partial-failure-UX TODO; `durable-job.ts`/`local-durable-driver.ts` carry the
  durable-vs-portability `TODO(infra)` — now NARROWED: the creds-free `LocalDurableDriver` resolves the
  off-Vercel durability question for long-lived hosts, leaving only the durable-WORKFLOW VENDOR driver
  open (T026). The retry-budget/escalation TODO is owned by 029; a conservative `DEFAULT_RETRY_POLICY`
  (`maxAttempts: 2`) ships as the bounded budget for both drivers.

- **T037** `[~]` [P] No-vendor-in-core audit — a lint/test asserting `packages/runtime` and `@ever-zero/core` import
  no durable-job vendor; vendor code lives only in `packages/plugins/background-*` (NFR-003, Principle 8).
  **M0: PARTIAL** — by construction the runtime imports no platform SDK (the `AfterResponseHook` is
  injected; the default `WaitUntilDriver` is vendor-free); an explicit lint/test guard is not yet added.

---

## Phase F — As-shipped (M0) additive seams (added at the alignment pass; not in the original list)

> These tasks document work that ALREADY SHIPPED at M0 beyond the original task list — the in-runtime
> driver layer that stands in for the (not-yet-extracted) `packages/plugins/background-*` packages. They
> are marked done where the code + tests exist. They do NOT replace T025–T027 (the eventual extraction);
> they record the M0 implementation that satisfies the same FRs in-runtime.

- **T038** `[x]` Implement the in-runtime **driver seam + default serverless driver** in
  `packages/runtime/src/background-tail/durable-job.ts`: the typed `DurableJobDriver`
  (`submit`/`resume`/`capabilities`), the default `WaitUntilDriver` (runs each step on the injected
  `AfterResponseHook` with bounded `RetryPolicy`; honest `{ durable:false, survivesDeploy:false }`), the
  `BackgroundBuildAdapter` (driver → `BackgroundBuild`, capabilities never overstated), and
  `createDefaultBackgroundBuild()` (FR-004, FR-005, FR-006, D2, D3). Proven by `durable-job-driver.test.ts`.

- **T039** `[x]` Ship the **after-response-hook seam** `AfterResponseHook` + `immediateAfterResponseHook`
  (Node/test default that runs on a microtask and swallows rejections) so the runtime carries NO platform
  SDK and the host injects the concrete `waitUntil`/`after()` (NFR-003, FR-004). Proven by the "helpers"
  describe in `durable-job-driver.test.ts`.

- **T040** `[x]` Ship the **bounded-retry + abandon** policy: `RetryPolicy` + `DEFAULT_RETRY_POLICY`
  (`maxAttempts: 2`), retry-then-`onAbandon` without throwing into the host, and the injectable `sleep`
  for deterministic backoff tests (FR-005, FR-011). Proven by the "bounded retry" describe.

- **T041** `[x]` Ship the **`StepObserver`** (`onComplete`/`onAbandon`) terminal-result hook + the
  `stepIdempotencyKey` helper as the observable build-state surface the console (006) will consume
  (FR-017). Proven by the observer assertions in `durable-job-driver.test.ts`.

- **T042** `[x]` Harden the **skeleton** to HTML-escape the route intent (XSS-safe) and emit the
  `x-ever-build-state: building` header + indexable `robots` meta + `data-ever-skeleton`/`data-ever-route`
  markers (FR-003, NFR-006, Principle 11). Proven by the skeleton describe (incl. the escape assertion).

- **T043** `[ ]` (follow-up, docs-aligned) Collapse the M0 in-runtime seam to the canonical Principle-8
  shape: move the `BackgroundBuild` interface to `@ever-zero/core` (T002), add `BackgroundBuildRef` to
  `@ever-zero/plugin` (T001), extract the drivers to `packages/plugins/background-*` (T004/T025–T027 — including
  the now-shipped `LocalDurableDriver` → `background-local-worker`), and wire `ever.yml` resolution (T028).
  Tracks `contracts.ts` `TODO(M0)` and research.md "Known gaps / follow-ups".

- **T044** `[x]` Implement the **creds-free in-process durable driver** in
  `packages/runtime/src/background-tail/local-durable-driver.ts`: `LocalDurableDriver` (persist each step to
  a `StepStore`, run `build()` off the request path with the bounded `RetryPolicy`, and **re-drive the
  unfinished set on `resume()`** after a crash/redeploy — in-process via the live closure, or cross-restart
  via a `StepRehydrator`), honest `capabilities { durable:true, survivesDeploy:<store> }`, plus
  `createLocalDurableBackgroundBuild()` and `whenIdle()` (graceful drain). No external service/secret;
  imports no platform/vendor SDK (NFR-003). Realizes the long-lived-host durable path of FR-005/FR-006 and
  resolves the off-Vercel durability sub-question of D3 creds-free (FR-020). Proven by
  `local-durable-driver.test.ts` (22 tests).

- **T045** `[x]` Ship the **persisted step ledger seam**: `StepStore` (`put`/`get`/`unfinished`/`delete`/`all`)
  + the default creds-free `InMemoryStepStore` + the `PersistedStep`/`PersistedStepStatus` records (durable
  primary key = the §8/§10 cache-key string). The store is the ONLY thing that varies per long-lived target
  (in-memory → file → KV/Redis), flipping `survivesDeploy` honestly; the driver never reaches a vendor SDK
  (NFR-003, D3). Proven by the `InMemoryStepStore` describe in `local-durable-driver.test.ts`.

- **T046** `[x]` Ship **cross-restart rehydration**: `StepRehydrator` + `makeStepRehydrator({ pipeline,
  singleFlight })` rebuilds a real `BuildStep` from a `PersistedStep`'s `{route,intent,key}` data so a
  redeploy that cannot deserialize the original closure still re-drives the build from data — byte-identical
  to the foreground render (FR-010) and idempotent on the cache key (FR-014), so replay is safe (FR-005).
  Required the additive optional `BuildStep.intent` field (carried by `makeBuildStep`). Proven by the resume
  + `makeStepRehydrator` assertions in `local-durable-driver.test.ts`.

- **T047** `[x]` Wire the local-durable driver through the **orchestrator end-to-end**: `enqueueTail` →
  `BackgroundBuildAdapter` over `LocalDurableDriver` → the declared tail builds run off the request path and
  persist, terminal records are pruned (store stays bounded), and a post-completion `resume()` is a clean
  no-op. Confirms the declared work is identical regardless of driver (only durability differs — FR-006).
  Proven by the `createLocalDurableBackgroundBuild` / end-to-end describe in `local-durable-driver.test.ts`.

---

## Dependencies

- **Setup gates everything:** T001–T006 precede Phase B/C. Fixtures T005/T006 gate the integration test
  T017.
- **TDD ordering:** each Phase B test (T007–T017) is authored red before its Phase C counterpart —
  T007→T018, T008/T010→T020, T009→T019, T011→{T024,T026,T027}, T012→T021, T013→{T025,T026,T027},
  T014→{T023,T029}, T015/T016→T022, T017→T024 (+ all C).
- **Policy before orchestration:** T018, T019 block T020 (the turn). T021 (idempotency) blocks T022
  (build step) and T024. T022 + T023 block T024 (the orchestrator wires them).
- **Drivers parallel:** T025, T026, T027 are independent (different packages) and converge only at T028
  (selection) and T011/T013 (the resume/portability assertions).
- **Integration after core:** T028–T031 depend on T020/T024 + the drivers; T029/T030 swap real
  engines/pipelines for the stubs.
- **Polish last:** T032–T037 depend on a green Phase C/D.
- **M0 actual ordering note:** the dependency graph above is the intended plan-of-record. At M0 the impl
  shipped alongside its tests (Phase C green, not authored red-first), the seam stayed in-runtime (so T001/
  T002/T004/T028 are deferred), and the Phase F seams (T038–T042) shipped to satisfy FR-004/005/006 with
  the in-runtime driver. T043 tracks the eventual collapse to the canonical Principle-8 layout.

## Parallel Execution Examples

**Batch 1 — Setup (after T001/T002 tokens+interfaces exist):**
```
T003 [P]  runtime instant-home/ + background-tail/ stubs
T004 [P]  three driver package scaffolds
T005 [P]  fake durable BackgroundBuild driver
T006 [P]  site-map fixtures
```

**Batch 2 — Tests-first, red, in parallel (after T003–T006):**
```
T007 [P] select-home   T008 [P] critical-path   T009 [P] skeleton
T010 [P] short-work    T011 [P] resume          T012 [P] idempotency
T013 [P] portability   T014 [P] bootstrap-handoff
T015 [P] build-step    T016 [P] fallback
```
(T017 e2e follows once these exist.)

**Batch 3 — Drivers (independent packages, after the seam interface T002):**
```
T025 [P] background-waituntil
T026 [P] background-workflow
T027 [P] background-local-worker
```

**Batch 4 — Polish (after Phase C/D green):**
```
T032 [P] READMEs        T033 [P] crawlable-urls.test
T034 [P] no-double-build.test   T035 [P] facts-only.test
T036 [P] NEEDS-CLARIFICATION TODOs   T037 [P] no-vendor audit
```
