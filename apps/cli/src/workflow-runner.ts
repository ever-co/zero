/**
 * workflow-runner — execute a `0 workflow <name>` routine's steps in order (FR-018; §38.2 Table 31).
 *
 * A workflow file (`.ever/workflows/<name>.yml`) is DECLARATIVE data (Principle 1): each non-empty,
 * non-comment line is a `0` invocation (e.g. `learn https://example.com/feed`, `regenerate`, `eval`).
 * `0 workflow` runs those steps DETERMINISTICALLY, in file order, collecting a per-step result. This
 * is distinct from `0 loop` (autonomous, model-driven): a workflow is fixed steps, never a search.
 *
 * Each step is run as a child `0` sub-invocation through the same CLI entry point so a step
 * reuses the full verb tree. Execution STOPS at the first failing step (deterministic ordering: a
 * later step may depend on an earlier one). The step runner is injectable so tests drive the
 * outcomes without spawning a real subprocess.
 *
 * Creds-free: spawning the local `0` binary needs no credential; the steps themselves run the same
 * creds-free verbs the operator would.
 */

import { spawn } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** The result of running a single workflow step (one `0` sub-invocation). */
export interface StepResult {
  /** the raw step line as written in the workflow file (e.g. `learn https://example.com/feed`). */
  step: string;
  /** the step's exit code (0 = success). */
  exitCode: number;
  /** true iff `exitCode === 0`. */
  ok: boolean;
}

/** The aggregate result of running a workflow: every step's result + whether all succeeded. */
export interface WorkflowRunResult {
  /** per-step results, in file order (truncated at the first failure — later steps are skipped). */
  steps: StepResult[];
  /** true iff every executed step exited 0 AND no step was skipped by an earlier failure. */
  ok: boolean;
}

/** Runs one step (a `0` invocation, token-split) and resolves its exit code. Injectable for tests. */
export type StepRunner = (argv: string[], cwd: string) => Promise<number>;

/** Keep the checkout's TypeScript loader available even when the child runs in a separate data repo. */
function cliArgs(): string[] {
  const file = fileURLToPath(import.meta.url);
  const ext = path.extname(file);
  const entry = path.join(path.dirname(file), "bin", "run" + ext);
  // scripts/zero.mjs loads tsx in-process. Its compiled commands still import workspace source.
  // Published packages expose JavaScript and do not depend on the checkout's dev tooling.
  if (ext === ".ts" || import.meta.resolve("@ever-zero/core").endsWith(".ts")) {
    return ["--import", import.meta.resolve("tsx"), entry];
  }
  return [entry];
}

/**
 * The default {@link StepRunner}: spawn `node bin/run.js <...argv>` in `cwd` and resolve its exit
 * code. A spawn error (binary missing) resolves to exit code 127 so the workflow surfaces it as a
 * failed step rather than rejecting (FR-013).
 */
export const spawnStep: StepRunner = (argv, cwd) =>
  new Promise<number>((resolve) => {
    const child = spawn(process.execPath, [...cliArgs(), ...argv], {
      cwd,
      stdio: "inherit",
      shell: false,
    });
    child.on("error", () => resolve(127));
    child.on("close", (code) => resolve(code ?? 1));
  });

/**
 * Split a workflow step line into argv tokens. A step is a plain `0` invocation; we split on
 * whitespace (the workflow file is declarative data, not a shell — no quoting/expansion semantics).
 */
export function tokenizeStep(step: string): string[] {
  return step.split(/\s+/).filter((t) => t.length > 0);
}

/**
 * Run a workflow's steps IN ORDER, stopping at the first failure (a later step may depend on an
 * earlier one). Returns a per-step result list + an aggregate `ok`. Each step runs through the
 * injected {@link StepRunner} (default: spawn the `0` binary).
 *
 * @param steps the ordered step lines (already stripped of blanks/comments by the caller)
 * @param cwd   the working dir the steps run in (the Ever Zero repo root)
 * @param run   the step runner (default {@link spawnStep})
 */
export async function runWorkflow(
  steps: readonly string[],
  cwd: string,
  run: StepRunner = spawnStep,
): Promise<WorkflowRunResult> {
  const results: StepResult[] = [];
  for (const step of steps) {
    const argv = tokenizeStep(step);
    // A blank/whitespace-only step (defensive) is a no-op success — nothing to run.
    if (argv.length === 0) {
      results.push({ step, exitCode: 0, ok: true });
      continue;
    }
    const exitCode = await run(argv, cwd);
    const ok = exitCode === 0;
    results.push({ step, exitCode, ok });
    // Deterministic ordering: stop at the first failure so a dependent later step never runs on a
    // broken precondition. The remaining steps are simply absent from `results` (skipped).
    if (!ok) {
      return { steps: results, ok: false };
    }
  }
  return { steps: results, ok: true };
}
