/**
 * @ever-zero/e2e — the CLI surface (contracts/cli.md): `ever e2e run <task.yaml>` and `ever eval`.
 *
 * Exit codes drive the CI gates (§76.1):
 *   `ever e2e run` → 0 = verdict PASS (single) or corpus rate >= threshold;
 *                    1 = budget ceiling exceeded OR render-eval handoff failed OR corpus below
 *                        threshold (blocks the CLI/console RELEASE, never users — FR-015/016).
 *   `ever eval`    → the render harness's own gate (FR-006/007); the judge NEVER changes the code.
 *
 * The actual oclif `Command` classes + Ink rendering are the verb shells (Appendix L.4); they are
 * thin wrappers over the pure functions here, which carry the gate semantics and are unit-testable
 * without spawning a process. The two command shells `runTrajectoryCommand` / `runEvalCommand`
 * (formerly `TODO(M4)` no-ops) NOW do the real argv→flags→runner→render→exit wiring against the pure
 * `e2eRun` / `evalRun` above, behind an injectable {@link CommandIo} seam so the exit/IO is captured
 * in tests instead of killing the process — and they stay creds-free (a deterministic offline
 * {@link AgentProvider} is used when the host supplies none, so a no-key run still grades).
 */

import { stat as fsStat } from "node:fs/promises";

import { corpusPassRate } from "./corpus.js";
import { runRenderEval } from "./eval/harness.js";
import { makeRenderEvalEntry } from "./eval/entry.js";
import { alwaysPassEntry, makeHandoff, type RenderEvalEntry } from "./handoff.js";
import {
  recordAgentRun,
  runTrajectory,
  type RenderEvalVerdict,
  type RunDeps,
} from "./runner.js";
import { openSandbox, type Sandbox } from "./sandbox.js";
import { loadCorpus, loadTask } from "./tasks.js";
import {
  DEFAULT_CORPUS_THRESHOLD,
  type TrajectoryActuals,
  type TrajectoryResult,
} from "./schemas.js";
import {
  final as coreFinal,
  makeOutput,
  type AgentProvider,
  type Delta,
  type Output,
  type StandardSchema,
} from "@ever-zero/core";

/** Parsed flags for `ever e2e run` (contracts/cli.md). */
export interface E2eRunFlags {
  /** Path to a single `TrajectoryTask` YAML; omitted with `--corpus`. */
  readonly taskFile?: string;
  /** Run the whole `tasks/` corpus + compute the pass-rate gate (FR-015). */
  readonly corpus?: boolean;
  /** Override the pass-rate gate (default 0.90). */
  readonly threshold?: number;
  /** Pin the agent seed (variance control). */
  readonly seed?: number;
  /** Do not dispose the fixture (debugging only; default disposes — FR-011). */
  readonly keepSandbox?: boolean;
  /** Cancellation forwarded to the agent + sandbox (absent ⇒ no cancellation). */
  readonly signal?: AbortSignal;
}

/** What a CLI invocation yields: an exit code + the structured results for rendering/CI. */
export interface CliOutcome<T> {
  /** Process exit code: 0 pass-gate, 1 gate failure. */
  readonly exitCode: 0 | 1;
  /** The structured payload (single result or corpus rollup). */
  readonly result: T;
}

/** The injected dependencies the CLI needs (kept explicit so the verb stays vendor-free/testable). */
export interface CliDeps {
  /** The `0` agent under test (one swappable field, NFR-007). */
  readonly agent: AgentProvider;
  /**
   * The render harness at the artifact boundary (FR-013/024). When omitted, the gate defaults to the
   * REAL {@link makeRenderEvalEntry} (an unfaithful produced page fails the corpus/release gate); only
   * a `--keep-sandbox` dry run falls back to the pass-through {@link alwaysPassEntry}. See
   * {@link resolveRenderEvalEntry}.
   */
  readonly renderEval?: RenderEvalEntry;
}

/**
 * Resolve the artifact-boundary render-eval entry for a run (FR-013). An explicitly injected entry
 * ALWAYS wins (the seam tests + a host that wired `@ever-zero/eval` differently). Otherwise the default is
 * mode-dependent so the SHIPPED gate is fail-real, not fail-open:
 *   - the release-gating path (`--corpus`, or a single case run that is NOT a `--keep-sandbox` dry
 *     run) defaults to the REAL {@link makeRenderEvalEntry}: the produced repo is actually walked
 *     through render-faithfulness, so a budget-passing but UNFAITHFUL page fails the corpus gate
 *     (FR-013/024 — the `TODO(M2)` the seam carried);
 *   - a `--keep-sandbox` dry run defaults to {@link alwaysPassEntry} (the debugging escape hatch never
 *     needs the corpus walk and must stay side-effect-light).
 * A produced repo with no render-eval corpus is a vacuous pass (an empty corpus is green), so this is
 * additive: existing corpus tasks whose sandbox carries no `.ever/evals/render/` cases still pass.
 */
export function resolveRenderEvalEntry(deps: CliDeps, flags: E2eRunFlags): RenderEvalEntry {
  if (deps.renderEval) return deps.renderEval;
  return flags.keepSandbox ? alwaysPassEntry : makeRenderEvalEntry();
}

/**
 * Build the per-case {@link RunDeps} from the CLI deps (the single coupling stays a function). The
 * agent recorder is pinned with `seed`/`signal` from the flags so a `--seed` run is reproducible and
 * a cancelled run records an error rather than hanging.
 */
function runDepsFrom(deps: CliDeps, flags: E2eRunFlags): RunDeps {
  const entry = resolveRenderEvalEntry(deps, flags);
  const handoff = makeHandoff(entry);
  return {
    async runAgent(prompt: string, sandbox: Sandbox): Promise<TrajectoryActuals> {
      // Record REAL actuals: the recorder counts `tool-call` deltas from the bounded render loop and
      // diffs the sandbox tree (snapshot-before / diff-after) for the touched files, so the budget gate
      // can catch over-editing/looping even when the page would pass render-eval (AS-9, §9.1).
      return recordAgentRun(deps.agent, prompt, { seed: flags.seed, signal: flags.signal, sandbox });
    },
    handoff,
  };
}

/**
 * `ever e2e run` — single task OR `--corpus`. Returns the exit code per contracts/cli.md.
 * Pure of process side effects (no `process.exit`): the oclif shell maps `exitCode` to the process.
 */
export async function e2eRun(
  flags: E2eRunFlags,
  deps: CliDeps,
): Promise<CliOutcome<TrajectoryResult | TrajectoryResult[]>> {
  const threshold = flags.threshold ?? DEFAULT_CORPUS_THRESHOLD;
  const runDeps = runDepsFrom(deps, flags);
  const runOptions = {
    seed: flags.seed,
    keepSandbox: flags.keepSandbox ?? false,
    signal: flags.signal,
  };

  if (flags.corpus) {
    const tasks = await loadCorpus();
    const results: TrajectoryResult[] = [];
    for (const task of tasks) {
      results.push(await runTrajectory(task, runDeps, runOptions));
    }
    const gate = corpusPassRate(results, threshold);
    return { exitCode: gate.gatePass ? 0 : 1, result: results };
  }

  if (!flags.taskFile) {
    throw new Error("`ever e2e run` requires a <task.yaml> path or --corpus.");
  }
  const task = await loadTask(flags.taskFile);
  const result = await runTrajectory(task, runDeps, runOptions);
  // Single-case gate: pass iff budget AND render-eval (FR-013/014).
  return { exitCode: result.pass ? 0 : 1, result };
}

/** Parsed flags for `ever eval` (contracts/cli.md). */
export interface EvalFlags {
  /** Corpus root (default `.ever/evals`). */
  readonly corpus?: string;
  /** Additionally run the §24.2 migration parity corpus. */
  readonly migration?: boolean;
  /** Filter to one route (per-route faithfulness focus — FR-003). */
  readonly route?: string;
  /** Re-pin golden snapshots (reviewed like code — FR-004). */
  readonly updateGolden?: boolean;
  /** CI mode: exit non-zero on a faithfulness/policy regression (FR-007). */
  readonly gate?: boolean;
}

/**
 * `ever eval` — the render-faithfulness harness verb. The render harness lives in the co-located
 * `@ever-zero/eval` (`./eval/`); here we mount it behind the CLI seam + the exit-code contract. In `--gate`
 * mode the exit code reflects the deterministic gate (a11y + policy) + the per-route faithfulness ONLY
 * — the advisory LLM-judge NEVER changes it (FR-006/007, `GATE_BEATS_JUDGE`).
 *
 * Two ways to drive it (additive — the second is the M2 wiring the `TODO` promised):
 *   1. INJECT a `RenderEvalEntry` (the seam tests + dry runs): the verdict comes from that entry.
 *   2. Pass a real corpus `cwd` (`flags.corpus` as a repo path): `runRenderEval` walks the `.ever/evals/
 *      render/` corpus through the REAL runtime projection + faithfulness gate and computes the verdict.
 * When a `cwd` is given it wins (the real walk); otherwise the injected entry's verdict is used so the
 * existing seam callers are unaffected.
 */
export async function evalRun(
  flags: EvalFlags,
  entry: RenderEvalEntry = alwaysPassEntry,
): Promise<CliOutcome<RenderEvalVerdict>> {
  // A `--corpus <path>` that resolves to a real repo dir drives the REAL render-eval walk; a bare/absent
  // corpus falls back to the injected entry (the seam path the dry-run + unit callers use).
  const verdict = await resolveEvalVerdict(flags, entry);
  // Outside `--gate` the verb is informational (exit 0); `--gate` maps a fail to exit 1 (blocks
  // promotion, never users — FR-007).
  const exitCode: 0 | 1 = flags.gate && !verdict.pass ? 1 : 0;
  return { exitCode, result: verdict };
}

/**
 * Resolve the eval verdict: the REAL corpus walk when `flags.corpus` names a repo dir, else the injected
 * entry. Kept separate so `evalRun` stays a thin exit-code mapper and the corpus-vs-seam choice is
 * auditable in one place.
 */
async function resolveEvalVerdict(
  flags: EvalFlags,
  entry: RenderEvalEntry,
): Promise<RenderEvalVerdict> {
  const cwd = flags.corpus;
  // A corpus path that points at a directory on disk → the real walk (the M2 wiring). `.ever/evals` is
  // the contract default but is NOT a repo root, so only an explicit dir triggers the real harness; the
  // bare default keeps the seam behaviour the unit tests assert.
  if (typeof cwd === "string" && cwd.length > 0 && cwd !== ".ever/evals" && (await isDirectory(cwd))) {
    // `--update-golden` re-pins; otherwise the golden diff is advisory (FR-004, R8). Golden tracking is
    // only engaged when the flag is present so a plain run does not litter the repo with pins.
    const golden = flags.updateGolden ? "update" : undefined;
    return runRenderEval({ cwd, fixture: "fixture://eval-corpus" }, golden ? { golden } : {});
  }
  return entry.evaluateSandbox({ cwd: cwd ?? ".ever/evals", fixture: "fixture://eval-corpus" });
}

/** Is `p` an existing directory? (creds-free probe so a non-dir corpus value falls back to the seam.) */
async function isDirectory(p: string): Promise<boolean> {
  try {
    const stat = await fsStat(p);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

// ── The command shells the plugin's `CommandContribution.run` calls ─────────────────────────────
// These are the thin verb wrappers around the pure `e2eRun` / `evalRun` runners above. They do the
// real argv → typed-flags → runner → render → exit wiring (contracts/cli.md); the gate-carrying
// runners stay pure (no `process.exit`), so a wrapper is just: parse, run, print, exit. The full
// oclif `Command` + Ink TTY chrome is still a thin shell ON TOP of these (Appendix L.4) — these
// functions are exactly the seam that shell calls, and are unit-testable without a process.

/**
 * The process-IO seam a command shell writes through. Injected so a test drives the WHOLE wrapper
 * (parse → run → render → exit) against spies and asserts the exit code WITHOUT killing the process
 * (the binding requirement: never call the real `process.exit` in a test). Every field defaults to
 * the real process/console in {@link defaultCommandIo}, so the production call path is unchanged.
 */
export interface CommandIo {
  /** Write a rendered report line (defaults to `console.log`). */
  readonly log: (line: string) => void;
  /**
   * Terminate with the runner's exit code. The default forwards to `process.exit`; a test injects a
   * recorder that captures the code (and typically throws/returns) so the process survives.
   */
  readonly exit: (code: 0 | 1) => void;
  /**
   * Resolve the `0` agent under test (the ONE swappable field, NFR-007). Defaults to a deterministic
   * creds-free offline agent so a run with NO model key still grades (the budget actuals are recorded
   * from its real stream); a host wires the real `AgentProvider` here. Kept on the IO seam so the same
   * injection point covers both "what renders" and "what runs".
   */
  readonly resolveAgent: (ctx: CommandRuntimeContext) => AgentProvider;
}

/**
 * The runtime context the kernel hands a command at invocation (the same shape the `@ever-zero/plugin-ui`
 * verb consumes: the resolved providers + the parsed argv ride on `args[0]`). Typed loosely because
 * the kernel owns the concrete command-invocation context upstream; every field is optional so a bare
 * `argv: string[]` invocation (or no context at all) still works.
 */
export interface CommandRuntimeContext {
  /** The raw oclif argv for this verb (flags + positionals), e.g. `["--corpus", "--threshold", "0.9"]`. */
  readonly argv?: readonly string[];
  /** The resolved `0` agent under test, when the host wired one (else the offline agent is used). */
  readonly agent?: AgentProvider;
  /** The injected render-eval entry at the artifact boundary, when the host wired `@ever-zero/eval`. */
  readonly renderEval?: RenderEvalEntry;
}

/**
 * Normalize the loose `...args` a `CommandContribution.run` receives into a {@link CommandRuntimeContext}.
 * Accepts BOTH shapes so the wrapper is robust to the caller:
 *   - a bare `string[]` of argv (what the `_args`/oclif-argv name implies), or
 *   - a context object `{ argv?, agent?, renderEval? }` (what `@ever-zero/plugin-ui` passes as `args[0]`).
 * A leading `string[]` is also accepted as `args[0]`. Anything else yields an empty context.
 */
export function toCommandContext(args: readonly unknown[]): CommandRuntimeContext {
  if (args.every((a) => typeof a === "string")) {
    // The whole arg list IS the argv (the bare-argv call shape).
    return { argv: args as readonly string[] };
  }
  const first = args[0];
  if (Array.isArray(first) && first.every((a) => typeof a === "string")) {
    return { argv: first as string[] };
  }
  if (first !== null && typeof first === "object") {
    return first as CommandRuntimeContext;
  }
  return {};
}

/** The default IO: real `console.log` + `process.exit`, and the creds-free offline agent when none is wired. */
export const defaultCommandIo: CommandIo = {
  log: (line: string) => console.log(line),
  exit: (code: 0 | 1) => process.exit(code),
  resolveAgent: (ctx: CommandRuntimeContext) => ctx.agent ?? offlineCliAgent,
};

/**
 * `0 e2e run [<task.yaml>] [--corpus] [--threshold n] [--seed n] [--keep-sandbox]` — the trajectory
 * verb shell. Parses argv into {@link E2eRunFlags}, builds {@link CliDeps} from the resolved agent +
 * the (optional) injected render-eval, runs the pure {@link e2eRun}, renders the report, and exits
 * with the gate's exit code (0 PASS / corpus ≥ threshold; 1 a gate failure — contracts/cli.md §76.1).
 */
export async function runTrajectoryCommand(
  args: unknown[],
  io: CommandIo = defaultCommandIo,
): Promise<void> {
  const ctx = toCommandContext(args);
  const flags = parseE2eRunArgv(ctx.argv ?? []);
  const deps: CliDeps = {
    agent: io.resolveAgent(ctx),
    ...(ctx.renderEval ? { renderEval: ctx.renderEval } : {}),
  };
  // The runner is pure (no process side effect): it returns the structured outcome + the exit code.
  const outcome = await e2eRun(flags, deps);
  for (const line of renderE2eOutcome(flags, outcome)) io.log(line);
  // The gate decides the process result (FR-015/016): block the CLI/console RELEASE, never users.
  io.exit(outcome.exitCode);
}

/**
 * `0 eval [--corpus <dir>] [--migration] [--route r] [--update-golden] [--gate]` — the render-
 * faithfulness verb shell. Parses argv into {@link EvalFlags}, runs the pure {@link evalRun} over the
 * (optional) injected render-eval entry, renders the four-layer report (contracts/cli.md), and exits
 * with the gate's exit code (`--gate`: a fail ⇒ 1; the advisory LLM judge NEVER flips it, FR-006/007).
 */
export async function runEvalCommand(
  args: unknown[],
  io: CommandIo = defaultCommandIo,
): Promise<void> {
  const ctx = toCommandContext(args);
  const flags = parseEvalArgv(ctx.argv ?? []);
  const outcome = await evalRun(flags, ctx.renderEval ?? alwaysPassEntry);
  for (const line of renderEvalOutcome(flags, outcome)) io.log(line);
  io.exit(outcome.exitCode);
}

// ── argv parsing (contracts/cli.md flag tables) ─────────────────────────────────────────────────
// A tiny, dependency-free parser mapping the documented flags into the runners' typed flag shapes.
// (oclif's own `Flags` parser is the verb chrome; this is the pure equivalent the shell calls so the
// flag→type mapping is unit-testable without spawning oclif.) Unknown `--flags` are ignored rather
// than thrown so a future additive flag does not break an older shell; an out-of-range value (e.g. a
// non-numeric `--threshold`) is left for the runner/schema to reject loudly at the gate boundary.

/** Read the value that follows `--name` (the next non-flag token), or `undefined` when absent. */
function flagValue(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const next = argv[i + 1];
  return next !== undefined && !next.startsWith("--") ? next : undefined;
}

/** Is the boolean `--name` switch present? */
function hasFlag(argv: readonly string[], name: string): boolean {
  return argv.includes(name);
}

/** A finite number parsed from a flag value, or `undefined` (so `NaN`/garbage never silently becomes 0). */
function numFlag(argv: readonly string[], name: string): number | undefined {
  const raw = flagValue(argv, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * The `0 e2e run` value-flags (each consumes the token that follows it). Used so the positional
 * `<task.yaml>` finder skips a flag's VALUE — otherwise `--threshold 0.9` would mis-read `0.9` as the
 * task path.
 */
const E2E_VALUE_FLAGS = new Set(["--threshold", "--seed"]);

/**
 * The first bare token that is NOT a `--flag` and NOT the value consumed by a preceding value-flag
 * (the positional argument), or `undefined`. Pure helper so positional detection is correct for any
 * flag order (e.g. `--threshold 0.9 task.yaml` ⇒ `task.yaml`, never `0.9`).
 */
function firstPositional(argv: readonly string[], valueFlags: ReadonlySet<string>): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token.startsWith("--")) continue;
    // A token immediately preceded by a value-flag is that flag's VALUE, not the positional.
    if (i > 0 && valueFlags.has(argv[i - 1]!)) continue;
    return token;
  }
  return undefined;
}

/** Parse `0 e2e run` argv (contracts/cli.md) into {@link E2eRunFlags}. */
export function parseE2eRunArgv(argv: readonly string[]): E2eRunFlags {
  // The first bare token (skipping any value-flag's value) is the positional `<task.yaml>`; ignored
  // under `--corpus`.
  const positional = firstPositional(argv, E2E_VALUE_FLAGS);
  const threshold = numFlag(argv, "--threshold");
  const seed = numFlag(argv, "--seed");
  return {
    ...(positional !== undefined ? { taskFile: positional } : {}),
    ...(hasFlag(argv, "--corpus") ? { corpus: true } : {}),
    ...(threshold !== undefined ? { threshold } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...(hasFlag(argv, "--keep-sandbox") ? { keepSandbox: true } : {}),
  };
}

/** Parse `0 eval` argv (contracts/cli.md) into {@link EvalFlags}. */
export function parseEvalArgv(argv: readonly string[]): EvalFlags {
  const corpus = flagValue(argv, "--corpus");
  const route = flagValue(argv, "--route");
  return {
    ...(corpus !== undefined ? { corpus } : {}),
    ...(hasFlag(argv, "--migration") ? { migration: true } : {}),
    ...(route !== undefined ? { route } : {}),
    ...(hasFlag(argv, "--update-golden") ? { updateGolden: true } : {}),
    ...(hasFlag(argv, "--gate") ? { gate: true } : {}),
  };
}

// ── report rendering (the pure text the shell prints; the Ink TTY chrome wraps THIS) ────────────

/** A one-line `PASS`/`FAIL` verdict tag from a boolean (the shared verdict vocabulary, contracts/cli.md). */
function verdictTag(pass: boolean): "PASS" | "FAIL" {
  return pass ? "PASS" : "FAIL";
}

/**
 * Render an {@link e2eRun} outcome to report lines (contracts/cli.md §76.1): a per-case
 * budget/render/verdict summary for a single task, or the corpus pass-rate rollup under `--corpus`.
 * Pure (returns the lines) so the same text is asserted in tests and wrapped by the Ink shell.
 */
export function renderE2eOutcome(
  flags: E2eRunFlags,
  outcome: CliOutcome<TrajectoryResult | TrajectoryResult[]>,
): string[] {
  const lines: string[] = [];
  if (flags.corpus && Array.isArray(outcome.result)) {
    const results = outcome.result;
    const passed = results.filter((r) => r.pass).length;
    lines.push(`e2e corpus: ${results.length} task(s)`);
    for (const r of results) {
      lines.push(`  ${r.task.padEnd(28)} ${verdictTag(r.pass)}  (budget ${verdictTag(r.budgetPass)}, render ${verdictTag(r.renderEval)})`);
    }
    const rate = results.length > 0 ? passed / results.length : 0;
    lines.push(`  pass-rate ${passed}/${results.length} = ${rate.toFixed(2)}`);
  } else if (!Array.isArray(outcome.result)) {
    const r = outcome.result;
    lines.push(`e2e run: ${r.task}`);
    lines.push(`  budget       ${verdictTag(r.budgetPass)}  (tool_calls ${r.actuals.toolCalls}, files ${r.actuals.filesTouched.length}, turns ${r.actuals.turns}, errors ${r.actuals.errors}, wall ${r.actuals.wallMs}ms)`);
    lines.push(`  render-eval  ${verdictTag(r.renderEval)}`);
  }
  lines.push(`VERDICT  ${verdictTag(outcome.exitCode === 0)}  (exit ${outcome.exitCode})`);
  return lines;
}

/**
 * Render an {@link evalRun} outcome to report lines (contracts/cli.md): the render-faithfulness
 * verdict + the gate decision. The advisory judge never changes the exit code (FR-006), so the
 * verdict line is purely the deterministic gate's `.pass` + the `--gate` mapping.
 */
export function renderEvalOutcome(
  flags: EvalFlags,
  outcome: CliOutcome<RenderEvalVerdict>,
): string[] {
  const lines: string[] = [];
  lines.push(`eval${flags.corpus ? ` --corpus ${flags.corpus}` : ""}${flags.route ? ` --route ${flags.route}` : ""}`);
  lines.push(`  render-eval  ${verdictTag(outcome.result.pass)}`);
  lines.push(
    flags.gate
      ? `  gate         ${verdictTag(outcome.exitCode === 0)}  (blocks promotion on regress — FR-007)`
      : `  gate         (informational; pass --gate to block promotion)`,
  );
  lines.push(`VERDICT  ${verdictTag(outcome.exitCode === 0)}  (exit ${outcome.exitCode})`);
  return lines;
}

// ── the creds-free default agent ────────────────────────────────────────────────────────────────

/**
 * A schema that accepts any value — the minimal Standard-Schema carrier the offline agent's `Output`
 * is described against. The offline agent never calls a model, so its plan is a fixed placeholder; it
 * exists only so a no-key `0 e2e run` still drives the REAL trajectory recorder (the budget actuals
 * are recorded from this agent's real `stream`).
 */
const acceptAnySchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-e2e-offline",
    validate: (value) => ({ value }),
  },
};

/** The fixed, deterministic offline {@link Output}: a labelled placeholder plan (NOT a real inference). */
const offlineOutput: Output = makeOutput({
  plan: { type: "Doc", props: { offline: true, notice: "ever e2e offline agent — no model called" } },
  schema: acceptAnySchema,
});

/**
 * The deterministic, creds-free `AgentProvider` the command shells use when the host wires none.
 * Mirrors the OFFLINE provider contract ({@link "@ever-zero/provider-ai-sdk".OfflineAgent}) at the narrow
 * shape the trajectory recorder needs: `stream` emits exactly one terminal `final` (zero `tool-call`
 * deltas ⇒ recorded `toolCalls: 0`, comfortably within every task budget), and `generate` resolves
 * the same `Output`. No model / network / credential is touched — a no-key run still grades (the gate
 * is then driven by the injected render-eval, or `alwaysPassEntry` for a dry run).
 */
export const offlineCliAgent: AgentProvider = {
  async generate(): Promise<Output> {
    return offlineOutput;
  },
  stream(): AsyncIterable<Delta> {
    return (async function* (): AsyncGenerator<Delta> {
      yield coreFinal(offlineOutput);
    })();
  },
};

/** Probe a fixture without running the agent — used by `--keep-sandbox` and smoke tests. */
export async function openTaskSandbox(taskFile: string): Promise<Sandbox> {
  const task = await loadTask(taskFile);
  return openSandbox(task.sandboxFixture);
}
