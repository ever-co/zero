# Implementation Plan: Two eval harnesses + observability

**Spec**: ./spec.md · **Repo**: ever

> **Feature key**: `017-eval-harnesses` · **Product**: framework · **Status**: Draft
> **Grounding**: design doc §9.1 "Evaluating and trusting a generative site" / "Two things to evaluate, two harnesses", §15.2 "Operability / provenance", §51 / "operability invariant" + the four-numbers operator table, §52 / Table 26 "what improves itself means", §24.2 "Migration as the benchmark (and the e2e test)", §76 "Evaluating, observing & operating Ever Zero" — §76.1 (two surfaces/owners + the `ever e2e run` worked example), §76.2 (OTel trace example), §76.3 (cost per route), §76.4 (operating the loop safely), §43 / Listing 15 + §65.3 (monorepo layout — `apps/e2e`, `packages/`), Appendix L.2/L.4 (the decided MVP stack — AI SDK 6, Zod via Standard Schema, OpenTelemetry). Every requirement below traces to one of these anchors; nothing is invented. Genuine gaps are carried as **[NEEDS CLARIFICATION]**.

---

## Technical Context

| Aspect | Choice | Why (traced to Appendix L / constitution / §76) |
|---|---|---|
| **Language / runtime** | TypeScript on **Node ≥ 24** (Active LTS) | Appendix L.1: latest LTS, above Vite 8's floor. Constitution P12: a single, complete TS runtime end-to-end; Python/Rust deferred and MUST NOT fork the contract (NFR-008). Both harnesses + the observability layer are TS. |
| **Build / dev (fixed substrate)** | **Vite 8** (Rolldown + Oxc) | Appendix L.1 + constitution P8. The render harness re-renders through the same build/dev tool the runtime uses; no separate codegen step. |
| **Server substrate (fixed)** | **Nitro v3 / h3 v2** | Appendix L.1 + constitution P8. The render pipeline whose structural spans we read (`route.resolve`, `cache.lookup`, `ground.snapshot`, `project`, `eval.sample`, `cache.write` — §76.2) runs on Nitro; OTel emission is a Nitro/AI-SDK concern. |
| **Agent / model + routing** | **AI SDK 6 + AI Gateway** behind `AgentProvider` | Appendix L.2 (hosted-first). The `0` agent under test in the trajectory harness, and the LLM-as-judge / faithfulness checker in the render harness, both call models through `AgentProvider` — never a hard-wired vendor (NFR-007). The Gateway natively instruments `agent.generate` (token counts, provider, fallback hops, cost — §76.2), which is exactly the agent subtree we correlate (FR-018). |
| **Structured output** | **AI SDK 6 `Output.object` + Zod** | Appendix L.2: the v6 path (`generateObject` deprecated). The judge rubric verdict, the per-claim faithfulness decisions, and the trajectory result are produced and validated as structured objects, never free-form text — so a model's score is itself schema-checked before it is recorded. |
| **Eval artifact / schema validation** | **Zod via Standard Schema** | Appendix L.3. Every entity in `data-model.md` (eval case, golden snapshot, faithfulness report, trajectory task & result, generation trace) is a Zod/Standard-Schema sketch (this plan's `contracts/`). Standard Schema keeps the validator swappable (Valibot/ArkType). |
| **Accessibility check (a11y hard gate)** | **axe** (`axe-core`) behind a deterministic-checker seam | §76.1 names the a11y gate explicitly ("fails axe … never renders"). a11y is part of the binary hard gate (FR-005, NFR-009, constitution P11). Run against the projected inert HTML, server-side. |
| **Observability** | **OpenTelemetry** (a §37 contribution — the `otel` provider auto-instrumentation) | Appendix L.4 ("vendor-neutral traces/metrics; AI SDK and Nitro both emit OTel") + §51/§76.2. Delivered as a swappable observability contribution whose absence MUST NOT break the render path or harnesses (FR-020, NFR-007). The exporter behind it is selected by token, never hard-wired. |
| **Trajectory sandbox** | **Ephemeral fixture data-repos** (`fixture://…`), driven through the same `GitProvider` (`isomorphic-git`) as production but pointed at a throwaway tree | §76.1 worked example: `sandbox: ephemeral data repo @ fixture://acme-careers`. `isomorphic-git` is pure-JS and needs an explicit `fs` (Appendix L.4/L.5), so a tmpfs/scratch fs gives clean isolation from any production repo (NFR-006, constitution P4). |
| **Trajectory pattern** | A **trajectory model** (pass-rate + trajectory traces), implemented in TS and kept apart from the render harness | §9.1 + §76.1: "a pattern to learn from, not the render-quality harness." It measures tool-call/files/turns/errors/wall-clock + pass-rate-gate-in-a-sandbox. |
| **CLI surface** | **oclif + Ink** | Appendix L.4. `ever e2e run tasks/…` (§76.1 example) is an oclif verb in `apps/e2e`/`apps/cli`; render-eval invocation (`ever eval`) likewise. |
| **Storage — render eval corpus** | The **site's data repo** under `.ever/evals/` (golden snapshots + rubrics), committed via `GitProvider` | Constitution P1 + §13.1 / §45 `.ever/` layout ("evals/ → golden snapshots + rubrics; the CI gate for every change"). The corpus is *facts about what good output looks like* — data, **owned by the site**, never code in the repo (FR-001, owner = the site per §76.1). |
| **Storage — trajectory corpus** | The **framework monorepo** under `apps/e2e/tasks/` + fixture repos | §76.1: the trajectory corpus "lives in the monorepo," owned by the framework, not the site's data repo (FR-016). |
| **Testing** | **Vitest** (Vite-native) for unit/contract; golden-fixture data repos for determinism | Vite 8 substrate → Vitest is native. The harnesses' own correctness is asserted by running fixed `(intent, data-version, seed)` cases twice and confirming the golden projection (and thus the faithfulness/gate verdict) is stable (NFR-001). |
| **Target / runtime** | Portable across Nitro presets (Node, Bun, Deno, Workers, edge); Apache-2.0 framework only | NFR-008 / §15.3. Lands in `packages/eval` + `apps/e2e` + `packages/plugins/obs-otel`; MUST NOT depend on the hosted platform, though the hosted target wires observability on by default. |
| **Performance & constraints** | The render harness runs **on every generation in dev, on samples in prod, and over the golden corpus in CI** (§76.1) — sampled, never blocking the hot path for end users (FR-007). The trajectory harness runs **offline in CI** over the task corpus — never in the request path. Observability emission is in-path but cheap (span attributes already computed as provenance — §15.2) and degrades to a no-op exporter when unconfigured. | §51 operability invariant + §76: a bad render is a **revert, not an outage** — gates block promotion, never users. |

> **As-built reconciliation (shipped vs. the aspirational stack above).** The shipped MVP realises this feature in **`apps/e2e`** (the trajectory harness **and** the OTel observability hook live here together) against the existing foundation seams, rather than across three separate packages. The differences below are recorded here so the spec is accurate; nothing is removed, and the seams remain swappable exactly as planned:
> - **One package, not three (yet).** `apps/e2e` ships both the CLI-trajectory harness (`src/budget.ts`, `src/sandbox.ts`, `src/runner.ts`, `src/handoff.ts`, `src/corpus.ts`, `src/tasks.ts`, `src/schemas.ts`, `src/cli.ts`) **and** the OpenTelemetry contribution under **`src/otel/`** (`provenance.ts`, `spans.ts`, `signals.ts`, `anomaly.ts`, `contribution.ts`, `index.ts`). The separate `packages/eval` (`@ever-zero/eval`) and `packages/plugins/obs-otel` (`@ever-zero/plugin-obs-otel`) packages described in *Project Structure* below are **not yet extracted**; the `src/otel/` barrel notes it "shares the same contract shapes" as the standalone obs-otel package so a later extraction is mechanical. **NEW** seams documented in FR-024..FR-031 / NFR-011..NFR-013 capture this.
> - **The render harness is an injected seam, not a built `@ever-zero/eval`.** `apps/e2e/src/handoff.ts` defines a narrow `RenderEvalEntry` (`evaluateSandbox({cwd,fixture}) → {pass}`) injected at the CLI seam, with `alwaysPassEntry` (dry-run default) and `alwaysFailEntry` (fail-closed) stubs; wiring the real `runRenderEval` is `TODO(M2)`. The deterministic-gate + per-claim faithfulness logic the render harness *describes* is **already implemented and shipped** in `packages/runtime/src/pipeline/validate.ts` (`checkFaithfulness`, schema gate, omit-or-defer) + `ground.ts` (`computeDataVersion`), and the proposal-level faithfulness/policy/a11y/link-integrity gate ships in `packages/plugins/self-building/src/gate/` as the `EvalHarness` consumed seam — this feature *consumes* those, it does not duplicate them.
> - **Package name & deps.** The shipped manifest is `name: "e2e"` (not `@ever-zero/e2e`; the plugin's *internal* `definePlugin` name is `"@ever-zero/e2e"`); `exports."."` resolves to `./src/index.ts` (source-first; `tsc` emits `dist`). Deps are the foundation workspaces (`@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/plugin`, `@ever-zero/runtime`, `@ever-zero/kit-html`, `@ever-zero/plugin-self-building`, `@ever-zero/proto-mcp-apps`) + `yaml` + `zod`. The aspirational `oclif`, `ink`, `isomorphic-git`, `@opentelemetry/*`, `axe-core`, `ai` deps are **deferred** (`TODO(M4)` oclif/Ink shells; `TODO(M5)` isomorphic-git sandbox; `TODO(M7)` OTLP exporter SDK) — the pure gate/seam logic does not need them to be correct and tested.
> - **CLI is pure functions + a plugin, not oclif Command classes.** `e2eRun`/`evalRun` are side-effect-free (`{exitCode, result}`) and the two verbs are surfaced as `CommandContribution`s via `createE2ePlugin`'s `definePlugin` on `CommandPoint`; OTel is an `ObservabilityPoint` sink (no-op when unconfigured). The command shells `runTrajectoryCommand`/`runEvalCommand` now do the real argv → runner → render → exit wiring (behind an injectable `CommandIo`, creds-free `offlineCliAgent`); only the oclif `Command` + Ink TTY chrome remains.
> - **No `.github/workflows/eval.yml` yet.** The CI wiring described under *Project Structure* is documented but not yet committed; the exit-code contract the workflow relies on **is** implemented and tested.

**Non-goals carried from spec** (consumed here, defined elsewhere): constrained decoding & the projection pipeline that *make* a projection deterministic (features 003/004, §9 — this feature *consumes* their determinism, NFR-001); the full self-improvement propose/preview/promote/rollback machinery (feature 013, §14/§62 — this feature only supplies the **render-quality eval gate** that loop consults, FR-008, and the trajectory ceilings that bound its agent runs, FR-017); A/B + canary traffic-splitting (§9.1 — engagement-driven promotion is separate); **enforcement** of cost/denial-of-wallet budgets in the request path (§25/§76.5/Appendix F — this feature observes & alerts on tier mix and cost, FR-021/022/023, it does not build the budget-enforcement middleware); authoring the eval/migration corpora content and choosing the specific judge model or telemetry backend (deferred; providers swappable); PostHog/Sentry analytics Skills beyond the OTel exporter (Appendix L.4); Python/Rust runtimes (constitution P12).

---

## Constitution Check

One row per core principle. **PASS** = the design honours it; **NA** = not exercised by this feature. No **FAIL** is permitted to ship un-justified.

| # | Principle | Verdict | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The render-eval corpus (golden snapshots + rubrics) is *facts about what good output looks like* and lives under `.ever/evals/` — exactly the "evals" the constitution lists for `.ever/` (FR-001, §45). Harness *code* lives in `packages/eval` / `apps/e2e`, **outside** any data repo. The trajectory corpus + fixtures live in the framework monorepo, not the site's repo (FR-016). No code is ever committed to a data repo by this feature. |
| 2 | Agent is the request handler, not a codegen step | **PASS** | The render harness evaluates *a projection the Agent produced at request time* (`(intent, data-version, kit, seed) → HTML/MD/JSON`, FR-001) — it never asserts against a pre-built static app. The trajectory harness grades *the `0` agent's behaviour as the handler of a CLI task* (FR-009). The judge model is one swappable field, not the handler (NFR-007). |
| 3 | Probabilistic planning, deterministic output | **PASS — load-bearing** | Golden snapshots are only meaningful because constrained decoding makes a projection reproducible for a fixed `(intent, data-version, seed)` (NFR-001, §76.1). The harness treats golden cases as pinnable and MUST NOT depend on probabilistic output for a fixed triple. The harness *verifies* determinism; it never weakens it. |
| 4 | Cache-first; inference is the exception | **PASS** | Observability surfaces the cache hit-rate and **tier mix** as the master operability signals (FR-021, §76.2/§76.3) and cost-per-route descending as the promotion/prebake dial (FR-023, §76.3) — it operationalises the cache-first economics. The harnesses run offline / on samples and never add inference to the hot path. |
| 5 | No hallucinated facts — everything grounded | **PASS — load-bearing** | **Faithfulness** is the feature's central trust signal: every claim is checked against the grounding snapshot it cites and unsupported assertions are flagged/stripped (FR-002, NFR-002, §27/§76.1). The harness MUST NEVER accept a raw model assertion as fact, and per-route faithfulness is the number the operator watches most (FR-003/021). |
| 6 | Sandboxed execution — no iFrames, ever | **PASS** | Where the eval/operate flow surfaces a proposed render for human review it is a **link to a preview environment, never an iframe** (NFR-004, §76.4). Trajectory tasks execute in an ephemeral sandbox with no production reach (FR-011, NFR-006); the produced repo's render is still checked for a11y before it is judged to pass (FR-013). |
| 7 | One source, every audience — bi-modal | **PASS** | The render harness's unit under test is a *projection that may be HTML, Markdown, or JSON* from one plan (FR-001) — it evaluates the bi-modal artifact, not a separately-authored page. A proposal surfaced for review is readable as rendered HTML (humans) and Markdown/JSON (agents) — same artifact (§76.4). |
| 8 | Everything swappable except fixed substrate | **PASS** | The OTel exporter, the LLM-judge model, and the agent provider are all swappable behind provider/contribution interfaces, selected by token; no vendor is hard-wired into the harnesses' core (NFR-007, FR-020). The judge and faithfulness checker work without assuming a model vendor. Fixed substrate (Vite/Nitro/kernel) is honoured. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Observability is the `otel` **contribution** (§37) loaded by the kernel and runnable alongside other observability contributions (FR-020); it is not hard-wired into the build graph. Its capability requests (export host, secrets) are least-privilege. The judge model is selected by token in `ever.yml`. |
| 10 | Self-improvement lands as reviewable, reversible commits | **PASS** | The render-quality harness **is the eval gate the loop consults** (FR-008, §76.4); a regression blocks the PR, not users (FR-007). The same trajectory tool-call / file-touch ceilings bound an autonomous loop run, so a runaway loop is caught (FR-017, §76.4). Improvement MUST NEVER override the determinism/safety layer (NFR-003). |
| 11 | Stable, crawlable URLs | **PASS** | Accessibility and structured-data/indexability checks are part of the render-quality **hard gate** and are enforceable by the harness (FR-005, NFR-009, §76.1 "fails axe … never renders"). The harness protects the crawlable-surface contract on every generation. |
| 12 | TypeScript first; one spec across languages | **PASS** | Both harnesses + the observability layer ship in the single TS MVP runtime (`packages/eval`, `apps/e2e`, `packages/plugins/obs-otel`); Python/Rust deferred and out of scope (NFR-008). No agent-orchestration scope is taken on — the harnesses *grade* an agent, they do not become one. |

**Violations**: none. No principle is violated or requires written justification. The feature is the concrete realisation of the §51 operability invariant ("explainable, replayable, reversible") and the Principle-5 grounding bar.

---

## Project Structure

The feature is **designed as three coordinated areas** in the open-core `ever` repo, matching the §43/§65.3 monorepo layout (runnable apps in `apps/`, framework libraries in `packages/`, vendor/cross-cutting plugins in `packages/plugins/`). The tree below is the **target/aspirational** layout; the **As-built reconciliation** note above records that the shipped MVP currently lands everything inside `apps/e2e` (with OTel under `src/otel/`) and *consumes* the render-faithfulness gate from `packages/runtime` + `packages/plugins/self-building` rather than building a separate `packages/eval`. The "As-built tree" subsection that follows the target tree mirrors what is on disk today.

1. a new **`packages/eval`** library — the render-faithfulness harness internals (faithfulness checker, golden differ, deterministic schema+policy+a11y gate, LLM-judge), reused by CI, by `ever eval`, and by the self-improvement loop (feature 013) as its gate; **(as-built: not yet extracted — the gate/faithfulness logic ships in `packages/runtime/src/pipeline/validate.ts`+`ground.ts` and `packages/plugins/self-building/src/gate/`, reached through the injected `RenderEvalEntry`/`EvalHarness` seams);**
2. the existing **`apps/e2e`** app — the CLI-trajectory harness (`@ever-zero/e2e`, §76.1), its task corpus, sandbox runner, and the artifact-boundary handoff into `packages/eval`; **(as-built: shipped, package name `e2e`, plugin name `@ever-zero/e2e`);**
3. a new **`packages/plugins/obs-otel`** contribution — the swappable OpenTelemetry instrumentation + operator-signal computation. **(as-built: shipped inside `apps/e2e/src/otel/`, surfaced via the `@ever-zero/e2e` plugin's `ObservabilityPoint` sink; the standalone package shares the same contract shapes and is a later, mechanical extraction.)**

```
ever/
├─ packages/
│  ├─ eval/                                        # NEW — render-faithfulness harness (framework library)
│  │  ├─ package.json                              # @ever-zero/eval
│  │  ├─ src/
│  │  │  ├─ index.ts                               # public API: runRenderEval(case) → RenderEvalResult
│  │  │  ├─ corpus/
│  │  │  │  ├─ load.ts                             # FR-001: read .ever/evals/ cases from a data repo
│  │  │  │  └─ migration-corpus.ts                 # §24.2: standing Next.js/Astro migration suite adapter
│  │  │  ├─ faithfulness/
│  │  │  │  ├─ checker.ts                          # FR-002/NFR-002: per-claim check vs grounding snapshot
│  │  │  │  ├─ claim-extract.ts                    # decompose a projection into checkable claims
│  │  │  │  └─ per-route.ts                        # FR-003: aggregate faithfulness per route (+ p50, min)
│  │  │  ├─ golden/
│  │  │  │  ├─ pin.ts                              # FR-004: pin (intent, data-version, seed) → projection
│  │  │  │  └─ diff.ts                             # FR-004: produce a reviewable diff (informative, not blocking)
│  │  │  ├─ gate/
│  │  │  │  ├─ schema.ts                           # FR-005: kit-schema (Zod/Standard Schema) hard check
│  │  │  │  ├─ policy.ts                           # FR-005: brand/voice policy hard check
│  │  │  │  └─ a11y.ts                             # FR-005/NFR-009: axe-core a11y hard check
│  │  │  ├─ judge/
│  │  │  │  └─ rubric.ts                           # FR-006: LLM-as-judge (advisory) via AgentProvider + Output.object
│  │  │  ├─ report.ts                              # combine gate (binary) + faithfulness + golden + judge → verdict
│  │  │  └─ schemas.ts                             # Zod/Standard-Schema entities (mirrors contracts/)
│  │  └─ test/
│  │     ├─ determinism.test.ts                    # NFR-001: same triple → same projection & verdict, twice
│  │     ├─ gate-authority.test.ts                 # FR-005/006: deterministic gate beats judge in both directions
│  │     └─ fixtures/                              # golden-fixture data repos
│  └─ plugins/
│     └─ obs-otel/                                 # NEW — swappable OpenTelemetry contribution (§37)
│        ├─ package.json                           # @ever-zero/plugin-obs-otel
│        ├─ src/
│        │  ├─ index.ts                            # contribution entry: registers exporter, no-op if unconfigured
│        │  ├─ spans.ts                            # FR-018: structural render-pipeline spans + agent subtree corr.
│        │  ├─ provenance.ts                       # FR-019/NFR-005: provenance keys on every span (replay recipe)
│        │  ├─ signals.ts                          # FR-021: tier mix, cache hit-rate, per-route faithfulness, cost/route
│        │  ├─ cost-per-route.ts                   # FR-023/§76.3: cost-per-route as a live descending grouping
│        │  └─ anomaly.ts                          # FR-022: alert on Tier-3 spikes, eval drops, injection matches
│        └─ test/
│           └─ trace-replay.test.ts                # NFR-005: a recorded trace's keys reproduce the response offline
└─ apps/
   └─ e2e/                                         # EXISTING in §43 layout ("e2e end-to-end tests") — trajectory harness
      ├─ package.json                              # @ever-zero/e2e
      ├─ src/
      │  ├─ cli.ts                                 # `ever e2e run tasks/<task>.yaml` (oclif verb, §76.1)
      │  ├─ runner.ts                              # FR-009/012: drive the 0 agent, record actuals vs ceilings
      │  ├─ sandbox.ts                             # FR-011/NFR-006: ephemeral fixture data-repo (fixture://…)
      │  ├─ budget.ts                              # FR-010: per-task ceilings (tool_calls, files, turns, wall)
      │  ├─ handoff.ts                             # FR-013/014: hand produced repo to @ever-zero/eval (artifact boundary)
      │  ├─ corpus.ts                              # FR-015: corpus pass-rate over the task corpus
      │  └─ schemas.ts                             # Zod TrajectoryTask / TrajectoryResult (mirrors contracts/)
      ├─ tasks/                                    # FR-016: the trajectory task corpus (framework-owned)
      │  ├─ add-contact-form.yaml                  # §76.1 worked example
      │  └─ fix-careers-tone.yaml                  # §9.1 example
      ├─ fixtures/
      │  └─ acme-careers/                          # ephemeral sandbox fixture repo (§76.1)
      └─ test/
         └─ trajectory.test.ts                     # FR-009/012/013: budget ceilings + handoff verdict
```

> **CI wiring** (no new top-level dir): a GitHub Actions workflow `.github/workflows/eval.yml` runs (a) `@ever-zero/eval` over the golden corpus on every change to data/model/kit/plugin → blocks promotion (FR-007); (b) `@ever-zero/e2e` over the task corpus → blocks CLI/console releases on the pass-rate gate (FR-015/016). **As-built: this workflow file is not yet committed (`T058` remains open); the exit-code contract it depends on is implemented and tested (`cli-handoff.test.ts`).**

### As-built tree (what is on disk today)

The shipped MVP collapses areas (2) and (3) into `apps/e2e` and consumes area (1)'s gate logic from the runtime + self-building. This subsection mirrors disk; the target tree above remains the extraction goal (nothing here is removed from the plan):

```
ever/
└─ apps/
   └─ e2e/                                          # name: "e2e"; plugin name "@ever-zero/e2e"; exports → ./src/index.ts (tsc → dist)
      ├─ package.json                               # deps: @ever-zero/{core,kernel,plugin,runtime,kit-html,plugin-self-building,proto-mcp-apps}, yaml, zod
      ├─ tsconfig.json                              # extends ../../tsconfig.base.json
      ├─ src/
      │  ├─ index.ts                                # public barrel: schemas, budget, sandbox, runner, handoff, corpus, tasks, cli, plugin, otel
      │  ├─ schemas.ts                              # FR-010/012/015: Trajectory{Budget,Task,Actuals,Result}, CorpusPassRate, DEFAULT_CORPUS_THRESHOLD, WORKED_EXAMPLE_BUDGET, overallPass
      │  ├─ budget.ts                               # FR-010/012: BUDGET_DIMENSIONS table → evaluateBudget/budgetPass/withinBudget/failedDimensions/explainBudget
      │  ├─ sandbox.ts                              # FR-011/NFR-006: openSandbox/withSandbox over OS-tmpdir fixture copy; fixtureName scheme guard; requireFixture
      │  ├─ runner.ts                               # FR-009/012/014: runTrajectory (pass = budgetPass && renderEval), createTrajectoryHarness, recordAgentRun (AgentProvider stream seam)
      │  ├─ handoff.ts                              # FR-013/014: the SINGLE coupling — injected RenderEvalEntry (alwaysPassEntry / alwaysFailEntry), makeHandoff narrows to {pass}
      │  ├─ corpus.ts                               # FR-015/016: corpusPassRate (positional threshold OR options + custom isPass), blocks "cli-console-release"
      │  ├─ tasks.ts                                # FR-016: loadTask/loadCorpus/listTaskFiles over apps/e2e/tasks/*.yaml (validated at load)
      │  ├─ cli.ts                                  # contracts/cli.md: e2eRun/evalRun pure {exitCode,result}; runTrajectoryCommand/runEvalCommand shells now do real argv→runner→render→exit (CommandIo seam, creds-free offlineCliAgent); only oclif/Ink chrome remains
      │  ├─ plugin.ts                               # definePlugin "@ever-zero/e2e": two CommandPoint verbs + an ObservabilityPoint sink (no-op when unconfigured)
      │  └─ otel/                                   # the obs-otel contribution, in-app (shares obs-otel contract shapes)
      │     ├─ index.ts                             # barrel
      │     ├─ provenance.ts                        # FR-019/NFR-005: ProvenanceKeys, RenderTierLiteral, CacheOutcome, provenanceAttributes
      │     ├─ spans.ts                             # FR-018: StructuralSpanName, Span, AgentSubtree, GenerationTrace, isCorrelated/correlationIssues
      │     ├─ signals.ts                           # FR-021/023: deriveSignals, costPerRoute, COST_BANDS/costBand
      │     ├─ anomaly.ts                           # FR-022: detectAnomalies, DEFAULT_BASELINE, DEFAULT_INJECTION_FLOOR
      │     └─ contribution.ts                      # FR-020: createOtelObservability (no-op when unconfigured), SpanExporter seam, recordedTraces
      ├─ tasks/                                     # FR-016 framework-owned corpus
      │  ├─ add-contact-form.yaml                   # §76.1 worked example (toolCalls 12 / filesTouched 4 / turns 6 / wallMs 90000)
      │  └─ fix-careers-tone.yaml                   # §9.1 example
      ├─ fixtures/
      │  └─ acme-careers/                           # ephemeral sandbox fixture (ever.yml, content/careers/staff-eng.md, .ever/evals/README.md)
      └─ test/
         ├─ trajectory.test.ts                      # FR-012/013/014/015: PASS_REQUIRES_BOTH + corpus gate
         ├─ cli-handoff.test.ts                     # FR-013/014: single-coupling handoff + e2eRun/evalRun exit codes
         ├─ sandbox-tasks.test.ts                   # FR-011/016/NFR-006: ephemeral sandbox + corpus loader
         ├─ observability.test.ts                   # FR-018..023/NFR-005: no-op, correlation, replay, signals, anomalies
         ├─ plugin-otel.test.ts                     # plugin wiring + OTel internals
         ├─ harness-improvements.test.ts            # the additive seams (FR-024..031)
         ├─ pipeline.e2e.test.ts / pipeline-v2.e2e.test.ts / self-building.e2e.test.ts  # cross-feature e2e
```

**Render-faithfulness gate, as consumed (not re-built here):**
- `packages/runtime/src/pipeline/validate.ts` — `checkFaithfulness(plan, snapshot)` (omit-or-defer ungrounded claims → `strippedClaims`), schema gate, `action ∈ {serve, repaired, fallback-template}` (raw output never served).
- `packages/runtime/src/pipeline/ground.ts` — `computeDataVersion(refs)` (content-hash data version; sources untrusted).
- `packages/plugins/self-building/src/gate/gate.ts` + `autonomy.ts` — `gateProposal` over the injected `EvalHarness` (`scoreProposal → {faithfulness, policy, a11y, linkIntegrity}`), per-dimension faithfulness bar, degrade-to-content-gap.

---

## Phase 0 — Research

Key decisions resolved into **`research.md`** (Decision / Rationale / Alternatives). Highlights:

- **R1 — Two harnesses stay physically separate** (`packages/eval` vs `apps/e2e`), meeting *exactly once* at the artifact boundary (`handoff.ts`). Collapsing them yields a slow, flaky harness that gates the wrong thing (§76.1, FR-014).
- **R2 — Authority order inside render quality**: deterministic schema+policy+a11y (binary hard gate) > faithfulness (per-route, load-bearing) > golden diff (informative) > LLM-judge (advisory). The judge never overrides the deterministic gate in either direction (§76.1, FR-005/006, gate-authority test).
- **R3 — Trajectory pattern**: implement the trajectory model (tool-calls/files/turns/errors/wall-clock + pass-rate-in-a-sandbox) in TS (§9.1/§76.1, Appendix L.4).
- **R4 — Observability is a swappable §37 contribution**, OTel-based, no-op when unconfigured; its absence MUST NOT break the render path or harnesses (Appendix L.4, FR-020).
- **R5 — Provenance keys are the replay recipe** carried on every span; rollback (feature 013) rests on the same triple (§76.2, FR-019, NFR-005).
- **R6 — Open `[NEEDS CLARIFICATION]`** carried to research with a proposed default each: trajectory pass-rate threshold; baseline telemetry without a provider; denial-of-wallet enforce-vs-observe; per-case trajectory variance; M1/M5/M2 milestone mapping.

## Phase 1 — Design

- **`data-model.md`** — the entities and their fields/relationships/validation: RenderEvalCase, GoldenSnapshot, FaithfulnessReport (+ per-route rollup), DeterministicGateResult, JudgeRubricScore, RenderEvalResult, TrajectoryTask, TrajectoryBudget, TrajectoryResult, CorpusPassRate, GenerationTrace, ProvenanceKeys, OperatorSignals, AnomalyAlert — as TS-ish interfaces.
- **`contracts/`** —
  - `render-eval.contract.ts` — Zod/Standard-Schema + TS surface for `runRenderEval(case) → RenderEvalResult` and the four-layer authority order.
  - `trajectory.contract.ts` — Zod TrajectoryTask/Budget/Result + the `runTrajectory(task) → TrajectoryResult` surface and the artifact-boundary handoff signature.
  - `observability.contract.ts` — the OTel span/provenance schema, OperatorSignals, AnomalyAlert, and the contribution interface (swappable, no-op-when-unconfigured).
  - `cli.md` — the `ever e2e run …` and `ever eval …` CLI surface (flags, exit codes, gate semantics).
- **`quickstart.md`** — how a developer exercises both harnesses + observability end-to-end and verifies each acceptance scenario.

## Complexity & Risks

| # | Risk | Mitigation |
|---|---|---|
| C1 | **Judge non-determinism** — the LLM-judge is itself a model and can drift. | Judge is **advisory only**; the deterministic gate is the binary authority (FR-005/006). Judge runs through `Output.object` so its verdict is schema-validated. The gate-authority test asserts the judge can never flip a hard-gate verdict in either direction. |
| C2 | **Trajectory flakiness** — agent variance makes a single case non-deterministic. | Pass/fail is defined against **budget ceilings + corpus pass-rate**, never an exact-match trajectory. **[NEEDS CLARIFICATION: per-case variance / retry policy.]** Sandbox seeds are pinned where the agent provider supports it. |
| C3 | **Faithfulness false-positives** — claim extraction mis-segments and flags a grounded claim. | Faithfulness is reported **per route** with p50 + per-route min, so a single noisy route is visible rather than poisoning the aggregate (FR-003). Faithfulness regressions are a promotion block, never an end-user block (FR-007). |
| C4 | **Observability coupling** — a misconfigured exporter could stall the render path. | The `obs-otel` contribution is **no-op when unconfigured** and isolated like any plugin (P9); its absence MUST NOT break the render path or harnesses (FR-020). **[NEEDS CLARIFICATION: baseline telemetry without a provider.]** |
| C5 | **Sandbox escape** — a trajectory task reaching a production repo/DB. | Sandbox is an **ephemeral fixture fs** (`fixture://…`) through an isolated `GitProvider` instance; no production credentials are granted to the runner (FR-011, NFR-006, P4). |
| C6 | **Denial-of-wallet ambiguity** — is enforcement in scope? | This feature **observes/alerts** on rising Tier-3 share & cost-per-route (FR-022/023); enforcement is §76.5/Appendix F (feature scope). **[NEEDS CLARIFICATION: enforce vs observe boundary.]** |
| C7 | **Two surfaces re-merging over time** — pressure to "just run one eval." | The separation is a constitution-adjacent invariant (NFR-010); `handoff.ts` is the *only* coupling point and is unit-tested to be one-directional (FR-013/014). |

## Progress

> Status reflects the **as-built** MVP (see *As-built reconciliation*). `[x]` = shipped & tested in `apps/e2e`; `[~]` = partially shipped (seam present, real wiring carried as a `TODO(Mn)`); `[ ]` = not yet on disk.

- [x] **Gate G0 — Research complete**: `research.md` written; all five `[NEEDS CLARIFICATION]` carried with a proposed default (Q1 ratified as `DEFAULT_CORPUS_THRESHOLD = 0.9`; Q2 resolved by the no-op contribution; Q4 tolerated by the corpus-rate gate).
- [x] **Gate G1 — Constitution Check passes**: no FAIL rows; faithfulness (P5) + determinism (P3) + no-iframe (P6) + swappable (P8/P9) honoured.
- [x] **Gate G2 — Design artifacts complete**: `data-model.md`, `contracts/` (render-eval, trajectory, observability, cli), `quickstart.md` written.
- [~] **Gate G3 — Render harness**: the deterministic schema gate + per-claim faithfulness (omit-or-defer) ship in `packages/runtime/src/pipeline/validate.ts`+`ground.ts`; the proposal-level faithfulness/policy/a11y/link-integrity gate ships in `packages/plugins/self-building/src/gate/`. A standalone `@ever-zero/eval` with golden-diff + advisory LLM-judge in one authority-ordered surface is **not yet extracted** (`TODO(M2)`); in `apps/e2e` it is reached via the injected `RenderEvalEntry` seam (`alwaysPassEntry`/`alwaysFailEntry`).
- [~] **Gate G4 — Render eval is the self-improvement gate**: `packages/plugins/self-building` consumes the render-quality gate (`EvalHarness`) as its admit/reject gate (not the trajectory harness). Wiring `ever eval --gate` over a committed CI workflow is `TODO` (`T058`/`eval.yml` not yet committed).
- [x] **Gate G5 — Trajectory harness** in `apps/e2e`: scripted tasks (`tasks/*.yaml`), ephemeral sandbox (`sandbox.ts`), actuals-vs-ceilings (`budget.ts`), corpus pass-rate gate (`corpus.ts`); artifact-boundary handoff (`handoff.ts`) tested one-directional. The agent-recorder (`recordAgentRun`) drives the real `AgentProvider.stream` seam but **stubs** toolCalls/filesTouched as zero (`TODO(M5)`).
- [ ] **Gate G6 — Loop/`0 loop` runs bounded by the same trajectory ceilings** (FR-017): self-building applies faithfulness bars but does **not** yet apply `TrajectoryBudget` tool-call/file-touch ceilings to autonomous loop runs (`T057`, carried as a known gap in `research.md`).
- [x] **Gate G7 — Observability**: correlated OTel trace (render spans + agent subtree, `spans.ts`), provenance keys as a replay recipe (`provenance.ts`/`contribution.ts`), operator signals (tier mix, cache hit-rate, per-route faithfulness, cost/route, `signals.ts`) + anomaly alerts (`anomaly.ts`); no-op when unconfigured (`contribution.ts`). A real OTLP exporter SDK behind `SpanExporter` is `TODO(M7)`.
- [~] **Gate G8 — Spec acceptance scenarios 1–13 demonstrated** via `quickstart.md`: AS-6..12 are exercised by the `apps/e2e` test suite; AS-1..5 (render four-layer) and AS-13 (loop) demonstrate against the consumed seams / are pending the M2/M4 wiring.
