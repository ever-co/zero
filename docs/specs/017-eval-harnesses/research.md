# Research: Two eval harnesses + observability (`017-eval-harnesses`)

Phase-0 decisions for the implementation plan. Each decision is **Decision / Rationale / Alternatives considered**, grounded in the design doc (§9.1, §15.2, §51, §52, §24.2, §76, Appendix L) and the constitution. Nothing here is invented; open questions are carried as **[NEEDS CLARIFICATION]** with a proposed default.

---

## R1 — Keep the two harnesses physically separate; meet once at the artifact boundary

**Decision.** Ship two distinct units — `packages/eval` (render-faithfulness) and `apps/e2e` (CLI-trajectory) — that share *no* gate logic and *no* budget. They couple at exactly one seam: `apps/e2e/src/handoff.ts` calls `@ever-zero/eval` on the produced repo at the end of a trajectory case.

**Rationale.** §76.1: "The single most common confusion about evaluating Ever Zero is collapsing two unrelated things into one 'AI eval'… Conflating them produces a harness that is slow, flaky, and gates the wrong thing." They have different inputs (`.ever/evals/` corpus vs scripted CLI tasks), cadences (every generation / CI samples vs CI task corpus), gates (self-improvement promotion vs CLI/console release), and owners (the site vs the framework). §76.1 explicitly: "The two surfaces meet exactly once — at the boundary where the agent's process produces an artifact — but they remain separate gates with separate budgets." (FR-013/014, NFR-010.)

**Alternatives considered.** (a) One combined "AI eval" pass — rejected by the design as the named anti-pattern. (b) Trajectory harness inside `packages/eval` — rejected: ownership differs (framework owns trajectory corpus in the monorepo; site owns the render corpus in its data repo, §76.1).

---

## R2 — Render-quality authority order: deterministic gate > faithfulness > golden diff > judge

**Decision.** Compute render quality as a **layered defence** read in trust order: (1) schema + policy + a11y deterministic assertions are a **binary hard gate** — fail = does not pass, never a score; (2) **faithfulness** is the load-bearing per-route signal; (3) **golden snapshot** diffs are *informative*, a reviewer decides improvement vs regression; (4) the **LLM-as-judge** rubric is *advisory only* and never the sole gate on anything that ships. The judge may not override the deterministic gate in either direction.

**Rationale.** §76.1 "Render quality: faithfulness, goldens, judge — in that order of authority": "the cheapest, most deterministic checks gate hardest and the expensive, fuzzy ones advise." "A plan that violates the kit schema, fails axe, or trips a brand-policy rule never renders. This is a hard gate, not a score." "[The judge] is itself a model, [so] it is never the sole gate on anything that ships." (FR-005/006, NFR-002, edge case "deterministic hard gate always wins.")

**Alternatives considered.** (a) Weighted composite score blending all four — rejected: lets a high judge score mask a hard-gate failure, violating P5/P11. (b) Judge as a blocking gate — rejected by §76.1 explicitly.

---

## R3 — Trajectory model implemented in TS

**Decision.** Implement the trajectory evaluation pattern (tool-call count, files touched, turns, errors, wall-clock, run in a sandbox against a per-task budget, with a corpus pass-rate gate) natively in TypeScript inside `apps/e2e`.

**Rationale.** §9.1: "Ever Zero uses a *trajectory* model … in the @ever-zero/e2e app — a pattern to learn from, not the render-quality harness." §76.1: "the CLI uses a *trajectory* model: score the process, in a sandbox, against a per-task budget, with a pass-rate gate." The worked example (`ever e2e run tasks/add-contact-form.yaml`, budget `tool_calls<=12 files_touched<=4 turns<=6 wall<=90s`, verdict against `gate >= 90%`) is the concrete contract. (FR-009/010/012/015.)

**Alternatives considered.** (a) Vendoring an external harness — rejected: TS-first (P12), and §9.1 frames the trajectory as a *pattern*, not a dependency. (b) Exact-match trajectory assertion — rejected: agents are non-deterministic; pass/fail is against ceilings + pass-rate, not a fixed tool sequence (edge case).

---

## R4 — Observability is a swappable §37 contribution (OpenTelemetry), no-op when unconfigured

**Decision.** Deliver observability as `packages/plugins/obs-otel`, an OpenTelemetry contribution loaded by the kernel (the `0 add observability` / `otel` provider auto-instrumentation). It registers an exporter selected by token; when no exporter/provider is configured it degrades to a no-op and the render path + both harnesses keep working.

**Rationale.** §51: "OpenTelemetry [is] the exporter (a §37 contribution, 0 add observability)." §76.2: "Ever Zero emits OTel spans across two distinct subsystems." Appendix L.4: "Observability → OpenTelemetry — vendor-neutral traces/metrics; AI SDK and Nitro both emit OTel." Constitution P8/P9: the exporter is swappable behind an interface, selected by token, never hard-wired (NFR-007, FR-020). The render pipeline contributes structural spans; the `AgentProvider` (AI SDK + Gateway) contributes the `agent.generate` subtree "natively" (§76.2).

**[NEEDS CLARIFICATION: baseline telemetry without a provider]** — What minimum telemetry, if any, must still be emitted when no external observability provider is configured? *Proposed default:* in-process span recording sufficient for `0 replay` and the four operator signals (tier mix, cache hit-rate, per-route faithfulness, cost/route) is always available from the provenance keys already computed (§15.2); only *export* to an external backend requires a configured provider. (FR-020, FR-021, edge case.)

**Alternatives considered.** Vendor APM hard-wired (Appendix L.4 alternative) — rejected: vendor lock-in, violates P8.

---

## R5 — Provenance keys on every span make the trace a replay recipe

**Decision.** Every span carries the same provenance keys — resolved intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss — so a trace is a replay recipe: pin that triple and the exact response reproduces offline. The render-pipeline structural spans (`route.resolve`, `cache.lookup`, `ground.snapshot`, `project`, `eval.sample`, `cache.write`) and the `agent.generate` subtree (tokens, provider, fallback hops, cost) are correlated in one trace.

**Rationale.** §76.2: "Every span carries the same provenance keys §15.2 records — data/model/kit versions, seed, tier — so a trace is a replay recipe: pin that triple and you reproduce the exact response offline (§76.5's rollback rests on the same keys)." §51 operability invariant: "Non-determinism is acceptable only because every response is explainable, replayable, and reversible after the fact." (FR-018/019, NFR-005.) The trace example at §76.2 (`eval.sample faithfulness=0.97 a11y=pass`) shows the render harness's own sampled result riding the same trace.

**Alternatives considered.** Separate trace IDs for render vs agent — rejected: §76.2's whole point is one trace so "why was this request slow/expensive/wrong?" is *one query, not a correlation exercise across two tools.*

---

## R6 — Corpus ownership & location split

**Decision.** The render-eval corpus (golden snapshots + rubrics) lives in the **site's data repo** under `.ever/evals/` and is **owned by the site** (FR-001). The trajectory task corpus + sandbox fixtures live in the **framework monorepo** under `apps/e2e/tasks/` + `apps/e2e/fixtures/` and are **owned by the framework** (FR-016). The migration corpus (§24.2) is a framework-run standing suite that feeds the render harness continuously.

**Rationale.** §76.1 "Owner" row: render = "the site (its corpus lives in the data repo)"; trajectory = "the framework (the corpus lives in the monorepo)." §45 `.ever/` layout: "evals/ → golden snapshots + rubrics; the CI gate for every change." §24.2: the migration suite "is not a one-time benchmark but the permanent regression suite." Constitution P1: the eval corpus is *facts about what good output looks like* — data, never code.

---

## R7 — The render harness is the self-improvement gate; trajectory ceilings bound the loop

**Decision.** `@ever-zero/eval` (render quality) is the eval gate the self-improvement loop consults (observe → review → propose → preview → **gate** → promote). The trajectory harness is *not* that gate. Separately, the same trajectory tool-call / file-touch ceilings bound an autonomous `0 loop` run.

**Rationale.** §76.4: "The eval gate is the render-quality harness (§76.1), not the trajectory one. Golden-snapshot diffs are reviewed; faithfulness and policy must not regress; the LLM-judge advises. A regression blocks the PR, not users." And: "an autonomous loop is itself an agent run, so its tool-call budget and file-touch limits are the same ceilings that keep 0 loop from running away." (FR-008/017, NFR-003, P10.) This feature *supplies* the gate; feature 013 *consumes* it.

---

## R8 — As-built: one app + consumed render gate + injected boundary (recorded after implementation)

**Decision.** The shipped MVP lands the trajectory harness **and** the OTel observability hook together in `apps/e2e` (OTel under `src/otel/`), reaches the render-faithfulness gate through an **injected `RenderEvalEntry` seam** rather than a built `@ever-zero/eval`, and surfaces the verbs as a `definePlugin` (`@ever-zero/e2e`) with pure `e2eRun`/`evalRun` functions — deferring oclif/Ink, isomorphic-git, the OTLP SDK, axe-core, and `ai` behind seams.

**Rationale.** (a) The render gate this feature *describes* already exists and is tested in `packages/runtime` (validate/ground) and `packages/plugins/self-building` (the `EvalHarness` gate); building a parallel `@ever-zero/eval` now would fork that logic (NFR-011) — so the boundary is an injected seam (FR-024) and the real `runRenderEval` wiring is a clean later step (G-2). (b) Keeping the package dependency-light (`workspace + yaml + zod`) lets every gate be correct and unit-tested without heavyweight runtime deps (NFR-012); the deferred deps only shape *delivery* surfaces. (c) Co-locating OTel preserves the obs-otel contract shapes so the standalone package is a mechanical extraction (NFR-013). This still honours R1 (two surfaces, one coupling), R2 (authority order, consumed), R4 (no-op observability), and R5 (provenance replay).

**Alternatives considered.** (a) Build `@ever-zero/eval` + `obs-otel` packages up front — deferred (would fork the runtime/self-building gate before a second consumer needs the extraction). (b) Hard-import the render harness at the handoff — rejected: an injected seam keeps the single coupling auditable and the judge/checker vendor swappable (NFR-007, NFR-010).

## Open clarifications carried into the plan

| # | Question | Proposed default | Anchor | As-built resolution |
|---|---|---|---|---|
| Q1 | Exact trajectory **pass-rate threshold** for CLI/console releases. | **≥ 90%** (the doc's worked example, 47/50 = 94% against `gate >= 90%`), as a configurable constant — confirm before ratifying. | §76.1, FR-015 | **RATIFIED** as `DEFAULT_CORPUS_THRESHOLD = 0.9` in `apps/e2e/src/schemas.ts`, overridable via `corpusPassRate(results, threshold|options)` and `--threshold`; out-of-range fails loud, empty corpus rejected (FR-025). |
| Q2 | **Baseline telemetry** when no external provider is configured. | In-process spans + the four operator signals are always derivable from provenance keys; only external *export* needs a provider. | FR-020, R4 | **IMPLEMENTED**: `createOtelObservability()` with no `exporter` is `configured=false`; `record` accumulates nothing, `signals`/`anomalies`/`replayRecipe`/`recordedTraces` never throw. Signals derive from provenance keys already on every span. |
| Q3 | Denial-of-wallet: **enforce vs observe** in this feature. | **Observe/alert only** here (rising Tier-3 share, cost-per-route); enforcement is §76.5/Appendix F (separate feature). | §76.5, FR-022/023 | **HELD as observe-only**: `detectAnomalies` fires a `tier3-spike` alert; `costPerRoute` surfaces high bands as a *signal*, not a failure. No enforcement middleware here. |
| Q4 | **Per-case trajectory variance** / retry policy. | Pass/fail against ceilings + corpus pass-rate, *not* exact-match; allow N pinned-seed retries before counting a case failed — confirm N. | §76.1 edge case, FR-015 | **PARTIAL**: pass/fail is against ceilings + corpus pass-rate (`corpus.ts`), and `--seed`/`recordAgentRun({seed})` pins the agent where supported. An explicit N-retry policy is **not yet implemented** (see Known gap G-4). |
| Q5 | **Milestone mapping** — must this feature deliver M1, M5 *and* M2? | Render quality gates M1/M5; trajectory gates M2 (§76.1). Confirm whether all three land in this feature or a subset. | §76.1, §44 | **OPEN (governance)**: the as-built MVP delivers the trajectory harness (M2) + observability; the standalone render harness (M1/M5) is consumed from runtime/self-building pending the M2 `@ever-zero/eval` extraction. |

---

## Known gaps / follow-ups (recorded during the docs↔code alignment pass — code NOT changed)

This pass is docs-only; the items below are real code-vs-spec deltas observed while aligning the spec. They are recorded here as follow-ups, not fixed in this pass.

- **G-1 — FR-017 not realized in code.** The same `TrajectoryBudget` tool-call/file-touch ceilings are **not yet applied** to autonomous `0 loop` runs. `packages/plugins/self-building` bounds the loop via faithfulness bars (`gate/autonomy.ts`) and review mode only; there is no trajectory-budget ceiling on a loop turn. (Spec FR-017 / tasks T057.) *Follow-up: wire `TrajectoryBudget` into the self-building loop-stage runner once the kernel exposes a typed loop-stage point.*
- **G-2 — render harness `@ever-zero/eval` not extracted (M2).** The single authority-ordered render surface (deterministic gate > faithfulness > golden diff > advisory judge) is **not a standalone package**. The deterministic gate + per-claim faithfulness ship in `packages/runtime/src/pipeline/validate.ts`+`ground.ts`; the proposal-level gate ships in `packages/plugins/self-building/src/gate/`. `apps/e2e` reaches the render harness via the injected `RenderEvalEntry` seam (`handoff.ts`); `ever eval` returns the injected verdict (TODO M2). Golden-diff + advisory LLM-judge as one combined `RenderEvalResult` are **not yet implemented end-to-end** — the contract (`contracts/render-eval.contract.ts`) is the target. *Follow-up: extract `@ever-zero/eval` and wire `runRenderEval` at the CLI seam and the handoff.*
- **G-3 — agent-recorder actuals partially stubbed (M5).** `recordAgentRun` records real `turns`/`errors`/`wallMs` from the `AgentProvider.stream` seam but **stubs `toolCalls`/`filesTouched` to zero** pending adapter tool-loop instrumentation + sandbox-fs-diff. Budget gating is correct against the recorded actuals; the toolCalls/files dimensions are therefore not yet meaningfully exercised by a live agent. *Follow-up: expose a trajectory trace from an `AgentProvider` adapter and a sandbox fs-diff.*
- **G-4 — explicit per-case retry policy (Q4).** Variance is tolerated by the corpus pass-rate gate and `--seed`, but no N-retry-before-fail policy is implemented. *Follow-up: ratify N and add it to the runner/corpus.*
- **G-5 — observability packaging (NFR-013).** The OTel contribution lives in `apps/e2e/src/otel/` rather than a standalone `packages/plugins/obs-otel`; the OTLP exporter SDK behind `SpanExporter` is deferred (TODO M7). *Follow-up: mechanical extraction once a second consumer needs it.*
- **G-6 — CI workflow not committed.** `.github/workflows/eval.yml` (tasks T058) is not on disk; the exit-code contract it depends on is implemented and tested. *Follow-up: add the workflow.*
- **G-7 — package name.** The shipped manifest `name` is `e2e` (the `definePlugin` name is `@ever-zero/e2e`). Docs refer to `@ever-zero/e2e` for the plugin/concept; the workspace folder is `apps/e2e`. *Follow-up (optional): rename the manifest to `@ever-zero/e2e` if a published artifact is wanted.*
