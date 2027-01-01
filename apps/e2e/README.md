# @ever-zero/e2e

The **CLI-trajectory eval harness** + the **OpenTelemetry observability hook** for the Ever Zero
framework — feature `017-eval-harnesses` (§76.1 the `ever e2e run` worked example, §76.2 the OTel
trace). End-to-end tests for the framework and the `0` CLI — the migration corpus (§24.2) is the
standing harness from M1 onward. An app (test runner / eval harness), so it lives under `apps/`.

> **Status: pre-alpha.** The pure-function + Vitest surface below is **shipped and tested today**.
> The command shells (`runTrajectoryCommand`/`runEvalCommand`) now do the real argv → runner →
> render → exit wiring (creds-free, behind an injectable IO seam — `cli-commands.test.ts`); only the
> oclif `Command` registration + the Ink TTY chrome for the user-facing `ever e2e run` / `ever eval` /
> `0 add observability` verbs remain as the thin presentation shell — see
> [Roadmap / known gaps](#roadmap--known-gaps). The manifest name is **`e2e`** (so pnpm filters and
> the package import specifier are `e2e`, while the docs/JSDoc refer to it by its scoped name
> `@ever-zero/e2e`).

---

## What this package is

Two eval surfaces meet here **exactly once**, at the artifact boundary (`handoff`):

1. **The trajectory harness** — grades the *agent*, not the page: per-task budget ceilings
   (tool-calls / files-touched / turns / wall-clock), an ephemeral `fixture://…` sandbox, and a
   corpus pass-rate release gate. The trajectory model is
   **implemented in TypeScript** here (nothing is vendored).
2. **The render-faithfulness harness** (`@ever-zero/eval`) — grades the *page*. It is **injected** at the
   boundary (`RenderEvalEntry`), never imported, so `apps/e2e` typechecks without a build edge into
   the eval package and the judge vendor stays swappable. The trajectory side reads back **only**
   `RenderEvalResult.pass` (one call per case, one-directional — NFR-010).

The **OpenTelemetry hook** is a swappable §37 observability contribution that is a **no-op when
unconfigured** (FR-020): one correlated trace (structural render spans + the `agent.generate`
subtree), provenance keys that form a replay recipe (NFR-005), operator signals, and anomaly alerts.

No model/git vendor is hard-wired: the agent under test is reached through the injected
`AgentProvider` seam (NFR-007), and the OTel exporter is selected by token (P8/P9). Plugins install
at runtime; the kernel **loads** this plugin (Principle 9).

---

## Install / build

```bash
pnpm --filter e2e build       # tsc -p tsconfig.json → dist/
pnpm --filter e2e typecheck   # tsc --noEmit
pnpm --filter e2e test        # vitest run — the suite demonstrating AS-6..12 (30 s per test, 60 s per hook: in-process
                              # render-eval cases took over 5 s in a loaded CI pod; spawned-`0` cases set their own)
```

Prereqs: Node ≥ 24, the monorepo built (`pnpm -w build`), and (for a real run) a model reachable
through `AgentProvider` (AI SDK 6 + Gateway, Appendix L.2).

---

## Package layout

```
apps/e2e/
  src/
    index.ts        — the public barrel (re-exports everything below + `VERSION`, default = the plugin)
    schemas.ts      — Zod entities: TrajectoryBudget / Task / Actuals / Result, CorpusPassRate,
                      overallPass(), DEFAULT_CORPUS_THRESHOLD, WORKED_EXAMPLE_BUDGET, PASS_REQUIRES_BOTH
    budget.ts       — per-task budget gate: evaluateBudget / budgetPass / withinBudget /
                      failedDimensions / explainBudget, BUDGET_DIMENSIONS
    sandbox.ts      — ephemeral fixture:// sandbox: openSandbox / withSandbox / fixtureName,
                      FIXTURE_SCHEME, DEFAULT_SANDBOX_PREFIX, OpenSandboxOptions
    runner.ts       — runTrajectory / createTrajectoryHarness / recordAgentRun (+ RunDeps/RunOptions)
    handoff.ts      — the single coupling: makeHandoff, alwaysPassEntry, alwaysFailEntry, RenderEvalEntry
    corpus.ts       — corpusPassRate release gate (+ CorpusGateOptions / CorpusBlock)
    tasks.ts        — task-folder corpus loader: loadTask / loadCorpus / listTaskFiles / tasksRoot,
                      TASK_FILE_EXTENSIONS, LoadCorpusOptions
    cli.ts          — CLI seam: pure e2eRun / evalRun / openTaskSandbox (+ flags/deps/outcome types) +
                      the realized command shells runTrajectoryCommand / runEvalCommand (argv→runner→
                      render→exit, behind CommandIo) + parseE2eRunArgv / parseEvalArgv / render*Outcome
                      / toCommandContext / defaultCommandIo / offlineCliAgent
    plugin.ts       — createE2ePlugin / e2ePlugin (definePlugin: 2 commands + an observability sink)
    otel/           — the OpenTelemetry contribution (provenance, spans, signals, anomaly, contribution,
                      exporter — the token-selected SpanExporter: InMemorySpanExporter + selectSpanExporter)
  tasks/            — the framework-owned trajectory corpus (YAML; FR-016)
                      add-contact-form.yaml, fix-careers-tone.yaml
  fixtures/         — framework-owned sandbox seed repos (e.g. acme-careers/)
  test/             — Vitest suite (see below)
```

---

## Public API (the `e2e` barrel)

Import from the package barrel (`import { … } from "e2e"`). The OTel surface is re-exported both as a
namespace (`import { otel } from "e2e"`) and as flat named exports (e.g. `createOtelObservability`).
The package declares a single `"."` export, so import the OTel API through the `e2e` barrel rather
than a subpath.

### Schemas & invariants (`schemas.ts`)
- `TrajectoryBudget`, `TrajectoryTask`, `TrajectoryActuals`, `TrajectoryResult`, `CorpusPassRate` —
  Zod schemas (Standard Schema, so the validator stays swappable).
- `DEFAULT_CORPUS_THRESHOLD` = `0.9` (the ratified §76.1 corpus pass-rate gate).
- `WORKED_EXAMPLE_BUDGET` — the §76.1 `add-contact-form` ceilings (`toolCalls 12`, `filesTouched 4`,
  `turns 6`, `wallMs 90_000`).
- `PASS_REQUIRES_BOTH` (invariant marker) + `overallPass({ budgetPass, renderEval })` — the single
  definition of the pass rule: a case passes **iff** budget **and** render-eval pass (FR-013/014).

### Budget gate (`budget.ts`)
`evaluateBudget(actuals, budget) → BudgetBreakdown`, `budgetPass(breakdown)`,
`withinBudget(actuals, budget)`, `failedDimensions(breakdown)`, `explainBudget(breakdown)` (a
one-line `"budget exceeded: tool calls 13 > 12, …"`). The four gated dimensions are the single
source of truth `BUDGET_DIMENSIONS` (`toolCalls`, `filesTouched`, `turns`, `wallMs`); `filesTouched`
is bounded by the list **length**. A run that blows **any** ceiling fails the budget gate.

### Ephemeral sandbox (`sandbox.ts`)
`openSandbox(ref, options?) → Sandbox`, `withSandbox(ref, fn, keep?, options?)`, `fixtureName(ref)`.
Each task runs in a throwaway temp-dir tree seeded from `apps/e2e/fixtures/<name>/`; it carries no
credentials and points at no remote (NFR-006), and is **always disposed** in `finally` unless
`--keep-sandbox`. `OpenSandboxOptions` adds (additively, defaults preserve old behavior):
- `prefix` — tag the `mkdtemp` prefix (default `DEFAULT_SANDBOX_PREFIX` = `"ever-e2e-"`).
- `requireFixture` — throw if the named fixture is missing instead of seeding an empty tree (lets CI
  catch a typo'd `fixture://` name early).

`FIXTURE_SCHEME` = `"fixture://"` is the single source of truth for the URI scheme.

### Trajectory runner (`runner.ts`)
- `runTrajectory(task, deps, options?) → TrajectoryResult` — opens the sandbox, records actuals
  against the budget, hands off once to render-eval, derives `pass`.
- `createTrajectoryHarness(agent) → TrajectoryHarness` — `{ runTrajectory, corpusPassRate }` bound to
  an injected `AgentProvider`.
- `recordAgentRun(agent, prompt, options?) → TrajectoryActuals` — a recording wrapper around the
  `AgentProvider` stream. `RecordAgentRunOptions` adds optional `seed`/`signal` (forwarded as
  `GenOpts` for reproducible / cancellable runs); the no-arg call path is byte-identical to before.
- `RunOptions` (additive): `seed`, `keepSandbox`, `signal` (forwarded to the agent recorder; the
  sandbox is still disposed), and `sandbox` (`OpenSandboxOptions` passthrough).

> **As-built note:** the default `runAgent` returns **zero** actuals (`toolCalls: 0`,
> `filesTouched: []`) — wiring the real tool-loop / fs-diff instrumentation is `TODO(M5)`. Callers
> inject their own `RunDeps.runAgent` until an adapter exposes a trajectory trace.

### Artifact-boundary handoff (`handoff.ts`)
`makeHandoff(entry) → handoff(sandbox)` narrows the injected `RenderEvalEntry.evaluateSandbox` result
to **exactly** `{ pass }` so no other render field can leak across the single coupling (NFR-010).
`alwaysPassEntry` (for dry runs / `--keep-sandbox`; **not** for CI) and `alwaysFailEntry` (the
fail-closed default where a real eval injection is mandatory) ship as test/wiring defaults.

### Corpus gate (`corpus.ts`)
`corpusPassRate(results, thresholdOrOptions?) → CorpusPassRate`. `gatePass = rate >= threshold`; on
failure `blocks` is `"cli-console-release"` — it blocks the **release**, never end users (FR-015/016).
Backward-compatible overloads: the positional `corpusPassRate(results, threshold?)` form still works,
or pass `CorpusGateOptions` to supply a custom `isPass` predicate (e.g. budget-only / render-only)
without re-rolling the corpus. An empty corpus or an out-of-range threshold throws at the boundary.

### Task-folder corpus loader (`tasks.ts`)
`loadTask(path)`, `loadCorpus(dir?, options?)`, `listTaskFiles(dir?, recursive?)`, `tasksRoot()`.
Tasks are YAML (`.yaml`/`.yml`, per `TASK_FILE_EXTENSIONS`) validated against `TrajectoryTask` at
**load** (a malformed budget or non-`fixture://` sandbox is rejected before any run; the error names
the offending file). Files load in a stable sorted order for reproducibility; `LoadCorpusOptions`
adds `recursive` to descend into subfolders (default flat).

### CLI seam (`cli.ts`)
Pure, process-side-effect-free functions that carry the gate semantics, plus the realized command
shells that wire them to argv + the process (only the oclif `Command` + Ink TTY chrome remains):
- `e2eRun(flags, deps) → CliOutcome<TrajectoryResult | TrajectoryResult[]>` — single task or
  `--corpus`. `exitCode` 0 = verdict PASS / corpus rate ≥ threshold; 1 = budget exceeded **or**
  render-eval failed **or** corpus below threshold. `E2eRunFlags`: `taskFile`, `corpus`, `threshold`,
  `seed`, `keepSandbox`, `signal`. `CliDeps`: `agent` (the `0` agent under test) + optional
  `renderEval` (defaults to a pass-through for dry runs).
- `evalRun(flags, entry?) → CliOutcome<RenderEvalVerdict>` — the render-faithfulness verb's exit-code
  seam. In `--gate` mode a fail maps to exit 1; the LLM judge **never** flips the exit code
  (FR-006/007). `EvalFlags`: `corpus`, `migration`, `route`, `updateGolden`, `gate`.
- `openTaskSandbox(taskFile) → Sandbox` — open a fixture without running the agent (smoke tests /
  `--keep-sandbox`).
- `runTrajectoryCommand(args, io?)` / `runEvalCommand(args, io?)` — the command shells the plugin's
  `CommandContribution.run` calls. They now do the **real** argv → typed-flags → runner → render →
  exit wiring over `e2eRun`/`evalRun`, behind an injectable `CommandIo` seam (`log`/`exit`/
  `resolveAgent`) so the whole wrapper is unit-testable without `process.exit`. Creds-free: when the
  host wires no agent, the deterministic `offlineCliAgent` grades a no-key run. The argv → flags
  mapping is the pure `parseE2eRunArgv` / `parseEvalArgv`; the report text is the pure
  `renderE2eOutcome` / `renderEvalOutcome` (the oclif `Command` + Ink TTY chrome is a thin shell on
  top of these). `toCommandContext` normalizes the loose `run(...args)` (a bare `string[]` argv or a
  `{ argv, agent, renderEval }` context).

### The Ever Zero plugin (`plugin.ts`)
`createE2ePlugin(options?) → EverPlugin` (and the default instance `e2ePlugin`, also the package's
`default` export). Via `definePlugin` it contributes: the two CLI commands (`e2e run`, `eval`) on
`CommandPoint`, an observability sink on `ObservabilityPoint`, and an `observe` lifecycle hook —
fire-and-forget telemetry that **never throws into the render path**. `E2ePluginOptions` (additive):
`otel` (exporter/baseline wiring; absent ⇒ the hook is a no-op) and `sinkName` (default
`DEFAULT_OBSERVABILITY_SINK_NAME` = `"ever-e2e-otel"`). It declares **no** `provides` — the harness
*consumes* the `AgentProvider`/`GitProvider` seams.

### OpenTelemetry observability (`otel/`, re-exported as `e2e` `otel` + `e2e/otel`)
`createOtelObservability(options?) → OtelObservability` — the richer §76 surface:
- `configured` — `true` iff an exporter is wired.
- `record(trace)` — record a `GenerationTrace` (no-op when unconfigured, FR-020).
- `signals(perRouteFaithfulness?) → OperatorSignals` — tier mix, cache hit-rate, per-route
  faithfulness, cost-per-route (FR-021/023).
- `anomalies(signals) → AnomalyAlert[]` — tier-3 spikes, eval-score drops, injection-pattern matches
  (FR-022).
- `replayRecipe(trace) → ProvenanceKeys` — the replay recipe (NFR-005); throws on a span-less trace.
- `recordedTraces()` — a defensive copy of the accumulated traces.

Also exported: the schemas/helpers `ProvenanceKeys`, `Span`, `GenerationTrace`, `OperatorSignals`,
`AnomalyAlert`, `deriveSignals`, `detectAnomalies`, `costPerRoute`, `provenanceAttributes`,
`isCorrelated`, `correlationIssues`, plus constants `PROVENANCE_ATTR_PREFIX` (`"ever."`),
`COST_BANDS`, `DEFAULT_BASELINE`, `DEFAULT_INJECTION_FLOOR`, and the invariant marker
`ABSENCE_DOES_NOT_BREAK_RENDER`. An unconfigured contribution MUST NOT throw on any method.

**The token-selected span exporter (M7).** The exporter behind the `SpanExporter` seam is chosen by
the `ever.yml` `observability.exporter` token — never hard-wired (P8/P9):
- `selectSpanExporter(token, options?) → SpanExporter | undefined` — `otel:in-memory` ⇒ a real
  `InMemorySpanExporter`; `none`/absent ⇒ `undefined` (no-op, FR-020); `otel:otlp` ⇒ an injected
  `options.otlp()` exporter, else throws `OtelExporterPendingError`; an unknown token throws.
  `normalizeExporterToken(token)` exposes the canonicalization (case/space/alias tolerant).
- `InMemorySpanExporter` — captures each exported `GenerationTrace`'s spans as `ExportedSpan`
  records (span name + flattened `ever.*` provenance ⊕ the span's own attrs ⊕ the C3 `agent.generate`
  attributes). `getFinishedSpans()` / `spanNames()` / `spansNamed(name)` / `reset()` / `size` mirror
  the `@opentelemetry/sdk-trace-base` exporter so the SDK one drops in behind the same seam.
- `createOtelObservability` gains additive options `exporterToken` (resolved via `selectSpanExporter`)
  and `exporterOptions` (`SelectExporterOptions`: in-memory flatten overrides + an `otlp` factory). An
  explicit `exporter` still takes precedence. `ExporterToken` enumerates the documented tokens.

---

## Usage (as-built, in code)

```ts
import {
  e2eRun, evalRun, runTrajectory, createTrajectoryHarness,
  corpusPassRate, loadCorpus, createOtelObservability,
} from "e2e";

// Single trajectory case — exit 0 iff budget passes AND render-eval passes (PASS_REQUIRES_BOTH).
const outcome = await e2eRun(
  { taskFile: "apps/e2e/tasks/add-contact-form.yaml", seed: 42 },
  { agent /* AgentProvider */, renderEval /* RenderEvalEntry */ },
);
// outcome.exitCode === 0 | 1 ; outcome.result is a TrajectoryResult

// Whole corpus + the pass-rate release gate.
const corpus = await e2eRun({ corpus: true, threshold: 0.9 }, { agent, renderEval });

// Render-eval verb seam — the judge never flips the exit code.
const verdict = await evalRun({ gate: true }, renderEvalEntry);

// Observability — no exporter ⇒ a no-op that never throws.
const obs = createOtelObservability({ exporter });
obs.record(trace);
const signals = obs.signals();
```

The framework-owned corpus lives in `tasks/` (e.g. `add-contact-form.yaml`,
`fix-careers-tone.yaml`); sandbox seed repos live in `fixtures/` (e.g. `acme-careers/`).

---

## Tests

`pnpm --filter e2e test` runs the Vitest suite that demonstrates acceptance scenarios AS-6..12:

| File | Covers |
| --- | --- |
| `trajectory.test.ts` | the runner, budget gate, `PASS_REQUIRES_BOTH` (AS-6, AS-9) |
| `cli-handoff.test.ts` | `e2eRun`/`evalRun` exit-code contract, the single coupling (AS-7), judge-never-flips, `--corpus` pass-rate gate (AS-8) |
| `cli-commands.test.ts` | the realized `0 e2e run` / `0 eval` command shells: argv → flags parsing, the correct runner invoked, the report rendered, and the exit code mirrors `outcome.exitCode` — all through a fake `CommandIo` (no real `process.exit`), creds-free via `offlineCliAgent` |
| `sandbox-tasks.test.ts` | fixture sandbox isolation + the task-folder loader (NFR-006) |
| `trajectory.test.ts` (corpus) / `harness-improvements.test.ts` | the corpus pass-rate release gate + custom-predicate seam (AS-8) |
| `observability.test.ts` | OTel record / signals / anomalies / replay recipe (AS-10..12) |
| `plugin-otel.test.ts` | the plugin's `ObservabilityPoint` sink + no-op-when-unconfigured |
| `otel-exporter.test.ts` | M7 span export: select the exporter via the `ever.yml` token → emit through the contribution → assert captured span names + C3 attrs + provenance; no-op/`none`, loud-on-unknown, OTLP pending-vs-injected |
| `harness-improvements.test.ts` | the additive seams (options objects, custom predicates, etc.) |
| `pipeline.e2e.test.ts`, `pipeline-v2.e2e.test.ts`, `self-building.e2e.test.ts` | end-to-end pipeline / self-building flows |
| `e-f2-scaffold-init-build-serve.e2e.test.ts`, `e-f3-teach-watch-why.e2e.test.ts`, `e-f4-discover-boot.e2e.test.ts` | scaffold→init→build→serve (check the home and about pages against the authored text and generated HTML), teach→watch→why, and kernel discover→boot |
| `e-f5-cli-end-user-lifecycle.e2e.test.ts` | end-user `0` CLI lifecycle — SPAWNS the real `dist/bin/run.js` via the repo's `tsx` loader (plain `node` dies on the workspace `.ts` exports) and drives `0 --help` → `0 init` → `0 check` → `0 fact` → `0 build`, asserting real stdout JSON, real on-disk files, and the real offline-floor commit (creds-free) |

---

## Roadmap / known gaps

The seams are real and unit-tested; the user-facing wiring is staged:
- **M2** — extract the standalone four-layer `@ever-zero/eval` render harness; today the deterministic
  gate + per-claim faithfulness ship in `packages/runtime` + `packages/plugins/self-building`, and
  `evalRun` carries only the `--gate` exit-code contract over the injected `RenderEvalEntry`.
- **M4 (DONE for the command-shell seam)** — `runTrajectoryCommand`/`runEvalCommand` now do the real
  argv → flags → runner → render → exit wiring over `e2eRun`/`evalRun` (creds-free, behind the
  injectable `CommandIo`; covered by `cli-commands.test.ts`). **Remaining:** the oclif `Command`
  registration + the Ink TTY rendering chrome for `ever e2e run` / `ever eval` / the `0 …` verbs are
  the thin presentation shell ON TOP of these functions (the gate semantics + the report text already
  live here, so the shell only owns argv capture + the terminal frame).
- **M5** — real trajectory instrumentation in `runAgent` (tool-call count, fs diff) and an isolated
  `GitProvider` (isomorphic-git on memfs) for the sandbox copy; today actuals are zeroed and the
  fixture is copied with `node:fs`.
- **M7 (DONE for the in-memory/selected path)** — the exporter is now SELECTED by the `ever.yml`
  `observability.exporter` token (`selectSpanExporter`, P8/P9, never hard-wired). `otel:in-memory`
  wires the shipped, deterministic, creds-free `InMemorySpanExporter` behind the `SpanExporter` seam
  (flattens each `GenerationTrace` to per-span records carrying the FR-019 `ever.*` provenance + the
  C3 `agent.generate` attributes; `getFinishedSpans()`/`reset()` mirror `@opentelemetry/sdk-trace-base`
  so the SDK exporter is a drop-in). Covered by `otel-exporter.test.ts`. **Remaining optional:** the
  `otel:otlp` token wires an OTLP/HTTP exporter only through an INJECTED factory
  (`SelectExporterOptions.otlp`) — bundling `@opentelemetry/exporter-trace-otlp-http` + the
  `@opentelemetry/sdk-trace-node` span processor (and in-path Nitro/AI-SDK span emission) needs a
  `pnpm install` and is deferred; without a factory the token reports a typed `OtelExporterPendingError`
  rather than faking a live exporter.
- **G-1 (FR-017)** — the `0 loop` self-improvement run is not yet bounded by a `TrajectoryBudget`
  tool-call/file-touch ceiling (it is bounded by faithfulness bars + the reviewed-PR default in
  `packages/plugins/self-building/src/gate/`).

See `docs/specs/017-eval-harnesses/quickstart.md` for the full as-built ↔ target walkthrough and the
done-when checklist, and `plan.md` *Progress* for the milestone gates.
```