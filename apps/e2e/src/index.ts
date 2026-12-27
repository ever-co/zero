/**
 * @ever-zero/e2e — the CLI-trajectory eval harness + the OpenTelemetry observability hook.
 * Feature 017-eval-harnesses · §76.1 (the `ever e2e run` worked example) + §76.2 (the OTel trace).
 *
 * Two surfaces meet here, exactly ONCE, at the artifact boundary (`handoff`): the trajectory harness
 * (tool-call/files/turns/wall budgets, ephemeral sandbox, corpus pass-rate gate)
 * hands the produced repo to the render-faithfulness harness
 * (`@ever-zero/eval`) and reads back only `RenderEvalResult.pass`. The OTel hook is a swappable §37
 * contribution that is a NO-OP when unconfigured (FR-020).
 *
 * Authored against the foundation seams (`AgentProvider`, the typed tokens/points) — no vendor is
 * hard-wired (NFR-007). Plugins install at runtime; the kernel LOADS this plugin (Principle 9).
 */

// --- Schemas (mirror contracts/trajectory.contract.ts) -----------------------
export {
  TrajectoryBudget,
  TrajectoryTask,
  TrajectoryActuals,
  TrajectoryResult,
  CorpusPassRate,
  DEFAULT_CORPUS_THRESHOLD,
  WORKED_EXAMPLE_BUDGET,
  PASS_REQUIRES_BOTH,
  overallPass,
} from "./schemas.js";

// --- Budget gate -------------------------------------------------------------
export {
  evaluateBudget,
  budgetPass,
  withinBudget,
  failedDimensions,
  explainBudget,
  BUDGET_DIMENSIONS,
  type BudgetBreakdown,
  type BudgetLine,
  type BudgetDimension,
} from "./budget.js";

// --- Ephemeral sandbox (FR-011, NFR-006) -------------------------------------
export {
  FIXTURE_SCHEME,
  DEFAULT_SANDBOX_PREFIX,
  fixtureName,
  openSandbox,
  withSandbox,
  snapshotTree,
  diffTrees,
  type Sandbox,
  type OpenSandboxOptions,
  type FileTreeSnapshot,
} from "./sandbox.js";

// --- Trajectory runner + harness surface (FR-009/012/014) --------------------
export {
  runTrajectory,
  createTrajectoryHarness,
  recordAgentRun,
  type TrajectoryHarness,
  type RunDeps,
  type RunOptions,
  type RenderEvalVerdict,
  type RecordAgentRunOptions,
} from "./runner.js";

// --- Artifact-boundary handoff (the single coupling, FR-013/014) -------------
export {
  makeHandoff,
  alwaysPassEntry,
  alwaysFailEntry,
  type RenderEvalEntry,
} from "./handoff.js";

// --- Corpus pass-rate gate (FR-015/016) --------------------------------------
export { corpusPassRate, type CorpusGateOptions, type CorpusBlock } from "./corpus.js";

// --- Task-folder corpus loader (FR-016) --------------------------------------
export {
  tasksRoot,
  loadTask,
  loadCorpus,
  listTaskFiles,
  TASK_FILE_EXTENSIONS,
  type LoadCorpusOptions,
} from "./tasks.js";

// --- CLI surface (contracts/cli.md) ------------------------------------------
export {
  e2eRun,
  evalRun,
  runTrajectoryCommand,
  runEvalCommand,
  openTaskSandbox,
  // The realized command-shell seam: argv parsers, report renderers, the injectable IO, the offline
  // agent, and the runtime-context normalizer the plugin's `CommandContribution.run` feeds.
  parseE2eRunArgv,
  parseEvalArgv,
  renderE2eOutcome,
  renderEvalOutcome,
  toCommandContext,
  defaultCommandIo,
  offlineCliAgent,
  type E2eRunFlags,
  type EvalFlags,
  type CliDeps,
  type CliOutcome,
  type CommandIo,
  type CommandRuntimeContext,
} from "./cli.js";

// --- The Ever Zero plugin (definePlugin) ------------------------------------------
export {
  createE2ePlugin,
  createE2eObservability,
  makeGenerationTraceSink,
  e2ePlugin,
  DEFAULT_OBSERVABILITY_SINK_NAME,
  type E2ePluginOptions,
  type E2eObservability,
  type RuntimeStructuralTrace,
} from "./plugin.js";
export { default } from "./plugin.js";

// --- Render-faithfulness harness (@ever-zero/eval, co-located; FR-001..007, R3) ---
export * as renderEval from "./eval/index.js";
export {
  runRenderEval,
  evaluateCase,
  perRoute,
  makeRenderEvalEntry,
  loadRenderEvalCorpus,
  RENDER_EVALS_DIR,
  deterministicHardGate,
  checkPolicy,
  defaultA11yChecker,
  type RenderEvalVerdict as RenderEvalCorpusVerdict,
  type RenderEvalCaseResult,
  type CaseFaithfulness,
  type DeterministicCheck,
  type A11yChecker,
} from "./eval/index.js";

// --- OpenTelemetry observability hook (FR-018..023) --------------------------
export * as otel from "./otel/index.js";
export {
  createOtelObservability,
  type OtelObservability,
} from "./otel/contribution.js";
// --- OTel span exporter behind the SpanExporter seam, selected by token (M7) --
export {
  InMemorySpanExporter,
  OtelExporterPendingError,
  ExporterToken,
  selectSpanExporter,
  normalizeExporterToken,
  type ExportedSpan,
  type SelectExporterOptions,
} from "./otel/exporter.js";

/** Package version marker (kept for parity with sibling @ever-zero/* packages). */
export const VERSION = "0.0.0";
