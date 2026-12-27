/**
 * `0 eval [--migration]` — run the golden evals (FR-022). Read-only.
 *
 * `--migration` runs the standing §24.2 corpus benchmark used by `0 migrate` (migration.contract
 * `MigrationOrchestrator.evaluate`).
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { runEvals } from "../eval-runner.js";

export default class Eval extends EverCommand {
  static override summary = "Run the golden evals.";
  static override description =
    "Runs the golden evals from .ever/evals/ and reports per-scenario scores. `--migration` runs " +
    "the standing §24.2 corpus benchmark used by `0 migrate`: the deterministic file-presence " +
    "scenarios PLUS the per-route content-parity benchmark (content diff + coverage vs the captured " +
    "original) when a .ever/evals/migration/parity/ corpus is authored. Read-only: evals never mutate the repo.";
  static override examples = [
    "0 eval",
    "0 eval --migration",
  ];
  static override flags = {
    migration: Flags.boolean({ description: "run the migration parity benchmark", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Eval);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // RUN the evals and report per-scenario scores. READ-ONLY: the runner only reads the data repo
    // (asserts files/keys exist or contain text) — it never mutates it. An empty corpus scores 0/0 (a
    // vacuous pass) so a fresh repo's `0 eval` is green; a failing scenario exits non-zero so `0 eval`
    // gates CI (FR-022). `--migration` selects the DETERMINISTIC §24.2 parity benchmark under
    // `.ever/evals/migration/` (the standing corpus `0 migrate`'s parity is checked against) instead of
    // the top-level golden floor — the flag now CHANGES which corpus runs, creds-free (no model call).
    const corpus = flags.migration ? "migration" : "golden";
    const report = await runEvals(ctx.cwd, corpus);
    const payload = {
      phase: "eval",
      migration: flags.migration,
      corpus,
      scores: report.scores,
      passed: report.passed,
      total: report.total,
      // The §24.2 content-parity + latency benchmark (FR-017), present only for `--migration` when a
      // parity corpus is authored — the per-route scores the owner sees (FR-020). Omitted otherwise.
      ...(report.parity ? { parity: report.parity } : {}),
    };
    return report.ok ? this.ok(payload) : this.fail(payload, 1);
  }
}
