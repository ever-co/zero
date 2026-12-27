/**
 * `0 workflow <name>` — run a defined DETERMINISTIC routine from `.ever/workflows/`
 * (FR-018; §38.2 Table 31). Distinct from a `loop` (autonomous): a workflow is defined steps
 * (e.g. learn → regenerate → eval → deploy).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { runWorkflow } from "../workflow-runner.js";

export default class Workflow extends EverCommand {
  static override summary = "Run a defined deterministic routine from .ever/workflows/.";
  static override description =
    "Runs a DETERMINISTIC routine defined in .ever/workflows/<name>.yml as ordered `0` steps (e.g. " +
    "learn → regenerate → eval → deploy). Distinct from `0 loop` (autonomous): a workflow is fixed " +
    "steps, declarative data (Principle 1), not a model-driven search (FR-018).";
  static override examples = [
    "0 workflow nightly-refresh   # runs .ever/workflows/nightly-refresh.yml",
  ];
  static override args = {
    name: Args.string({ description: "the workflow name", required: true }),
  };
  static override flags = {
    "dry-run": Flags.boolean({
      description: "parse + list the steps without executing them",
      default: false,
    }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Workflow);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // The name addresses a file under .ever/workflows/ — reject path separators / traversal so a
    // crafted name can never read outside the workflows dir (a one-shot verb must stay confined).
    if (!isSafeWorkflowName(args.name)) {
      return this.fail(
        { error: "bad-workflow-name", name: args.name, hint: "use a plain name (letters, digits, -, _, .) — no path separators" },
        2,
      );
    }
    const file = path.join(ctx.cwd, ".ever", "workflows", `${args.name}.yml`);
    let steps: string[] = [];
    try {
      const raw = await fs.readFile(file, "utf8");
      // A workflow file is declarative (Principle 1); each non-empty line is a `0` invocation.
      steps = raw.split("\n").map((l) => l.trim()).filter((l) => l.length > 0 && !l.startsWith("#"));
    } catch {
      return this.fail({ error: "workflow-not-found", name: args.name, expected: file }, 2);
    }
    // `--dry-run`: surface the parsed steps without executing them (so another agent can inspect the
    // routine, FR-030). The list is the result; nothing runs.
    if (flags["dry-run"]) {
      return this.ok({ phase: "workflow", name: args.name, dryRun: true, steps });
    }
    // EXECUTE each step as a `0` sub-invocation IN ORDER (deterministic), collecting per-step
    // results. Execution stops at the first failure so a dependent later step never runs on a broken
    // precondition; a non-zero workflow exit propagates the failure (FR-018, FR-013).
    const run = await runWorkflow(steps, ctx.cwd);
    const payload = { phase: "workflow", name: args.name, steps, results: run.steps };
    return run.ok ? this.ok(payload) : this.fail(payload, 1);
  }
}

/**
 * A workflow name must address a single file directly under `.ever/workflows/` — it may contain
 * letters, digits, dash, underscore, and dot, but NO path separators and no `..` traversal segment.
 *
 * Exported so the guard is unit-testable independently of oclif's command runner.
 *
 * @example isSafeWorkflowName("nightly-refresh")  // true
 * @example isSafeWorkflowName("../secrets")        // false
 * @example isSafeWorkflowName("a/b")               // false
 */
export function isSafeWorkflowName(name: string): boolean {
  if (name.length === 0 || name === "." || name === "..") return false;
  if (name.includes("/") || name.includes("\\")) return false;
  if (name.split(".").some((seg) => seg === "..")) return false;
  return /^[A-Za-z0-9._-]+$/.test(name);
}
