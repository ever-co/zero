/**
 * `0 content <action>` — import/validate DATA in the repo non-interactively (FR-009).
 *
 * v2: there is NO `0 content update` direct-write action. The explicit escape hatch for editing
 * durable guidance directly is now `0 memory <edit>` (FR-025, NFR-008); every fact edit routes
 * through the model (the teaching verbs). `0 content` covers only bulk DATA import + a read-only
 * schema check — it still writes DATA, never code (Principle 1).
 *
 * action ∈ import | validate
 */

import { Args } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { importContent, validateContent } from "../content-ops.js";

const ACTIONS = ["import", "validate"] as const;

export default class Content extends EverCommand {
  static override summary = "Import or validate data in the repo non-interactively.";
  static override description =
    "Bulk-imports DATA records (markdown/yaml/json) or runs a read-only schema check against " +
    "content/. It writes DATA, never code (Principle 1). There is intentionally no `content update` " +
    "direct-write — to edit durable guidance directly use `0 memory <edit>` (FR-009, FR-025).";
  static override examples = [
    "0 content import ./data/products.csv",
    "0 content validate",
  ];
  static override strict = false;
  static override args = {
    action: Args.string({ description: "import | validate", required: true, options: [...ACTIONS] }),
    target: Args.string({ description: "the content path or source", required: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Content);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }

    if (args.action === "validate") {
      // READ-ONLY schema check over content/ — it writes nothing (Principle 5). A schema error exits
      // non-zero so `0 content validate` gates CI; a well-formed (or empty) content/ is a clean pass.
      const report = await validateContent(ctx.cwd);
      const payload = {
        phase: "content" as const,
        action: "validate" as const,
        checked: report.checked,
        errors: report.errors,
        mutated: report.mutated,
      };
      return report.ok ? this.ok(payload) : this.fail(payload, 1);
    }

    // import — BULK-IMPORT data records into content/ via local fs, committed as ONE reviewable DATA
    // diff through the Git data-plane (Principle 1). A missing target is a clear error (FR-002).
    if (args.target === undefined) {
      return this.fail(
        { error: "missing-source", hint: "pass a file or directory: `0 content import ./data/`" },
        2,
      );
    }
    const result = await importContent({ cwd: ctx.cwd, git: ctx.git, source: args.target });
    return this.ok(
      {
        phase: result.phase,
        action: result.action,
        target: args.target,
        imported: result.imported,
        files: result.files,
        count: result.files.length,
      },
      result.commit || undefined,
    );
  }
}
