/**
 * `0 validate` — check the data repo against its schemas + flag stale/contradictory facts (FR-026).
 * READ-ONLY: it MUST NOT mutate the repo (`mutated: false`, Principle 5, Principle 3).
 *
 * One-shot + deterministic: a non-zero exit code when validation finds problems, machine-readable
 * output, never a prompt (FR-013, §70.3, acceptance #16).
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { RepoMemoryOps } from "../memory-ops.js";

export default class Validate extends EverCommand {
  static override summary = "Check the data repo vs schemas; flag stale/contradictory facts (read-only).";
  static override description =
    "Checks the data repo against its schemas and flags stale or contradictory facts. READ-ONLY: it " +
    "never mutates the repo (`mutated: false`). A non-empty problem set exits non-zero so it gates " +
    "CI (FR-026, Principle 5).";
  static override examples = ["0 validate"];
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected override requiresBoot = false; // validation reads the repo; it needs no kernel boot.

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    await this.parse(Validate);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const memory = new RepoMemoryOps(ctx.cwd);
    const report = await memory.validate();
    const problems =
      report.schemaErrors.length + report.staleFacts.length + report.contradictions.length;
    const payload = { phase: "validate", ...report };
    // Read-only: mutated is always false. A non-empty problem set is a non-zero exit (CI gate).
    return problems === 0 ? this.ok(payload) : this.fail(payload, 1);
  }
}
