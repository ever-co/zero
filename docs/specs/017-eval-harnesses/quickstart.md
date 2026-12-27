# Quickstart: Two eval harnesses + observability (`017-eval-harnesses`)

How an Ever Zero developer exercises and verifies this feature once built. Each step maps to spec acceptance scenarios (AS-1..13) and functional requirements. Prereqs: Node ≥ 24, the `ever` monorepo built (`pnpm -w build`), a fixture data repo, and a model reachable through `AgentProvider` (AI SDK 6 + Gateway, Appendix L.2).

> **As-built note (read first).** The `ever eval` / `ever e2e run` / `0 …` oclif commands below are the **target** surface. The command **shells** (`runTrajectoryCommand`/`runEvalCommand`) now do the real argv → runner → render → exit wiring (creds-free, behind an injectable `CommandIo`); only the oclif `Command` registration + the Ink TTY chrome remain. What ships today in `apps/e2e` is the equivalent **pure-function + Vitest** surface, exercisable now:
> - Build only `apps/e2e` (`pnpm --filter e2e build`); `@ever-zero/eval` and `@ever-zero/plugin-obs-otel` are **not yet separate packages** (the render gate is consumed from `packages/runtime`+`packages/plugins/self-building`; OTel lives in `apps/e2e/src/otel/`).
> - Run the suite that demonstrates AS-6..12: `pnpm --filter e2e test` (`trajectory.test.ts`, `cli-handoff.test.ts`, `cli-commands.test.ts`, `sandbox-tasks.test.ts`, `observability.test.ts`, `plugin-otel.test.ts`, `harness-improvements.test.ts`).
> - In code, call `e2eRun(flags, { agent, renderEval })` / `evalRun(flags, entry)` (`apps/e2e/src/cli.ts`) for the exit-code contract; `createOtelObservability(opts)` (`apps/e2e/src/otel/`) for traces/signals/anomalies; `createE2ePlugin(opts)` for the kernel plugin.
> Each step below shows the target CLI command **and** the shipped equivalent.

---

## 0. Build the three areas

```bash
# Target (post-extraction):
pnpm --filter @ever-zero/eval build           # packages/eval — render-faithfulness harness  (TODO M2)
pnpm --filter @ever-zero/e2e build            # apps/e2e      — CLI-trajectory harness
pnpm --filter @ever-zero/plugin-obs-otel build # packages/plugins/obs-otel — observability   (TODO extraction)

# As-built today (one app holds the trajectory harness + the OTel contribution):
pnpm --filter e2e build                  # apps/e2e (manifest name "e2e"); tsc → dist
pnpm --filter e2e test                   # the Vitest suite that demonstrates AS-6..12
```

---

## 1. Render-faithfulness harness — the four layers in authority order (AS-1..5)

> **As-built:** the standalone four-layer `@ever-zero/eval` surface below is the **M2 target** (G-2). Today the deterministic gate + per-claim faithfulness ship in `packages/runtime/src/pipeline/validate.ts`+`ground.ts` and the proposal-level gate in `packages/plugins/self-building/src/gate/`; `apps/e2e`'s `evalRun(flags, entry)` (`cli.ts`) implements the `--gate` exit-code contract over the injected `RenderEvalEntry` (the judge never flips the exit code — verified by `cli-handoff.test.ts` "evalRun").

Run the render corpus from a fixture site's `.ever/evals/`:

```bash
ever eval --corpus ./fixtures/acme-careers/.ever/evals
```

**Verify (AS-1):** the run reports, per case, a **faithfulness score** (each claim checked against the snapshot it cites), a **golden-snapshot diff**, a **binary schema/policy/a11y pass-or-fail**, and an **advisory judge** rubric score.

**Verify the hard gate wins (AS-2):** point at a fixture whose plan violates the kit schema / fails axe / trips a brand rule:
```bash
ever eval --corpus ./fixtures/bad-plan/.ever/evals --gate ; echo "exit=$?"
# expect: gate FAIL, exit=1 — regardless of the judge score
```

**Verify the judge is advisory (AS-3):** a fixture where the judge scores low but all deterministic checks pass exits `0`; one where the judge scores high but a deterministic check fails exits `1`. The judge **never** flips the exit code (`gate-authority.test.ts`).

**Verify per-route faithfulness (AS-5):**
```bash
ever eval --corpus … --route /contact
# expect: a single low-faithfulness route is visible (p50 + per-route min), not hidden in an aggregate
```

**Verify CI gating (AS-4):** change data/model/kit/plugin in the fixture and run `ever eval --gate`; a faithfulness/policy regression (or a golden diff reviewed as a regression) exits non-zero → **blocks promotion**, never users.

---

## 2. CLI-trajectory harness — grading the agent, not the page (AS-6..9)

> **As-built:** this surface is **shipped and tested**. The `ever e2e run` verb is the M4 oclif shell; today call the pure `e2eRun(...)` (`apps/e2e/src/cli.ts`) — it opens a real ephemeral sandbox, records actuals, hands off once, and returns `{exitCode, result}`. `cli-handoff.test.ts` + `trajectory.test.ts` + `sandbox-tasks.test.ts` demonstrate AS-6..9 now.

Run the worked-example task in an ephemeral sandbox:

```bash
# Target (M4 oclif verb):
ever e2e run apps/e2e/tasks/add-contact-form.yaml

# As-built equivalent (pure function — drop into a script or test):
#   import { e2eRun } from "e2e";  // apps/e2e barrel
#   const outcome = await e2eRun({ taskFile: "apps/e2e/tasks/add-contact-form.yaml" },
#                                { agent /* AgentProvider */, renderEval /* RenderEvalEntry */ });
#   // outcome.exitCode === 0 iff budget passes AND render-eval passes (PASS_REQUIRES_BOTH)
```

**Verify (AS-6):** output records actual **tool-call count, files touched, turns, errors, wall-clock**, each against its declared ceiling (`tool_calls<=12 files_touched<=4 turns<=6 wall<=90s`), as pass/fail.

**Verify the artifact-boundary handoff (AS-7):** the run ends with a `render-eval PASS|FAIL` line — the produced repo is handed once to `@ever-zero/eval` for faithfulness + a11y. Confirm the two harnesses meet **exactly once** (`handoff.ts` is the only coupling).

**Verify the budget gate beats a good page (AS-9):** run a task fixture where the agent loops / over-edits / thrashes a file; the run **fails on its budget ceilings even though the final page would pass render-eval** (`trajectory.test.ts`).

**Verify the corpus pass-rate gate (AS-8):**
```bash
ever e2e run --corpus --threshold 0.90 ; echo "exit=$?"
# expect: VERDICT against corpus rate (doc example 47/50 = 94% >= 90% → exit=0)
```

**Verify sandbox isolation (NFR-006):** confirm the runner used `fixture://…`, disposed the sandbox, and never touched a production repo/DB (no production credentials are granted to the runner).

---

## 3. Observability — one correlated trace + operator signals (AS-10..12)

> **As-built:** the contribution is **shipped** in `apps/e2e/src/otel/` and surfaced by the `@ever-zero/e2e` plugin's `ObservabilityPoint` sink. The `0 add observability` / `ever trace last` / `ever replay` / `ever obs …` verbs are the M4/M7 target; today use `createOtelObservability(opts)` directly (`record`, `signals`, `anomalies`, `replayRecipe`, `recordedTraces`) — `observability.test.ts` + `plugin-otel.test.ts` demonstrate AS-10..12. The in-path Nitro/AI-SDK span emission + OTLP export are `TODO(M7)`.

Enable the OTel contribution and serve a request that misses cache:

```bash
# Target (M4/M7):
0 add observability                      # registers @ever-zero/plugin-obs-otel (swappable, §37)
curl -s http://localhost:3000/careers/staff-engineer >/dev/null
ever trace last                          # render the most recent GenerationTrace

# As-built equivalent (in code):
#   import { createOtelObservability } from "e2e";            // or "e2e/otel"
#   const obs = createOtelObservability({ exporter });        // no exporter ⇒ no-op (FR-020)
#   obs.record(trace);                                        // accumulate a GenerationTrace
#   obs.recordedTraces();                                     // inspect what was recorded
```

**Verify correlation (AS-10):** one trace spans the structural render-pipeline spans (`route.resolve`, `cache.lookup`, `ground.snapshot`, `project`, `eval.sample`, `cache.write`) **and** the `agent.generate` subtree (token counts, provider, fallback hops, cost) — so "why slow / expensive / wrong?" is one query.

**Verify provenance / replay (AS-11):** every span carries the provenance keys (intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss). Pin that triple and replay offline:
```bash
ever replay --from-trace <traceId>       # target (M4): reproduces the exact response (NFR-005; feature-013 rollback uses same keys)
# As-built: obs.replayRecipe(trace) → ProvenanceKeys (the triple); throws on a span-less trace.
```

**Verify operator signals + anomalies (AS-12):**
```bash
ever obs signals     # target (M4): tier mix, cache hit-rate, per-route faithfulness, cost per route (descending)
ever obs anomalies   # target (M4): alerts on Tier-3 spikes, eval-score drops, injection-pattern matches
# As-built: obs.signals(perRouteFaithfulness?) → OperatorSignals; detectAnomalies(signals, baseline?) → AnomalyAlert[].
```

**Verify graceful absence (FR-020):** with no exporter configured, the same requests still serve and both harnesses still run — the contribution is a no-op, nothing throws.

---

## 4. Self-improvement integration (AS-13)

With feature 013 present, trigger a loop proposal and confirm its eval gate is the **render-quality** harness, not the trajectory one:
```bash
0 loop --once          # observe → review → propose → preview → GATE → promote
# expect: the GATE step calls `ever eval --gate`; a regression blocks the PR, not users (FR-008)
# expect: the loop's own agent run is bounded by the same trajectory tool-call/file-touch ceilings (FR-017)
```
> **As-built:** FR-008 holds — `packages/plugins/self-building/src/gate/gate.ts` (`gateProposal` over the render-quality `EvalHarness`, NOT the trajectory harness) is the loop's admit/reject gate; a below-bar proposal degrades to a logged content gap (never a thin shipped page). **FR-017 is NOT yet realized** (Known gap G-1): the loop is bounded by faithfulness bars + reviewed-PR default (`gate/autonomy.ts`), not by a `TrajectoryBudget` tool-call/file-touch ceiling. The `0 loop` verb itself is the M4 shell.

---

## Done-when checklist (maps to plan Progress gates)

> `[x]` shipped & tested today; `[~]` partial (seam present, real wiring is a `TODO(Mn)`); `[ ]` not yet on disk. See plan.md *Progress*.

- [~] `ever eval` reports gate (binary) > faithfulness (per-route) > golden (informative) > judge (advisory), in that order; judge never flips the exit code. *(G3 — `evalRun` enforces the judge-never-flips exit-code contract; the four-layer surface is the M2 `@ever-zero/eval`; gate+faithfulness ship in runtime/self-building.)*
- [~] `ever eval --gate` blocks promotion on a faithfulness/policy regression; the loop consumes it as its gate. *(G4 — self-building consumes the render-quality gate as its loop gate; `ever eval --gate` over a committed CI workflow is TODO T058.)*
- [x] `ever e2e run` measures actuals vs ceilings, hands off once to render-eval, and `--corpus` gates on pass-rate. *(G5 — via `e2eRun`; oclif shell is M4.)*
- [ ] `0 loop` is bounded by the same trajectory ceilings. *(G6 — FR-017 not yet realized; Known gap G-1.)*
- [x] One correlated OTel trace carries provenance keys as a replay recipe; operator signals + anomaly alerts present; no-op when unconfigured. *(G7 — OTLP export is M7.)*
- [~] AS-1..13 demonstrated. *(G8 — AS-6..12 demonstrated by the `apps/e2e` suite; AS-1..5 + AS-13 await M2/M4.)*
