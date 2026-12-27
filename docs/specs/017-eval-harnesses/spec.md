# Feature Specification: Two eval harnesses + observability

**Feature Key**: `017-eval-harnesses` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §9.1 "Evaluating and trusting a generative site" / "Two things to evaluate, two harnesses"; §15.2 "Operability / provenance"; §51 "Operability invariant" + observability/eval-CI-gate table; §76 "Evaluating, observing & operating Ever Zero" — §76.1 "Two eval surfaces, two harnesses, two owners", §76.2 "Observability", §76.3 "Cost per route"; §24.2 "Migration as the benchmark (and the e2e test)"; Appendix L.2 "AI layer". Constitution Principles 3, 5, 6, 8, 9, 10, 11, 12.

## Summary

Ever Zero generates web responses with a model, so quality cannot be asserted against a fixed DOM — the generator itself must be continuously evaluated. This feature establishes the two deliberately-separate evaluation surfaces named in the design (§9.1, §76.1): a **render-faithfulness harness** that scores whether what reaches a client is valid, grounded, on-brand, and accessible (LLM-judge plus deterministic checks, gating the self-improvement loop), and a **CLI-trajectory harness** that scores how the `0` agent behaves — tool-call counts, files touched, turns, errors — against per-task budgets in a sandbox with a pass-rate gate (CI-gated, living in `apps/e2e`). Alongside both, it establishes **OpenTelemetry observability** so every generation and every agent run is explained, replayable, and operable after the fact. The throughline is one operability promise: a bad render is a revert, not an outage.

## User Scenarios & Testing

### Primary user story

As an Ever Zero framework maintainer and as a site operator, I need to know three things at any moment about a generated, self-improving site — *is the output good?* (evaluation), *what is it doing right now?* (observability), and *can I undo it?* (operation) — so that I can let a model produce production output without losing the ability to gate regressions, diagnose a slow/expensive/wrong request, and roll back safely. The render-faithfulness harness answers "is the page good"; the CLI-trajectory harness answers "did the agent behave"; OpenTelemetry observability answers "what happened and why". The two eval surfaces must stay separate — collapsing them into one "AI eval" produces a harness that is slow, flaky, and gates the wrong thing.

### Acceptance Scenarios

1. **Given** a render-quality eval corpus of `(intent, data-version, kit, seed) → projection` cases in the site's `.ever/evals/`, **When** the render-faithfulness harness runs a case, **Then** it produces a faithfulness score (each claim checked against the grounding snapshot it cites), a golden-snapshot diff, a binary schema/policy/accessibility pass-or-fail, and an advisory LLM-judge rubric score for tone/completeness/faithfulness.

2. **Given** a generation whose plan violates the kit schema, fails the accessibility check, or trips a brand/voice policy rule, **When** the render-faithfulness harness evaluates it, **Then** the deterministic schema+policy+a11y layer fails as a hard gate (binary, never a score) and that generation does not pass — regardless of the LLM-judge score.

3. **Given** an LLM-judge rubric score for a generation, **When** release or promotion decisions are made, **Then** the judge score is treated as advisory only — it trends in dashboards and contributes to promotion decisions but never unilaterally blocks or passes anything that ships.

4. **Given** a change to data, model, kit, or a plugin, **When** CI runs, **Then** the render-quality golden eval cases run and a regression (faithfulness or policy regressing, or a golden diff judged a regression in review) blocks promotion — it must never block end users.

5. **Given** faithfulness is computed across the corpus, **When** results are reported, **Then** faithfulness is reported **per route** (not just as a single aggregate) so the self-improvement loop can target effort and an operator can watch a single low-faithfulness route.

6. **Given** a scripted CLI task (e.g. "add a contact form to /contact, wired to the email tool") with a declared per-task budget of tool-call, files-touched, turns, and wall-clock ceilings, **When** the CLI-trajectory harness runs the task in an ephemeral sandboxed data repo, **Then** it records the actual tool-call count, files touched, turn count, error count, and wall-clock time, and reports each against its ceiling as pass or fail.

7. **Given** a trajectory case has produced its repo diff, **When** the case completes, **Then** the harness hands the produced repo to the render-faithfulness harness so the resulting page is also checked for faithfulness and accessibility — the two surfaces meet exactly once, at the artifact boundary, while remaining separate gates with separate budgets. *(As-built: the boundary is the injected `RenderEvalEntry.evaluateSandbox({cwd,fixture})` seam in `handoff.ts`, called exactly once per case; only `{pass}` crosses back — FR-024. The SHIPPED `0 e2e run` / `--corpus` gate now defaults this entry to the REAL `@ever-zero/eval` adapter `makeRenderEvalEntry()` — `cli.ts` `resolveRenderEvalEntry` — so a budget-passing but unfaithful produced page fails the corpus gate; `alwaysPassEntry` remains only for `--keep-sandbox` dry runs and the seam unit tests.)*

8. **Given** the trajectory task corpus runs in CI, **When** the corpus pass-rate is computed, **Then** the trajectory gate blocks a CLI/console release if pass-rate falls below the declared threshold (the design's worked example shows 47/50 = 94% against a ≥90% gate).

9. **Given** an agent over-edits, loops, thrashes a file and reverts its own work, or calls ten tools where two would do, **When** the trajectory harness evaluates the run, **Then** the run fails on its budget ceilings even if the final page would pass render-quality eval — because trajectory failures are invisible to the render harness.

10. **Given** a request is served end-to-end, **When** observability is enabled, **Then** Ever Zero emits an OpenTelemetry trace spanning the structural render-pipeline spans (route resolve, cache lookup, ground/snapshot, project, eval sample, cache write) and the `agent.generate` subtree (token counts, provider, fallback hops, cost), correlated in one trace so "why was this request slow / expensive / wrong?" is a single query.

11. **Given** every generation trace, **When** a span is recorded, **Then** it carries the same provenance keys (resolved intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss) such that the trace is a replay recipe — pinning that triple reproduces the exact response offline.

12. **Given** an operator is watching live, **When** they read the dashboard, **Then** they can see at least tier mix, cache hit-rate, per-route faithfulness, and cost per route, and anomaly detection alerts on spikes in Tier-3 rate, eval-score drops, or injection-pattern matches before users are affected.

13. **Given** the self-improvement loop proposes a change, **When** its eval gate runs, **Then** the gate is the **render-quality** harness (golden diffs reviewed, faithfulness/policy must not regress, judge advises) — not the trajectory harness — and a regression blocks the proposal's pull request, not users.

### Edge Cases

- A golden-snapshot diff appears but the reviewer judges it an improvement, not a regression — golden diffs are informative, not automatically blocking; a human/agent reviewer decides.
- The LLM-judge (itself a model) scores low while deterministic checks all pass, or scores high while a deterministic check fails — the deterministic hard gate always wins; the judge never overrides it in either direction.
- An autonomous self-improvement run is itself an agent run — its tool-call and file-touch budgets must be subject to the same trajectory ceilings that bound `0 loop`, so a runaway loop is caught.
- A trajectory task passes all budget ceilings but the page it produces fails render-faithfulness at the handoff — the case must not pass overall.
- A route sits persistently in a high cost-per-route band — this is a signal (traffic too long-tailed to cache), not a harness failure; the harness/observability must surface it without flagging it as a defect.
- Observability provider is not configured — per the modular/optional posture, observability is a swappable contribution and its absence must not break the render path or the harnesses. [NEEDS CLARIFICATION: minimum baseline telemetry that must be present even when no external observability provider is configured.]
- Denial-of-wallet: an adversary forces repeated expensive Tier-3 synthesis — budgets/anomaly detection must surface the rising Tier-3 share. [NEEDS CLARIFICATION: whether enforcement of denial-of-wallet budgets is in scope for this feature or only its observability/alerting.]
- A trajectory case is non-deterministic across runs (agent variance) — pass/fail must be defined against the budget ceilings and corpus pass-rate, not against an exact-match trajectory. [NEEDS CLARIFICATION: whether individual trajectory cases may be flaky and how the corpus pass-rate gate tolerates per-run variance.]

## Requirements

### Functional Requirements

**Render-faithfulness harness**

- **FR-001**: The system MUST provide a render-faithfulness harness whose unit under test is a projection — `(intent, data-version, kit, seed) → HTML/Markdown/JSON` — sourced from the site's render-quality eval corpus in `.ever/evals/` (and the migration corpus per §24.2).
- **FR-002**: The harness MUST compute a **faithfulness** score by verifying each claim in the projection against the grounding snapshot it cites, flagging or stripping unsupported assertions.
- **FR-003**: The harness MUST report faithfulness **per route** so effort can be targeted and a single low-faithfulness route is visible, in addition to any aggregate.
- **FR-004**: The harness MUST evaluate **golden snapshots**: pin `(intent, data-version, seed) → projection` and produce a diff that is reviewed like code. A golden diff MUST be informative (a reviewer decides improvement vs. regression), not automatically blocking.
- **FR-005**: The harness MUST run **deterministic schema + policy + accessibility assertions** as a hard, binary gate — a plan that violates the kit schema, fails the accessibility check, or trips a brand/voice policy rule MUST NOT pass.
- **FR-006**: The harness MUST run an **LLM-as-judge** that scores tone, completeness, and faithfulness against a rubric, and this score MUST be advisory only — it MUST NOT unilaterally block or pass anything that ships; it MAY trend in dashboards and contribute to promotion decisions.
- **FR-007**: The render-quality eval cases MUST run in CI on every change to data, model, kit, or plugin, and a regression MUST block promotion (release / self-improvement merge) while never blocking end users.
- **FR-008**: The render-faithfulness harness MUST be the eval gate consulted by the self-improvement loop (observe → review → propose → preview → gate → promote); the trajectory harness MUST NOT serve as that gate.

**CLI-trajectory harness**

- **FR-009**: The system MUST provide a CLI-trajectory harness, located in the `apps/e2e` app, whose unit under test is a CLI run — `prompt → tool-call sequence → repo diff` — for the `0` agent.
- **FR-010**: Each trajectory case MUST be a scripted task (e.g. "add a contact form", "fix the careers tone") with a declared per-task budget that includes ceilings for tool-call count, files touched, turns, and wall-clock time.
- **FR-011**: The harness MUST execute each task in an **ephemeral, sandboxed data-repo fixture**, isolated from any production environment.
- **FR-012**: The harness MUST record and report, per run, the actual tool-call count, files touched, turn count, error count, and wall-clock time, each evaluated against its declared ceiling.
- **FR-013**: At the end of a trajectory case, the harness MUST hand the produced repo to the render-faithfulness harness so the resulting page is checked for faithfulness and accessibility; the overall case MUST NOT pass if that render check fails.
- **FR-014**: The two harnesses MUST remain separate gates with separate budgets — they meet exactly once, at the artifact boundary (FR-013), and MUST NOT be collapsed into a single combined eval.
- **FR-015**: The harness MUST compute a **corpus pass-rate** over the task corpus and gate CLI/console releases on that pass-rate meeting a declared threshold (design example: ≥90%). [NEEDS CLARIFICATION: the exact pass-rate threshold to enforce — the doc shows 90% as a worked example, not a ratified constant.]
- **FR-016**: The trajectory harness MUST run as a CI gate for CLI/console releases and MUST be owned by the framework (its corpus lives in the framework monorepo, not the site's data repo).
- **FR-017**: The system MUST apply the same trajectory tool-call and file-touch ceilings to autonomous self-improvement / `0 loop` runs so a runaway agent is caught by the same limits. [As-built: SHIPPED — `SelfBuildingPipeline.runSynthesis` halts on a configured `loopBudget` ceiling through the shared budget evaluator in `packages/plugins/self-building/src/gate/loop-budget.ts`; traced via `onLoopHalt`, default-permissive when unset. Covered by `test/loop-budget-halt.test.ts`.]

**Observability**

- **FR-018**: The system MUST emit OpenTelemetry traces for served requests, spanning the render-pipeline structural spans (at least route resolve, cache lookup, ground/snapshot, project, eval sample, cache write) and the `agent.generate` subtree (token counts, provider, fallback hops, cost), correlated within a single trace.
- **FR-019**: Every span MUST carry the provenance keys (resolved intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss) such that a trace is a replay recipe — pinning the triple reproduces the exact response offline.
- **FR-020**: Observability MUST be delivered as a swappable observability contribution (the `otel` provider auto-instrumentation), runnable alongside other observability contributions, and its absence MUST NOT break the render path or the harnesses.
- **FR-021**: The system MUST surface, to an operator, at least: tier mix (share at Tier 0/1 vs 2 vs 3), cache hit-rate, per-route faithfulness, and cost per route.
- **FR-022**: The system MUST support anomaly detection that alerts on spikes in Tier-3 rate, eval-score drops, or injection-pattern matches before users are affected.
- **FR-023**: Cost per route MUST be an operational object — every trace carries route and cost so cost-per-route can be read as a live grouping (descending), directing promotion/prebake/review attention.

**Additive seams documented from the shipped implementation** (new IDs; nothing above changed)

> These requirements record capabilities the shipped `apps/e2e` MVP added on top of FR-001..023 while keeping every existing behavior. They are additive (new optional params, configurable constants/defaults, helper exports, fail-closed defaults) and trace to the as-built code; see plan.md *As-built reconciliation*.

- **FR-024**: The artifact-boundary handoff MUST be reachable through an **injected `RenderEvalEntry` seam** (`evaluateSandbox({cwd, fixture}) → {pass}`) rather than a hard import, and MUST narrow the crossing verdict to **exactly `{pass}`** so no other render-quality field can leak across the single coupling (NFR-010). The system MUST ship two reference entries: a pass-through (`alwaysPassEntry`, dry-run default) and a **fail-closed** (`alwaysFailEntry`) so a forgotten real-eval injection fails the gate loudly rather than passing silently.
- **FR-025**: The corpus pass-rate threshold MUST be a **ratified, configurable constant** (`DEFAULT_CORPUS_THRESHOLD = 0.90`, resolving the FR-015 clarification), overridable per-call (positional `threshold` OR an options object) and via `--threshold`. An out-of-range threshold MUST fail loudly (RangeError in `[0,1]`) and an empty corpus MUST be rejected (the gate is undefined for zero results).
- **FR-026**: The corpus gate MUST accept an optional **custom pass predicate** (`isPass`) so a caller can gate on a stricter/looser definition than the default `PASS_REQUIRES_BOTH` verdict without re-rolling the corpus, while the default predicate preserves existing behavior.
- **FR-027**: The budget gate MUST be derived from a **single dimension table** (`BUDGET_DIMENSIONS`) and MUST expose additive reporting helpers — `failedDimensions` (the blown ceilings in canonical order) and `explainBudget` (a one-line human explanation) — such that `budgetPass(b) === (failedDimensions(b).length === 0)`. The `add-contact-form` §76.1 ceilings MUST be exported once as `WORKED_EXAMPLE_BUDGET`, and the overall pass rule exported once as `overallPass({budgetPass, renderEval})`.
- **FR-028**: The ephemeral sandbox MUST support opt-in hardening knobs that default to current behavior: a `requireFixture` flag that throws on a missing fixture instead of seeding an empty tree, a configurable temp-dir `prefix`, a `withSandbox` scope that always disposes (surfacing the callback error over any dispose error), and a `fixtureName` guard that rejects a non-`fixture://` scheme **and** an empty fixture name (NFR-006).
- **FR-029**: The task-corpus loader MUST validate each task against `TrajectoryTask` **at load** (a malformed budget or non-`fixture://` sandbox is rejected before any run, with an error naming the offending file and preserving the cause), MUST enumerate tasks in a **stable sorted order** for reproducibility, MUST expose `listTaskFiles` (enumerate without parsing), and MUST support optional **recursive** corpus loading into subdirectories (flat by default).
- **FR-030**: The agent recorder (`recordAgentRun`) MUST drive the real injected `AgentProvider.stream` seam, count one turn per terminal `final` delta, record a stream rejection as an **error (not a throw)**, and forward `seed`/`signal` as `GenOpts` **only when pinned** (so the no-arg path is byte-identical to before). [As-built note: `toolCalls` is counted from real `{ kind: "tool-call" }` stream deltas and `filesTouched` from a REAL sandbox diff when a `sandbox` is supplied; the no-sandbox path yields `filesTouched: []` by design (no filesystem to diff) — the backward-compatible default, not a stub.]
- **FR-031**: The observability contribution MUST expose additive operability surfaces that never break the no-op posture: `correlationIssues` (the specific reasons a trace fails the correlation invariant, so `isCorrelated(t) === (correlationIssues(t).length === 0)`), a `COST_BANDS` table driving `costBand` (Table-7, §76.3), a **configurable injection-hit floor** (default 1 = "any hit", clamped to ≥1 so a zero/negative floor never alerts on no evidence), a defensive-copy `recordedTraces()` snapshot (always `[]` when unconfigured), and `provenanceAttributes` with optional `prefix`/`paramSeparator` overrides.

### Non-Functional Requirements & Constraints

- **NFR-001 (Determinism — Constitution P3)**: Golden snapshots are only meaningful because constrained decoding makes a projection reproducible for a fixed `(intent, data-version, seed)`. The harness MUST treat golden cases as pinnable and reproducible; it MUST NOT depend on probabilistic output for a fixed input triple.
- **NFR-002 (Grounding — Constitution P5)**: Faithfulness is the load-bearing quality signal because it maps to the existential risk of a confidently-wrong claim. The harness MUST verify claims against grounding/provenance, never accept a raw model assertion as fact.
- **NFR-003 (Eval-gated, reversible self-improvement — Constitution P10)**: Every self-improvement change MUST pass golden-snapshot evals and safety invariants before it lands; a regression blocks the PR, not users; improvement MUST NEVER override the determinism or safety layer.
- **NFR-004 (No iframes; preview is a link — Constitution P6)**: Where the eval/operate flow surfaces a proposed render for human review, it MUST be a link to a preview environment, never an iframe.
- **NFR-005 (Operability invariant — §51/§76)**: Non-determinism is acceptable only because every response is explainable, replayable, and reversible; the observability surface MUST make every generation replayable from its recorded provenance.
- **NFR-006 (Sandbox isolation — §76.1)**: Trajectory runs MUST execute in an ephemeral sandbox and MUST NOT reach a production database or production data repo. (Aligns with P4: builds reproducible from the repo alone.)
- **NFR-007 (Swappable substrate — Constitution P8/P9)**: The observability exporter, the LLM-judge model, and the agent provider are all swappable behind provider/contribution interfaces, selected by token; no vendor may be hard-wired into the harnesses' core. The judge and faithfulness checker MUST work without assuming a specific model vendor.
- **NFR-008 (TypeScript-first — Constitution P12)**: Both harnesses and the observability layer MUST ship as part of the single TypeScript MVP runtime; Python/Rust are deferred and out of scope.
- **NFR-009 (Stable, crawlable surfaces — Constitution P11)**: Accessibility and structured-data/indexability checks are part of the render-quality hard gate and MUST be enforceable by the harness.
- **NFR-010 (Separation of concerns)**: The two surfaces have different inputs, cadences, gates, and owners and MUST stay separate to avoid a slow, flaky harness that gates the wrong thing.

> **Additive constraints documented from the shipped implementation** (new IDs; nothing above changed)

- **NFR-011 (Consume, don't duplicate, the render gate)**: The render-faithfulness gate that this feature *describes* MUST be **consumed** from where it already lives — the deterministic schema gate + per-claim faithfulness (omit-or-defer) in `packages/runtime/src/pipeline/validate.ts`+`ground.ts`, and the proposal-level faithfulness/policy/a11y/link-integrity gate in `packages/plugins/self-building/src/gate/` (the `EvalHarness` seam) — and MUST NOT be re-implemented in a way that forks those gates. A future standalone `@ever-zero/eval` extraction MUST preserve this consumed-seam contract.
- **NFR-012 (Source-first, dependency-light MVP)**: Both harnesses' correctness MUST be expressible and testable as **pure TypeScript** over the foundation seams (`AgentProvider`, the typed kernel tokens/points, the fixture fs) without taking on heavyweight runtime deps. Vendor/SDK deps that only shape the *delivery* surface — `oclif`/`ink` (CLI shells, `TODO(M4)`), `isomorphic-git` (sandbox clone path, `TODO(M5)`), the `@opentelemetry/*` OTLP exporter SDK (`TODO(M7)`), `axe-core`, `ai` — MAY be deferred behind seams so their absence never blocks a correct, tested gate. The shipped package therefore depends only on workspace packages + `yaml` + `zod`.
- **NFR-013 (Observability co-located, extraction-ready)**: The OpenTelemetry contribution MAY ship co-located inside `apps/e2e/src/otel/` (surfaced via the `@ever-zero/e2e` plugin's `ObservabilityPoint` sink) provided it preserves the standalone `obs-otel` contract shapes so a later extraction to `packages/plugins/obs-otel` is mechanical, and provided it remains a no-op when unconfigured (FR-020). The plugin MUST declare no `provides` (the harness consumes seams; it does not win a provider ref).

### Key Entities

- **Render-quality eval corpus** — the set of `(intent, data-version, kit, seed) → expected projection` cases living in the site's `.ever/evals/`; both the regression suite and the training signal for self-improvement. Includes golden snapshots and rubrics.
- **Migration corpus** — a standing corpus of real Next.js / Astro projects auto-migrated and compared page-by-page; the permanent regression suite that exercises all render-quality layers continuously (§24.2).
- **Faithfulness score** — a per-claim, per-route measure of whether projected claims are supported by the grounding snapshot they cite; the load-bearing trust signal.
- **Golden snapshot** — a pinned `(intent, data-version, seed) → projection` whose diff is reviewed like code; informative, not auto-blocking.
- **Deterministic gate (schema + policy + a11y)** — the binary, hard pass/fail layer that runs on every generation in dev and on samples in prod.
- **LLM-judge rubric score** — an advisory model-produced score for tone, completeness, faithfulness; trends and advises, never the sole gate.
- **Trajectory task** — a scripted CLI task with a declared budget (tool-calls, files-touched, turns, wall-clock) and an ephemeral sandbox fixture.
- **Trajectory result** — the recorded tool-call count, files touched, turns, errors, wall-clock, plus the render-eval handoff verdict and an overall pass/fail.
- **Corpus pass-rate gate** — the aggregate pass-rate over the trajectory task corpus that blocks a CLI/console release below a declared threshold.
- **Generation trace** — an OpenTelemetry trace of one served request, carrying structural and agent spans plus full provenance keys; a replay recipe.
- **Provenance keys** — resolved intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss — carried on every span.
- **Operator dashboard signals** — tier mix, cache hit-rate, per-route faithfulness, cost per route, plus anomaly alerts.
- **Render-eval entry (`RenderEvalEntry`)** *(as-built)* — the injected artifact-boundary seam (`evaluateSandbox({cwd,fixture}) → {pass}`) the trajectory harness calls once per case; the single coupling, with `alwaysPassEntry` (dry-run) and `alwaysFailEntry` (fail-closed) reference implementations (FR-024).
- **Observability contribution (`createOtelObservability`)** *(as-built)* — the swappable OTel surface (`configured`, `record`, `signals`, `anomalies`, `replayRecipe`, `recordedTraces`) behind a token-selected `SpanExporter`; a no-op when no exporter is wired (FR-020, FR-031).

## Out of Scope

- The mechanics of constrained decoding and the render/projection pipeline themselves (covered by determinism/render specs) — this feature consumes their determinism, it does not build it.
- The full self-improvement loop's propose/preview/promote/rollback machinery (§14, §62) — this feature only supplies the **eval gate** that loop consults and the trajectory ceilings that bound its agent runs.
- A/B tests and canary rollout traffic-splitting logic (§9.1) — engagement-driven promotion is a separate concern; this feature supplies eval scores as one input.
- Enforcement of cost/denial-of-wallet **budgets** in the request path (§25, Appendix F) — this feature covers observing/alerting on tier mix and cost, not the budget-enforcement middleware.
- Authoring or migrating the eval/migration corpora content; choosing the specific judge model or telemetry backend (deferred to plan; providers are swappable).
- Python and Rust runtimes (Constitution P12 — deferred).
- The wider analytics contributions (PostHog, Sentry) beyond the OpenTelemetry exporter required here.

## Review & Acceptance Checklist

- [ ] Both eval surfaces are specified as **separate** harnesses with separate inputs, cadences, gates, and owners.
- [ ] Render-faithfulness harness covers faithfulness (per-route), golden snapshots, deterministic schema/policy/a11y hard gate, and advisory LLM-judge — in that authority order.
- [ ] The LLM-judge is advisory only and never the sole gate on anything that ships.
- [ ] Render evals run in CI on every data/model/kit/plugin change and block promotion, not users.
- [ ] The render-faithfulness harness (not the trajectory harness) is the self-improvement loop's eval gate.
- [ ] CLI-trajectory harness lives in `apps/e2e`, runs scripted tasks in an ephemeral sandbox, and measures tool-calls, files touched, turns, errors, wall-clock against per-task budgets.
- [ ] A trajectory case hands its produced repo to the render harness exactly once, at the artifact boundary.
- [ ] Trajectory gate blocks CLI/console releases on a corpus pass-rate threshold; the framework owns this corpus.
- [ ] Autonomous self-improvement / loop runs are bounded by the same trajectory ceilings.
- [ ] OpenTelemetry traces correlate render-pipeline spans and the agent subtree in one trace, carrying full provenance keys as a replay recipe.
- [ ] Operator surface exposes tier mix, cache hit-rate, per-route faithfulness, cost per route, plus anomaly alerts.
- [ ] Observability is a swappable contribution whose absence does not break the render path or harnesses.
- [ ] All requirements trace to the design anchor; constitution constraints (P3, P5, P6, P8, P9, P10, P11, P12) are reflected as NFRs.
- [ ] No HOW/implementation detail (specific libraries, code, schemas) leaks into requirements; all such detail is deferred to the plan.
- [ ] Every `[NEEDS CLARIFICATION]` is either resolved or explicitly carried into the plan.

## Clarifications

- **[NEEDS CLARIFICATION: trajectory pass-rate threshold]** — The design shows a ≥90% corpus pass-rate as a worked example (47/50 = 94%), not a ratified constant. The exact gate threshold for CLI/console releases needs to be confirmed. (FR-015)
- **[NEEDS CLARIFICATION: baseline telemetry without a provider]** — What minimum telemetry, if any, must be emitted when no external observability provider is configured, given observability is an optional/swappable contribution. (FR-020, Edge Cases)
- **[NEEDS CLARIFICATION: denial-of-wallet enforcement vs. observation]** — Whether enforcing denial-of-wallet budgets is in scope here or only observing/alerting on rising Tier-3 share; the doc places budget enforcement in §25/Appendix F. (Out of Scope, Edge Cases)
- **[NEEDS CLARIFICATION: per-case trajectory variance]** — Whether individual trajectory cases may be flaky across runs (agent non-determinism) and how the corpus pass-rate gate tolerates per-run variance versus requiring deterministic per-case results. (Edge Cases)
- **[NEEDS CLARIFICATION: milestone mapping]** — The design ties render-quality eval to milestones M1/M5 and trajectory eval to M2; confirm whether this feature must deliver against all three milestones or a subset. (§76.1)

## Implementation Status & Known Gaps

> Documents what is on disk today vs. the spec, so acceptance reading stays honest. None of these change a requirement; they record progress and carry the real follow-ups (see also plan.md *As-built reconciliation* and research.md *Known gaps / follow-ups*).

- **Shipped & tested (in `apps/e2e`):** the CLI-trajectory harness end-to-end — budget gate (`budget.ts`), ephemeral sandbox (`sandbox.ts`, NFR-006), runner + `PASS_REQUIRES_BOTH` (`runner.ts`), single-coupling handoff (`handoff.ts`), corpus pass-rate gate (`corpus.ts`, FR-015/016/025), task loader (`tasks.ts`, FR-029), pure CLI exit-code surface (`cli.ts`), the `@ever-zero/e2e` plugin (`plugin.ts`), and the full OpenTelemetry contribution under `src/otel/` (FR-018..023, NFR-005, no-op when unconfigured). The additive seams FR-024..031 / NFR-011..013 are all implemented and covered by `harness-improvements.test.ts`.
- **Consumed, not re-built (render-faithfulness gate):** the deterministic schema gate + per-claim faithfulness (omit-or-defer) ship in `packages/runtime/src/pipeline/validate.ts`+`ground.ts`; the proposal-level faithfulness/policy/a11y/link-integrity gate ships in `packages/plugins/self-building/src/gate/` and **is** the eval gate the self-improvement loop consults (FR-008) — not the trajectory harness. In `apps/e2e` the render harness is reached through the injected `RenderEvalEntry` seam (FR-024).
- **Open gaps (carried as follow-ups, not requirement changes):**
  - **G-1 (FR-017) — RESOLVED:** the same tool-call / file-touch ceilings now bound the autonomous synthesis (`0` loop) run. `packages/plugins/self-building/src/gate/loop-budget.ts` supplies the shared `@ever-zero/core`-style budget evaluator (`evaluateSynthesisLoopBudget` / `failedSynthesisLoopDimensions` / `hasSynthesisLoopCeiling` / `explainSynthesisLoopBudget`), and `SelfBuildingPipeline.runSynthesis` (`pipeline.ts`) HALTS the moment a further iteration would blow a configured `loopBudget` ceiling — a traced stop (`onLoopHalt`), never silent (NFR-004). Default-permissive: no ceiling wired ⇒ uncapped, existing callers unchanged. Covered by `packages/plugins/self-building/test/loop-budget-halt.test.ts`.
  - **G-2 (FR-009/012):** `recordAgentRun` (`apps/e2e/src/runner.ts`) records real `turns`/`errors`/`wallMs` AND counts real `toolCalls` from `{ kind: "tool-call" }` stream deltas; `filesTouched` is populated from a REAL sandbox diff when a `sandbox` is supplied (snapshot-before / diff-after). Residual (by design, not a stub): the no-sandbox call path yields `filesTouched: []` because there is no filesystem to diff, and `toolCalls: 0` only when the run emits no tool-call deltas — the backward-compatible default.
  - **G-3 (M2):** the standalone `@ever-zero/eval` render harness (single authority-ordered surface adding golden-diff + advisory LLM-judge) is **not extracted**; `ever eval` is a seam that returns the injected entry's verdict (TODO M2).
  - **G-4 (M4):** `ever e2e run` / `ever eval` are pure functions + `CommandContribution` stubs; full oclif/Ink Command shells are deferred.
  - **G-5 (M7):** the OTLP exporter SDK behind `SpanExporter` is deferred; the contribution accumulates in-process and is no-op without an exporter.
  - **G-6 — RESOLVED:** `.github/workflows/eval.yml` (CI wiring) is committed and wired; the exit-code contract it relies on is implemented and tested.
  - **G-7 (packaging):** `packages/eval` and `packages/plugins/obs-otel` are **not yet extracted** — both areas currently live inside `apps/e2e` (NFR-011/013).
