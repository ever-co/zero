# Implementation Plan: Instant home + background build of the tail

**Spec**: ./spec.md · **Repo**: ever

> Scope: **(a)** the instant-home critical-path policy (select the home route from the declared
> site map; return the live preview URL on home, not on whole-site) and **(b)** the background-tail
> orchestration seam — the `BackgroundBuild` provider, the short-work-vs-durable-job split
> (`waitUntil`/`after()` vs. a retried/resumable job), the eager declared-site-map bootstrap, and
> the hand-off to the §8.1 traffic-aware loop. The self-healing compile loop (029/§9.3), the
> traffic-ranking internals (012/§8.1), demand-driven route synthesis (028), the streaming
> projector (004/§60), the policy gate (016/§58), and the deploy presets (010/§15.3) are consumed,
> not owned. Everything traces to §41, §60, §8.1, §9.3, §65.1, §15.3, §8/§10, §25, and Appendix L;
> nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)**; output runs anywhere Nitro deploys | Appendix L: one ecosystem for Agent + web + CLI; Constitution Principle 12 — single complete TypeScript runtime, Python/Rust deferred and MUST NOT fork the `BackgroundBuild` contract. |
| Critical-path policy | **Home = the single render the user waits on; return the preview URL on home-resolve** | §41 / §65.1: "The HOME page renders first and is live within seconds … the user never waits for the whole site"; KEY FEATURE box "Time-to-live-site is bound to one page, not the whole site." NFR-007. |
| Per-route preview | **Skeleton → resolve in place (delta → preview → final, per route)** | §60: "the per-route analogue of out-of-order Suspense streaming"; §41: "Other routes preview as skeletons and resolve as the background build completes (delta → preview → final, applied per-route)." Reuses the **004-render-ir** streaming projector — applied at route granularity, not re-implemented. |
| Short post-response work | **Platform after-response hook — `waitUntil` / Next `after()`** | §60: "Short post-response work uses the platform's after-response hook (`waitUntil` / Next `after()`)." The design: bounded by one function's duration, no retry, cancelled on function timeout → suitable ONLY for cache-warm + telemetry, NOT the route tail. |
| Durable multi-route tail | **A retried, resumable job behind a portable seam** (workflow where available; **creds-free local worker otherwise — SHIPPED**) | §60: "the durable multi-route tail runs as a retried, resumable workflow so a crash or deploy never loses it." The design: Vercel Workflows (`'use workflow'`/`'use step'`, 3× retries, replay-on-crash) is the clean Vercel answer; the seam keeps it portable. **As-shipped:** the creds-free `LocalDurableDriver` (`local-durable-driver.ts`) realizes the "local worker" path with a persisted `StepStore` + real `resume()` (`durable:true`); the durable-WORKFLOW vendor driver stays an interface-gated seam (needs a live workflow engine). |
| Portability seam | **`BackgroundBuild` provider** (a resolved kernel provider, §31/§8); declared work travels in the repo | §15.3 (five targets from day 0) + §8.1 "A portable signal": "the background-build queue is a runtime concern behind an interface, defaulting to `waitUntil`/`after()` on Vercel, a durable workflow where available, and a local worker on Node/VPS." Constitution Principle 8. |
| Bootstrap signal | **Declared site map** (nav/routes implied by the intent), eager + one-time | §8.1 "Bootstrapping with no traffic: prebake the declared site map": "the first background build prebakes the routes implied by the intent (the nav/site map) rather than the demand head." |
| Steady-state signal | **§8.1 traffic-aware ranking** (the demand curve / power-law head) | §8.1: "On subsequent deploys the steady-state, traffic-aware ranking takes over — eager-on-bootstrap, traffic-driven thereafter." Same prebake engine, different signal (FR-009). |
| Same machinery | **One prebake engine; the tail IS the §8.1 prebake/promotion loop** | §8.1: "The background tail-build (§41, §60) and this prebake loop are the same machinery — kicked eagerly on the first render of a new site, then traffic-driven on every deploy thereafter." No second build path. |
| Per-route build | **The ordinary request/render tiers (cache-first, §8) + the §9.3 heal loop where Tier-3 is reached** | §8 (four tiers; Tier-3 TTFB ~0.3–3 s); §9.3 "compiled at most once / healed at most once." A background route is built exactly as a foreground request — built once, cached, never recompiled on the hot path. |
| Idempotency / cache | **Build key = route + kitVersion + data-version (the §8/§10 cache key); two-layer cache (L1/L2)** | Constitution Tech Baseline: "`kitVersion`, intent, data-version, and seed are cache keys." A re-run of a completed step is a no-op cache hit (FR-014); background vs. on-demand never double-build (FR-015). |
| Persistence | **Cache state + the diffable `.ever/` traffic-demand rollup; NEVER code in the repo** | Constitution Principle 1 / §45 / §8.1 "Traffic is now Git history." The background tail produces cache + repo *data*, never committed code (FR-013). |
| Determinism / safety | **Constrained decoding + grounding + policy gate (§58) hold off-critical-path** | Principles 3/5/6: running in the background MUST NOT relax any guarantee (FR-012). The tail routes *through* 016-policy-gate, never around it. |
| Observability | **Build-outcome state (live / building / fell-back) drives the console "filling-in" UX** | §41 "Other routes preview as skeletons"; the partial-failure surfacing (FR-011/FR-017). Consumed by **006-cli-console**. |
| Testing | **Vitest** (unit + contract over the home-selector, the `BackgroundBuild` seam, idempotency, resume); a fake durable-job driver to simulate crash/resume deterministically | Vite-native runner consistent with the substrate (Appendix L). [NEEDS CLARIFICATION: the doc names no unit-test runner; Vitest chosen for substrate consistency.] |

**Key dependencies (direct, with WHY):**

- `@ever-zero/kernel` + `@ever-zero/plugin` (workspace) — the `BackgroundBuild` provider is *intended to be* a
  resolved kernel provider token selected per deploy target via `ever.yml` (Principle 8/9, §31). **M0
  status:** the token (`BackgroundBuildRef`) and the kernel/`ever.yml` resolution are NOT yet wired (see
  Project Structure "planned/target layout" and tasks T001/T028); at M0 the `BackgroundBuild` is
  constructed directly (`createDefaultBackgroundBuild`) and the interface is exported from `@ever-zero/runtime`.
- `@ever-zero/runtime` (`packages/runtime`, workspace) — the request/render tiers + two-layer cache the
  background build runs each route through (cache-first, §8/§10). Consumed, not owned. **At M0 this
  package also *owns* the `BackgroundBuild` interface + the default driver** (the in-runtime seam), until
  the planned collapse to `@ever-zero/core` + `@ever-zero/plugin`.
- The **029-self-healing-codegen** per-route build step (§9.3) — the heal loop is the build unit when
  a route reaches Tier-3. Consumed as a function, not re-implemented.
- The **012-traffic-prerender** prebake engine + demand rollup (§8.1) — the steady-state signal this
  bootstrap hands off to. The bootstrap pass *is* this engine with a declared-site-map signal.
- The platform after-response hook (`waitUntil` / Next `after()`) and a durable-job runner — both
  resolved **behind** the `BackgroundBuild` seam (no direct vendor edge in the core, NFR-003). **As-shipped:**
  the durable-job runner is the creds-free in-process `LocalDurableDriver` (`local-durable-driver.ts`) — a
  persisted-`StepStore`-backed local worker with real `resume()` — for long-lived hosts; the vendor
  durable-WORKFLOW runner remains an interface-gated seam.

The background-tail feature deliberately does **not** depend on: any single durable-workflow vendor
(Vercel Workflows is one driver behind the seam, not the contract), any deploy target directly (the
seam is resolved per target by 010-deploy-targets), or a build-time codegen step (the tail is
request-time generation run *after* the response — Principle 2).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The background tail produces **cache state + diffable `.ever/` data** (traffic/demand rollup, §8.1 "traffic is now Git history"), never committed code (FR-013, NFR-004). The declared site map and prebake signal are derived/declarative data, not a build graph. |
| 2 | Agent is the request handler, not a codegen step | **PASS** | The tail is the **same request-time generation run after the response** — each background route is the Agent rendering on demand, grounded in live data; the only difference is *when* it runs and *what ranks it* (NFR-001). It is explicitly NOT a build-time codegen step that emits a static app. |
| 3 | Probabilistic planning, deterministic output | **PASS** | A background-built route is recovered to determinism at projection exactly as a foreground render (FR-012, NFR-005); off-critical-path execution relaxes nothing. Pinnable as a golden snapshot for `(intent, data-version, seed)`. |
| 4 | Cache-first: inference is the exception | **PASS** | The tail consults the cache + cheap tiers before any large model (cache-first, FR-010, NFR-002) and **is** the §8.1 prebake/promotion loop (FR-009) — reproducible from the repo, no build-to-database coupling (§8.1). |
| 5 | No hallucinated facts — grounded | **PASS** | Background routes are built through the same grounding + provenance path (FR-012); a route whose grounding data can't satisfy it falls back rather than fabricating (FR-011, mirrors §8.1's "content gap, never a thin generated page"). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | The tail routes through the **016-policy-gate** / §58 sandbox unchanged (FR-012); nothing executes until the gate clears, on or off the critical path. No iframe is introduced. |
| 7 | One source, every audience — bi-modal | **NA** | A projection concern owned downstream; the background tail builds the same plan that projects to UI + Markdown/JSON/MCP, but does not special-case audiences. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The background-build queue/runner is a **resolved provider behind the `BackgroundBuild` seam** (NFR-003), swappable per deploy target without touching the core; no durable-job vendor is baked in. The declared work travels in the repo (§15.3, §8.1). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | The `BackgroundBuild` driver is selected by token in `ever.yml` (per deploy target), resolved once at boot by the kernel — not hard-wired into the build graph. |
| 10 | Self-improvement = reviewable, reversible commits | **NA** (adjacent) | The tail produces the traffic/demand artifact the self-improvement loop (013/§14) later reads; it does not itself land improvement commits. A bad prebake set is a revert, not a forensic exercise (§8.1 "Auditable and reversible"). |
| 11 | Stable, crawlable URLs | **PASS** | Every declared route has a **stable, crawlable URL from the moment the preview is live** — a still-building route serves a real indexable skeleton, never a 404 (NFR-006, FR-003). Generation happens behind the stable URL space, never instead of it. |
| 12 | TypeScript first; one spec across languages | **PASS** | The `BackgroundBuild` contract + instant-home policy ship in the single TypeScript runtime; the contract is authoritative and MUST NOT be forked by later runtimes (NFR-008). |

**Violations / gates:** none. No principle is violated. The four genuine open items are clarifications
(retry budget/escalation; durable-workflow-vs-portability off-Vercel; the home-selection rule;
partial-failure UX) — all from the design — not constitutional conflicts. See Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `zero` monorepo (per §43/§65.3 layout). The
instant-home policy + the background-tail orchestration live in `packages/runtime` (the request/render
runtime). The diagram below is the **as-shipped (M0) layout** — what actually exists in the repo today.
A **planned/target layout** (the `@ever-zero/plugin` token + `@ever-zero/core` interface + the three
`packages/plugins/background-*` driver packages) follows it; that collapse is deferred (see the M0 note
under the diagram and `tasks.md` T001/T004/T028).

**As-shipped (M0) — what exists today:**

```
packages/
  runtime/                            # @ever-zero/runtime — request/render pipeline (owns the whole 030 seam at M0)
    src/
      instant-home/
        select-home.ts                # selectHome(routes) + buildSiteMap + isSingleRoute over the declared map (FR-001, FR-016)
        critical-path.ts              # runInstantHomeTurn: return-the-preview-URL-on-home; never block on the tail (FR-001, FR-002)
        skeleton.ts                   # renderSkeleton(route) — a 200, HTML-escaped, indexable placeholder (FR-003, NFR-006)
        index.ts                      # the instant-home barrel
      background-tail/
        contracts.ts                  # the BackgroundBuild seam + BuildStep/BuildKey/BuildOutcome/PrebakeSignal/RenderPipeline/SingleFlightRegistry (M0: structurally mirrors the contracts/ shapes; TODO collapse to @ever-zero/core re-export)
        orchestrator.ts               # enqueueTail: home-first → build the ranked declared tail → enqueue via the seam (FR-002,FR-005,FR-009)
        durable-job.ts                # the DurableJobDriver seam + WaitUntilDriver default (serverless) + BackgroundBuildAdapter + createDefaultBackgroundBuild + RetryPolicy + StepObserver (FR-004,FR-005,FR-006,FR-018, D3)
        local-durable-driver.ts       # the CREDS-FREE durable driver: LocalDurableDriver + StepStore/InMemoryStepStore + PersistedStep + makeStepRehydrator + createLocalDurableBackgroundBuild + whenIdle — real submit/resume for long-lived hosts (FR-005,FR-006,FR-020, D3)
        short-work.ts                 # warmNavCache + recordFirstRenderTelemetry on runShortWork (waitUntil/after()) (FR-004)
        build-step.ts                 # makeBuildStep — one route build through the request tiers + §9.3 heal loop, single-flighted (FR-010,FR-014,FR-015)
        site-map.ts                   # declaredSiteMapRef + bootstrapSignal + tailRoutes — the declared-site-map signal for bootstrap (FR-007)
        signal.ts                     # selectPrebakeSignal/isBootstrap — bootstrap(site-map) vs steady-state(traffic) hand-off (FR-008,FR-009)
        idempotency.ts                # buildKeyString + BuildSingleFlight (SingleFlightRegistry impl); key = route + kitVersion + dataVersion (FR-014,FR-015)
        outcome.ts                    # isLive/didFallBack/stateLabel + RouteBuildState — build-outcome state for the console (FR-011,FR-017)
        index.ts                      # the background-tail barrel (re-exported from packages/runtime/src/index.ts)
    test/
      instant-home-tail.test.ts       # home selection, skeleton, runInstantHomeTurn (preview-on-home, tail not awaited), single-flight, the bootstrap→traffic signal hand-off, outcome state (19 tests)
      durable-job-driver.test.ts      # WaitUntilDriver capabilities/retry/abandon, BackgroundBuildAdapter, createDefaultBackgroundBuild end-to-end tail (16 tests)
      local-durable-driver.test.ts    # LocalDurableDriver: honest durable capabilities, submit-off-request-path + lifecycle persist, bounded retry/abandon, resume re-drives unfinished (crash/redeploy), idempotent replay, end-to-end orchestrator tail, InMemoryStepStore, makeStepRehydrator (22 tests)
      # TOTAL: 57 tests green across the three files (19 + 16 + 22)

docs/specs/030-progressive-instant-home/
  spec.md  plan.md  research.md  data-model.md  quickstart.md  tasks.md
  contracts/
    background-build.ts               # the BackgroundBuild provider TS interface (the seam) — primary contract
    instant-home.policy.ts            # the instant-home critical-path + home-selection policy shape
    build-step.contract.ts            # the per-route build-step + outcome + idempotency-key contract
```

**Planned / target layout (deferred — not yet in the repo):** the M0 in-runtime seam collapses to the
canonical Principle-8 shape once the contract is published:

```
packages/
  plugin/src/tokens.ts                # + BackgroundBuildRef: ProviderRef<BackgroundBuild>  (the seam token) — NOT YET ADDED (tasks T001)
  core/                               # owns the BackgroundBuild *interface* (re-exported by @ever-zero/runtime) — NOT YET MOVED (tasks T002)
  plugins/
    background-waituntil/             # ever-plugin-background-waituntil — serverless after-response + queue driver (default on Vercel) — behavior SHIPPED in-runtime as WaitUntilDriver; package NOT YET EXTRACTED (tasks T004/T025)
    background-workflow/              # ever-plugin-background-workflow — durable-WORKFLOW VENDOR driver where available (Vercel Workflows/Temporal/Cloudflare) — NOT YET BUILT, needs a live workflow engine (tasks T004/T026)
    background-local-worker/          # ever-plugin-background-local-worker — Node/Bun/Deno/VPS in-process worker — behavior SHIPPED in-runtime as the creds-free LocalDurableDriver (real submit/resume + persisted StepStore); package NOT YET EXTRACTED (tasks T004/T027)
```

Notes:
- **M0 seam location (as-shipped, drift vs. the original plan).** The `BackgroundBuild` *interface* and
  the `PrebakeSignal`/`BuildStep`/`BuildKey`/`BuildOutcome`/`RenderPipeline`/`SingleFlightRegistry`
  shapes currently live in `packages/runtime/src/background-tail/contracts.ts` and are exported from
  `@ever-zero/runtime` — **not** yet in `@ever-zero/core`, and **no** `BackgroundBuildRef` token exists in
  `@ever-zero/plugin` yet. `contracts.ts` documents this with a `TODO(M0): collapse the seam shapes to a
  re-export from @ever-zero/core once published`. The Principle-8 split (interface in core, token in plugin,
  drivers as plugins) is the *target*; the M0 implementation keeps the seam in-runtime so the feature
  ships without the publish/extract churn. No durable-job vendor enters the runtime (NFR-003) — the
  default driver is a vendor-free `WaitUntilDriver`.
- **Drivers (as-shipped, drift vs. the original plan).** Instead of three `packages/plugins/background-*`
  packages, the runtime ships an in-runtime driver seam with **two creds-free drivers**: (1) the default
  serverless `WaitUntilDriver` (honest `capabilities: { durable: false, survivesDeploy: false }`) in
  `durable-job.ts`, alongside the typed `DurableJobDriver` interface, the `BackgroundBuildAdapter` that
  turns any driver into a `BackgroundBuild`, and the `createDefaultBackgroundBuild` factory; and (2) the
  creds-free `LocalDurableDriver` in `local-durable-driver.ts` — a long-lived-host (Node/Bun/Deno/VPS)
  worker that persists each step to a swappable `StepStore` (default `InMemoryStepStore`), runs the build
  off the request path with bounded retry, and **really re-drives the unfinished set on `resume()`** after
  a crash/redeploy (in-process via the live closure, or cross-restart via `makeStepRehydrator`). It reports
  `capabilities: { durable: true, survivesDeploy: <store-persistence> }` and ships
  `createLocalDurableBackgroundBuild()`. Only the durable-WORKFLOW VENDOR driver (Vercel Workflows /
  Temporal / Cloudflare Workflows — needs a live workflow engine) remains a documented seam/TODO
  (`durable-job.ts` / `local-durable-driver.ts` notes), per the now-narrowed `[NEEDS CLARIFICATION]` on
  durable-vs-portability (D3). The `AfterResponseHook` is injected and no driver imports a platform/vendor
  SDK, so the runtime carries none (NFR-003).
- The instant-home policy + tail orchestrator live in `packages/runtime` because they are request/render
  pipeline logic (when home returns, what the tail enqueues), consuming the resolved `BackgroundBuild`
  provider, the 029 heal-loop build step, and the 012 prebake engine. No vendor edge enters the core.
- `build-step.ts` calls into the **existing** request/render tiers + the 029 heal loop (via the injected
  `RenderPipeline`) — it does NOT re-implement Tier-3 synthesis. The "background" part is purely
  *scheduling*, not a second renderer.
- **API-name drift (as-shipped).** A handful of shipped names differ from the original contract sketches
  (all corrected in the contracts below): the single-flight type is `SingleFlightRegistry` (with a
  concrete `BuildSingleFlight`), not `SingleFlight`; `selectHome(routes: DeclaredRoute[])` takes the
  route array, not the whole `DeclaredSiteMap`; the skeleton is the function `renderSkeleton(route)`, not
  a `Skeleton.render()` method; `runInstantHomeTurn` takes additional injected deps
  (`pipeline`, `singleFlight`, `versions`, `resolveHome`, optional `warm`) beyond `{ siteMap, bg, signal }`.

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §41/§60/§8.1/§9.3/§15.3):

1. **Critical-path boundary** — return the preview URL on home-resolve; the tail is enqueued, never
   awaited, on the response path. How "live preview URL" is produced before the tail exists.
2. **Short-work vs. durable-tail split** — `waitUntil`/`after()` for bounded cache-warm + telemetry
   (cancelled on function timeout → never the route tail); the durable job for the
   multi-route tail. The durable tail MUST NOT be held in the request.
3. **The portable `BackgroundBuild` seam** — the enqueue/resume/idempotency contract that the three
   drivers (`waitUntil`, durable workflow, local worker) all satisfy; what travels in the repo (the
   declared work) vs. what is target-specific (the driver). [NEEDS CLARIFICATION: ship an in-house
   durable runner for portability, or accept degraded off-Vercel.]
4. **Eager-on-bootstrap → traffic-driven hand-off** — the bootstrap pass IS the §8.1 prebake engine
   with a declared-site-map signal; how the engine switches signal on the second deploy (FR-008/FR-009).
5. **Per-route build = the request tiers + §9.3 heal loop** — the background build calls the same
   pipeline a foreground request does; idempotency key = route + kitVersion + dataVersion; no double
   build vs. on-demand (FR-014/FR-015).
6. **Home-route selection rule** — deterministic selection from the declared site map, incl. the
   degenerate cases (docs set / single-route app). [NEEDS CLARIFICATION: the rule when there is no
   obvious landing page.]
7. **Partial-failure UX** — fallback-to-template/skeleton on heal-budget exhaustion, and how the
   outcome is surfaced. [NEEDS CLARIFICATION: silent vs. flagged vs. journal.]
8. **Determinism + policy gate off the critical path** — proving constrained decoding, grounding, and
   §58 hold for a background-built route exactly as for a foreground render (FR-012, NFR-005).

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §41/§60/§8.1 as TS-ish interfaces: `CriticalPathRoute (home)`,
  `DeclaredSiteMap`, `BackgroundTail`, `BuildStep` (+ `BuildKey`, `BuildOutcome`), `BackgroundBuild`
  (the seam), `PrebakeSignal` (bootstrap vs. traffic), `Skeleton`, plus validation rules (return-on-home,
  idempotency, no-double-build, stable-URL-from-live, facts-only persistence).
- **`contracts/`**:
  - `background-build.ts` — the `BackgroundBuild` provider interface (the seam): `runShortWork()`
    (`waitUntil`/`after()`), `enqueue(step)` / `resume()` durable job, idempotency, the driver
    capability flags (`durable`, `survivesDeploy`). The primary contract.
  - `instant-home.policy.ts` — the instant-home critical-path policy: `selectHome(siteMap)`, the
    return-on-home contract, and the per-route skeleton policy.
  - `build-step.contract.ts` — the per-route `BuildStep`, `BuildKey`, and `BuildOutcome` shapes;
    the call into the request tiers + the §9.3 heal loop; the no-double-build guarantee.
- **`quickstart.md`** — how a developer exercises the feature once built: scaffold a multi-route
  intent, run the killer-demo turn, assert the preview URL returns on home (not whole-site), watch the
  tail fill in route by route, simulate a crash mid-tail and assert resume, swap the `BackgroundBuild`
  driver per target and assert identical declared work, and assert the bootstrap → traffic hand-off.

## Complexity & Risks

- **"Same machinery as the prebake loop" is load-bearing and easy to violate.** §8.1/FR-009 require the
  background tail and the traffic-aware prebake to be *one* engine, differing only in the ranking signal.
  The tempting shortcut — a separate "build the new site" code path distinct from the prebake loop —
  would fork the machinery and drift. Mitigation: the bootstrap pass is implemented as the 012 prebake
  engine invoked with a `DeclaredSiteMap` signal; a test asserts both paths converge on the same engine.
- **The durable tail must not lean on the starting function.** The design is explicit that
  `waitUntil` promises are cancelled on function timeout — so a naive "kick the whole tail in
  `waitUntil`" loses the tail on a slow build. Mitigation: short work only in `waitUntil`/`after()`; the
  multi-route tail is *handed to* the durable job and is not held in the request (FR-005). A test
  simulates a function timeout and asserts the tail still completes.
- **Portability vs. durable-workflow dependency (mostly RESOLVED in code).** Vercel Workflows gives clean
  retry/resume/replay, but the tail must run on five targets from day 0 (§15.3). Ever Zero took the
  "ship its own minimal durable-job provider behind the seam" branch, **creds-free**: the in-process
  `LocalDurableDriver` (`local-durable-driver.ts`) gives a long-lived host a genuinely retried, resumable
  tail (`durable:true`; `survivesDeploy:true` with a file/KV `StepStore`) with no vendor and no secret,
  while the serverless `WaitUntilDriver` keeps the honest degraded path. The seam's capability flags
  (`durable`, `survivesDeploy`) keep any residual degradation explicit. The `[NEEDS CLARIFICATION]` narrows to a single residual question — whether to additionally adopt a
  durable-WORKFLOW VENDOR driver where one is provisioned (an interface-gated seam, no core change needed).
- **No double-build between background and on-demand.** A real request can reach a route before its
  background step completes (edge case). Without a shared build key + single-flight, both paths build the
  same Tier-3 route — doubling cost and risking divergent output. Mitigation: the §8/§10 cache key is the
  idempotency key; a single-flight on that key makes the first builder win and the second await/hit
  (FR-014/FR-015). A concurrency test proves exactly one build runs.
- **"What counts as home" (open).** A pure docs set or a single-route app has no obvious landing page;
  picking the wrong critical-path route makes time-to-live-site feel wrong. `[NEEDS CLARIFICATION]`. MVP rule proposed in research; the degenerate single-route case must short-circuit
  to a no-tail foreground render.
- **Partial-failure surfacing (open).** A route that exhausts its heal budget and falls back must not
  silently look "done." `[NEEDS CLARIFICATION]` on silent vs. flagged vs. journal;
  the `BuildOutcome` carries the state regardless, so the UX choice is downstream of a contract that
  already records it.
- **Skeletons must be crawlable, not 404s.** NFR-006/Principle 11: a still-building route is a real,
  indexable URL. Risk: serving a 404 or a redirect for a not-yet-built route breaks the address-bar
  contract and SEO. Mitigation: `skeleton.ts` serves a 200 with a stable indexable placeholder; a test
  asserts no declared route 404s once the preview is live.

## Progress

- [x] Spec read; all FR/NFR/CON traced to §41/§60/§8.1/§9.3/§65.1/§15.3 or a constitution principle
- [x] Phase 0 research complete (`research.md`) — 8 decisions recorded with rationale + alternatives
- [x] Constitution Check passed (no unjustified violations; Principles 1, 2, 4, 8, 11 explicitly honored)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] Return-on-home proven (the response does not await the tail; preview URL live on home-resolve) — `instant-home-tail.test.ts` "returns the preview URL the moment home resolves, having enqueued the tail (not awaited)"
- [x] Short-work-vs-durable-tail split proven (short work on the after-response hook; the durable tail is handed to the driver, not held in the request) — `durable-job-driver.test.ts` "submit() resolves WITHOUT awaiting the build" + "enqueue delegates to the driver"; `local-durable-driver.test.ts` "submit() persists the step and resolves before the build completes". *(The literal starting-function-timeout edge is the serverless `WaitUntilDriver`'s honest limitation, now COMPLEMENTED by the creds-free `LocalDurableDriver`, which runs off the request path on a long-lived worker and resumes — so a slow/crashed build no longer loses the tail on those hosts.)*
- [x] `BackgroundBuild` seam proven portable + DURABLE (creds-free) — the seam + capability flags exist and the adapter never overstates a driver's durability; TWO creds-free drivers ship (`WaitUntilDriver` `{false,false}`, `LocalDurableDriver` `{true, <store>}`) and `local-durable-driver.ts` proves real `submit`/`resume`/cross-restart rehydration. **Residual partial**: the three NAMED `packages/plugins/background-*` packages + the literal `ever.yml` multi-driver swap assertion (tasks T013/T025–T027) are not yet extracted; the durable-WORKFLOW VENDOR driver is still gated. No vendor edge is in the runtime/core (both shipped drivers are vendor-free).
- [x] Eager-on-bootstrap → traffic-driven hand-off proven the *same* prebake engine (no second build path) — `instant-home-tail.test.ts` "the prebake signal hand-off — bootstrap → steady state" (`selectPrebakeSignal`/`isBootstrap`). *(M0 verifies the signal union/selection; wiring the literal 012 engine instance is tasks T029.)*
- [x] Idempotency + no-double-build proven (per route+kitVersion+dataVersion; single-flight vs. on-demand) — `instant-home-tail.test.ts` "two concurrent builds for the SAME key single-flight: exactly one render runs"
- [~] Determinism/grounding/policy-gate proven to hold off the critical path — the build step routes through the injected `RenderPipeline` (the same path a foreground request uses) so determinism/grounding/policy-gate hold by construction; **partial**: a literal golden-snapshot of a real background-built tail route is pending the real-pipeline wiring (tasks T030).
- [x] Stable, crawlable skeleton URLs proven (no declared route 404s once the preview is live) — `instant-home-tail.test.ts` "serves a 200 indexable placeholder — NEVER a 404 or redirect"; the skeleton is HTML-escaped (XSS-safe).
- [~] Four `[NEEDS CLARIFICATION]` items routed to Governance — recorded in `research.md` "Open items routed to Governance"; D3 (durable-vs-portability) now has a **shipped creds-free answer** (the `LocalDurableDriver`; only the vendor-WORKFLOW-driver sub-question remains) and D6 (home rule) has a shipped MVP answer in code; D7 (partial-failure UX) and the 029 retry budget remain open. (Code TODOs in `select-home.ts` + `outcome.ts`.)
- [x] No durable-job vendor present in `packages/runtime` or the core (vendor only behind the seam) — the runtime ships TWO vendor-free drivers (`WaitUntilDriver` with an injected `AfterResponseHook`; `LocalDurableDriver` with an injected `StepStore`); no platform/vendor SDK is imported. (When the drivers are extracted, vendor code lands only in `packages/plugins/background-*`.)
