# Phase 0 Research — Instant home + background build of the tail

**Feature**: `030-progressive-instant-home` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §41 / §41A (the
killer demo + the KEY FEATURE "Instant home, background tail" callout), §60 (Streaming &
progressive rendering — the "Instant home, background tail" bullet + the closing "fills in behind
the home page like a background build" line), §8.1 (Demand-aware rendering — "Bootstrapping with no
traffic: prebake the declared site map" + "the background tail-build … and this prebake loop are the
same machinery"), §9.3 (Beyond HTML / Self-healing on compile failure), §65.1 (in-scope MVP), §15.3
(deploy targets), §8/§10 (render tiers + two-layer cache + cache keys), §25 (budgets), and the
The design. Nothing is invented; genuine gaps are
marked `[NEEDS CLARIFICATION]`.

---

## D1 — Critical-path boundary: return the preview URL on home-resolve, never on whole-site

**Decision.** The killer-demo turn synthesizes the **home page** as the single render the user waits
on and returns the live preview URL the moment home resolves. The remaining declared routes/Tier-3
components are **enqueued** to the background tail and are **never awaited** on the response path.
TTFB / time-to-live-site is bound to one page, not the whole site.

**Rationale.** §41: "The HOME page renders first and is live within seconds; the rest of the site
keeps building in the background — the user never waits for the whole site." §41 KEY FEATURE box:
"Time-to-live-site is bound to one page, not the whole site." §65.1: "a grounded, styled, navigable
site live on a preview URL within seconds … home renders first; the remaining routes build in the
background." Satisfies FR-001, FR-002, NFR-007.

**Alternatives considered.** Block the response until the whole declared site map is built — rejected:
that is exactly the whole-site wait §41 removes, and it reintroduces the "waiting for an AI" feeling
§60 designs against. Return immediately with *nothing* and build even home in the background —
rejected: the user must see a real styled home within seconds (§41), so home is on the critical path.

---

## D2 — Short bounded work (`waitUntil`/`after()`) vs. the durable multi-route tail (a resumable job)

**Decision.** Split post-response work by durability, exactly as the platform draws the line:
- **Short, bounded work** — warming the cache for the 2–3 immediate nav targets and writing the
  first-render telemetry — runs on the platform's **after-response hook** (`waitUntil` / Next
  `after()`), bounded by one function's duration.
- **The durable, multi-route tail** — building every remaining route/component — runs as a **retried,
  resumable job** whose every per-route build is an isolated step that survives a crash or redeploy.
  The durable tail is **handed to** the job and is NOT held in the request.

**Rationale.** §60: "Short post-response work uses the platform's after-response hook (`waitUntil` /
Next `after()`); the durable multi-route tail runs as a retried, resumable workflow so a crash or
deploy never loses it." The design is explicit on *why* the split is mandatory: `waitUntil`
"enqueues an asynchronous task … during the lifecycle of the request" but "Promises passed to
`waitUntil()` will have the same timeout as the function itself. If the function times out, the
promises will be cancelled" — so `waitUntil` is "for post-response work bounded by one function's
duration, not for building a whole site tail," and background tasks are "fire-and-forget with NO
retry … not suitable for critical work." Vercel Workflows (`'use workflow'`/`'use step'`, 3× retries,
crash/deploy survival via deterministic replay) is the durable answer. Satisfies FR-004, FR-005.

**Alternatives considered.** Kick the entire tail inside one `waitUntil` — rejected: cancelled on
function timeout, losing the tail on any slow build; this is the exact misuse the
brief warns against. Hold the tail in the open request via streaming — rejected: ties durability to a
single function's lifetime and breaks "a crash or deploy never loses it."

---

## D3 — The portable `BackgroundBuild` seam (declared work travels in the repo; driver is per-target)

**Decision.** The background-build queue/runner sits behind a **single typed seam** — a
`BackgroundBuild` provider resolved by the kernel per deploy target — with three default drivers:
`waitUntil`/`after()` (serverless default), a durable workflow (where available), and a local worker
(Node/Bun/Deno/VPS). The **declared work** (which routes/components to build, in what order) travels
in the repo so it is identical on every target; only the *driver* differs. The seam exposes
capability flags (`durable`, `survivesDeploy`) so a degraded target is explicit, not silent.

**Rationale.** §15.3 (five targets from day 0) + §8.1 "A portable signal" ("traffic-aware prebake
works on any deploy target … because the summary lives in the repo"). "Keep it
portable across deploy targets (§15.3): the background-build queue is a runtime concern behind an
interface, defaulting to `waitUntil`/`after()` on Vercel, a durable workflow where available, and a
local worker on Node/VPS — the signal and the work travel with the repo, mirroring how §8.1 keeps the
prebake signal portable." Constitution Principle 8 (everything swappable behind a typed interface;
the core owns interfaces, plugins own choices). Satisfies FR-006, NFR-003.

**Alternatives considered.** Bake Vercel Workflows into the core as *the* tail runner — rejected:
violates Principle 8 and §15.3 portability; Workflows is one driver behind the seam, not the contract.
Per-target forks of the tail logic — rejected: the *declared* work must be identical and portable
(only the driver is target-specific), mirroring §8.1's portable prebake signal.

**[NEEDS CLARIFICATION]** Off-Vercel, does Ever Zero ship its **own minimal durable-job provider** behind
the seam (full cross-crash/deploy resume on every target) or accept a **degraded `waitUntil`/local-
worker-only tail** (no cross-deploy resume) for the MVP? The seam
is designed so either answer resolves without a core change; the `durable`/`survivesDeploy` flags
surface the degradation.

**AS-SHIPPED resolution (creds-free durable; vendor-driver sub-question still open).** The code now ships
BOTH branches of the seam, vendor-free:
- **Serverless default — honest degraded.** `WaitUntilDriver` (`durable-job.ts`) runs the tail on the
  injected after-response hook with bounded in-process retry and reports
  `capabilities: { durable: false, survivesDeploy: false }` (no-op `resume()`), rather than faking
  cross-crash/deploy resume on a waitUntil host.
- **Long-lived hosts — REAL creds-free durability.** `LocalDurableDriver` (`local-durable-driver.ts`) is
  Ever Zero's **own minimal durable-job provider** behind the seam: it persists each step to a swappable
  `StepStore` (default `InMemoryStepStore`; file/KV stores drop in), runs the build off the request path
  with bounded retry, and **re-drives the unfinished set on `resume()`** after a crash/redeploy — in-process
  via the live closure, or cross-restart via `makeStepRehydrator` rebuilding the build from the persisted
  `{route,intent,key}` data (replay is safe because the build is idempotent on the §8/§10 cache key,
  FR-014). It reports `capabilities: { durable: true, survivesDeploy: <store-persistence> }` — honest, never
  overstated — and ships `createLocalDurableBackgroundBuild()` as the Node/Bun/Deno/VPS default. NO external
  service or secret is required. Verified by `local-durable-driver.test.ts` (22 tests).

So the original D3 question — "ship our own durable provider, or accept a degraded tail off a durable host?"
— is **answered in code (creds-free) for any long-lived host**. The only piece still open for governance is
whether to additionally adopt a durable-WORKFLOW VENDOR driver (Vercel Workflows / Temporal / Cloudflare
Workflows, deterministic-replay) where one is provisioned; that stays an interface-gated seam in
`packages/plugins/background-*`, droppable without a core change. The `DurableJobDriver` seam
(`submit`/`resume`/`capabilities`) and the `BackgroundBuildAdapter` make all of this swappable.

---

## D4 — Eager-on-bootstrap (declared site map) → traffic-driven (§8.1) hand-off; one prebake engine

**Decision.** The background tail and the §8.1 traffic-aware prebake/promotion loop are the **same
machinery** — one prebake engine — differing only in the *signal* that ranks the work. A brand-new
site has no traffic curve, so the **first** pass prebakes the **declared site map** (the nav/routes
implied by the intent), eagerly and one-time. On subsequent deploys the engine switches to the
steady-state **traffic-aware ranking** (the demand/power-law head). No second build path is created.

**Rationale.** §8.1 "Bootstrapping with no traffic: prebake the declared site map": "A brand-new site
has no traffic curve yet, so the first background build prebakes the routes implied by the intent (the
nav/site map) rather than the demand head. This is the 'background tail' of the instant-home flow
(§41, §60): the home page is served first, then the prebaker walks the remaining declared routes as a
durable background job, caching each as it completes. On subsequent deploys the steady-state,
traffic-aware ranking (above) takes over — eager-on-bootstrap, traffic-driven thereafter." §8.1 "It
feeds the self-improvement loop": "The background tail-build (§41, §60) and this prebake loop are the
same machinery — kicked eagerly on the first render of a new site, then traffic-driven on every deploy
thereafter." Satisfies FR-007, FR-008, FR-009, NFR-002.

**Alternatives considered.** A dedicated "build the new site" pipeline separate from the prebake loop
— rejected: §8.1 explicitly says they are the same machinery; forking them would drift and duplicate.
Always prebake the full declared site map on every deploy — rejected: §8.1's steady state is the
power-law head from traffic, not the whole map; eager-full-prebake is the §8.1 anti-pattern (Next.js
rendering every `generateStaticParams()` entry).

---

## D5 — Per-route build = the ordinary request/render tiers + the §9.3 heal loop; idempotent; single-flight

**Decision.** Each background route/component is built through the **ordinary request/render tiers**
(cache-first, §8) — and, where Tier-3 is reached, through the **self-healing compile loop** (§9.3,
feature 029). The "background" part is purely *scheduling*; there is no second renderer. Each build
carries an idempotency key = **route + kitVersion + data-version** (the §8/§10 cache key); a re-run of
a completed step is a no-op cache hit, and a single-flight on that key guarantees the background tail
and any concurrent on-demand request never double-build the same key.

**Rationale.** §8 (four tiers; a Tier-3 response is immediately cached, becoming Tier-1 for identical
intents; Tier-3 TTFB ~0.3–3 s). §9.3 "compiled at most once … (and healed at most once — the retry
loop runs only on the cold, novel path)." §8.1 stream-and-fill: "A Tier-3 generation streams to the
first caller while being written to cache, so even the cold request has low TTFB and warms the cache
for everyone after." Constitution Tech Baseline: "`kitVersion`, intent, data-version, and seed are
cache keys." Satisfies FR-010, FR-014, FR-015.

**Alternatives considered.** A separate background renderer / build-time codegen — rejected: violates
Principle 2 (the Agent is the handler, not a build-time codegen step) and would diverge from the
foreground render. No idempotency key — rejected: a redeploy mid-build or a concurrent request would
double-build, doubling cost and risking divergent output (the no-double-build edge case).

---

## D6 — Home-route selection rule (incl. the degenerate cases)

**Decision (proposed; confirm in design).** Select the critical-path "home" route deterministically
from the declared site map: prefer an explicit landing/index route (`/`); else the first declared nav
route; a **single-route app** short-circuits to a no-tail foreground render (the whole site is the
critical path, the tail is empty). A **pure docs set** with no obvious landing page selects the docs
index/root.

**Rationale.** §41 frames the killer demo around a clear landing page ("a careers site … jobs, about,
contact") where home is obvious; the rule must also cover the cases the design doc does not enumerate.
The single-route short-circuit follows directly from the spec edge case ("there is no tail"). Satisfies
FR-016 and the degenerate edge cases.

**Alternatives considered.** Always treat `/` as home and 404 until it builds — rejected: breaks
Principle 11 (stable URLs) for the no-landing-page case. Let the model pick home freely per turn —
rejected: nondeterministic selection makes time-to-live-site unpredictable; selection must be a
deterministic rule over the declared map.

**[NEEDS CLARIFICATION]** The exact rule when the intent implies **no obvious landing page** (a pure
docs set, a single-route app) — the design("Need a rule for which route is the
instant-render critical path").

**AS-SHIPPED (M0).** `selectHome(routes)` implements the index→nav→first ladder: (1) an explicit index
(`/` or `/index`); (2) else the first `nav: true` route; (3) else the first route; an empty route list
throws (no critical-path render possible). `isSingleRoute(siteMap)` drives the degenerate no-tail
short-circuit. The "no obvious landing page" refinement (e.g. a docs root vs. first-route default)
remains a `TODO(NEEDS-CLARIFICATION)` in `select-home.ts`, routed to Governance.

---

## D7 — Partial-failure UX: fallback to a safe artifact; record the outcome

**Decision.** When a background route exhausts its build/heal budget (or its grounding data cannot
satisfy it), the build **falls back** to a safe artifact — a Tier-2 template or a persistent skeleton
— rather than shipping broken code or blocking the rest of the tail. Every step records a
`BuildOutcome` (`live` | `building` | `fell-back`) regardless of the eventual UX choice, so the
console/preview can show which routes are live, building, or flagged.

**Rationale.** §9.3: "on exhaustion it falls back to the constrained DSL / Tier-2 template rather than
shipping broken code." §5/§26 risk row: "template fallback on exhaustion." §8.1's content-gap stance
("a content gap for the operator, never emitted as a thin generated page") is the analogue for an
ungroundable route. §41: "Other routes preview as skeletons." Satisfies FR-011, FR-017.

**Alternatives considered.** Ship broken/partial code for a failed route — rejected by §9.3 and
Principle 3. Block the whole tail on one failing route — rejected: a single failure must not stall the
rest of the tail (FR-011).

**[NEEDS CLARIFICATION]** Is the fallback **silent**, a **flagged "needs review"** route, or a
**journal entry**? The `BuildOutcome` records the state regardless;
the surfacing choice is downstream of a contract that already captures it.

**AS-SHIPPED (M0).** The `BuildOutcome` union encodes the state today
(`{ state: 'fell-back'; via: 'tier2-template' | 'skeleton'; reason: 'budget' | 'ungrounded' }`), and
`outcome.ts` ships `isLive` / `didFallBack` / `stateLabel` + `RouteBuildState` so a `fell-back` route is
never silently "done". The `WaitUntilDriver` surfaces a terminal step result via the `StepObserver`
(`onComplete` / `onAbandon`). The silent-vs-flagged-vs-journal *UX choice* remains a
`TODO(NEEDS-CLARIFICATION)` in `outcome.ts`, routed to Governance.

---

## D8 — Determinism, grounding, and the policy gate hold off the critical path

**Decision.** A background-built route is recovered to determinism at projection, grounded with
provenance, and passes the policy-before-execution gate (§58) **exactly** as a foreground render —
running off the critical path relaxes nothing. A background route is pinnable as a golden snapshot for
`(intent, data-version, seed)`.

**Rationale.** Constitution Principle 3 ("Every response that reaches a client MUST be recovered to
determinism at the projection layer"), Principle 5 (grounding + provenance), Principle 6 ("nothing
executes until the policy gate clears"). The background tail is the *same request-time generation* run
after the response (D1, Principle 2), so the same guarantees apply by construction. Satisfies FR-012,
NFR-005.

**Alternatives considered.** Relax constrained decoding / skip the gate for "internal" background
builds to go faster — rejected outright: the constitution admits no bypass, on or off the critical
path; a background route reaches real clients (scenario 2) and must be as safe and deterministic as any
other render.

---

## Open items routed to Governance (genuine doc gaps — all)

- **[NEEDS CLARIFICATION] Retry budget & escalation for the tail's reliance on the §9.3 heal loop.**
  Fixed N=3 with temperature +0.1/iter (LLMloop) vs. budget-driven (loop until the §25 cost/latency
  cap)? And does the final attempt escalate to a stronger model — which would break §25's "reproducible
  by intent, data-version, model-version" key? (Owned by 029; the tail consumes the budget.)
- **[NEEDS CLARIFICATION → mostly RESOLVED in code] Durable-workflow dependency vs. portability off-Vercel.**
  Ever Zero shipped its own in-house minimal durable-job provider behind the seam — the creds-free
  `LocalDurableDriver` (real `submit`/`resume`, persisted `StepStore`, `durable:true` /
  `survivesDeploy:<store>`) — so a long-lived host resumes across crashes/redeploys with no vendor or secret;
  the serverless `WaitUntilDriver` keeps the honest degraded path. Residual open sub-question: adopt a
  durable-WORKFLOW VENDOR driver (deterministic-replay) where one is provisioned? (D3.)
- **[NEEDS CLARIFICATION] What counts as "home"** when the intent implies no obvious landing page (a
  pure docs set, a single-route app)? (D6.)
- **[NEEDS CLARIFICATION] Partial-failure UX** — silent fallback vs. a flagged "needs review" route vs.
  a journal entry. (D7.)
- **[NEEDS CLARIFICATION] Unit-test runner.** The design doc names no specific unit-test runner; Vitest
  is chosen for consistency with the Vite 8 substrate (Appendix L), not from the doc.
  **AS-SHIPPED:** realized — the 030 tests (`instant-home-tail.test.ts`, `durable-job-driver.test.ts`,
  `local-durable-driver.test.ts`) run on **Vitest** in `packages/runtime`, **57 tests green** (19 + 16 + 22).

---

## Known gaps / follow-ups (M0 — docs-only observations, no code changed in this pass)

These are *structural* differences between the original plan/contracts and what shipped at M0. They are
NOT defects — the behavior is correct and tested — but the canonical Principle-8 ownership has not yet
been realized. They are recorded here (and reflected in `tasks.md` as still-open tasks) so the spec
stays accurate. None of these were changed in this docs-only pass.

1. **Seam interface location.** The `BackgroundBuild` interface (and `BuildStep`/`BuildKey`/
   `BuildOutcome`/`PrebakeSignal`/`RenderPipeline`/`SingleFlightRegistry`) lives in
   `packages/runtime/src/background-tail/contracts.ts` and is exported from `@ever-zero/runtime`, not in
   `@ever-zero/core`. `contracts.ts` carries `TODO(M0): collapse the seam shapes to a re-export from
   @ever-zero/core once published`. Follow-up: tasks T002 (move the interface to `@ever-zero/core`).

2. **No `BackgroundBuildRef` token.** No `BackgroundBuildRef` provider token exists in
   `@ever-zero/plugin` (`packages/plugin/src/tokens.ts` defines `GitProviderRef`, `AgentProviderRef`,
   `TransformerRef`, `RenderEngineRef`, `CacheProviderRef`, `AuthProviderRef`, `DeployTargetRef`,
   `DataSourceRef` — but not `BackgroundBuildRef`). The `BackgroundBuild` is constructed directly via
   `createDefaultBackgroundBuild()`. Follow-up: tasks T001 (token) + T028 (`ever.yml`/kernel resolution).

3. **No `packages/plugins/background-*` driver packages (but the behavior ships in-runtime).** The three
   planned driver PLUGIN packages (`background-waituntil`, `background-workflow`, `background-local-worker`)
   do not exist as separate packages. However, TWO of the three behaviors now ship as creds-free in-runtime
   drivers: `WaitUntilDriver` (serverless default, `durable-job.ts`) and the creds-free `LocalDurableDriver`
   (the local-worker path, `local-durable-driver.ts`, with real `submit`/`resume` + a persisted `StepStore`).
   Only the durable-WORKFLOW VENDOR driver (Vercel Workflows / Temporal / Cloudflare Workflows — needs a
   live workflow engine) remains a `TODO(infra)` seam. Follow-up: tasks T004/T025–T027 (extract the two
   shipped behaviors into packages; build the vendor driver).

4. **API-name drift (now reconciled in the contracts).** `SingleFlight` → `SingleFlightRegistry`
   (concrete `BuildSingleFlight`); `selectHome` takes the route ARRAY, with `buildSiteMap` +
   `isSingleRoute` helpers; the skeleton is the function `renderSkeleton(route)`, not a `Skeleton.render()`
   method; `runInstantHomeTurn` injects `pipeline`/`singleFlight`/`versions`/`resolveHome`/optional
   `warm` beyond `{ siteMap, bg, signal }`. The contracts/ files now document the as-shipped names.

5. **Integration wiring (012/029/console) still stubbed at M0.** The per-route `RenderPipeline` and the
   prebake signal are consumed via injected interfaces; the literal 012 prebake-engine instance, the 029
   heal-loop pipeline, and the 006-cli-console outcome sink are not yet wired to the real subsystems
   (tasks T029/T030/T031). The behavior is proven against in-process fakes.
