/**
 * `0 review` — run the self-improvement review/propose pass only (FR-022; §38.2, §44;
 * improvement-loop.contract.ts `ReviewCommand`). No production mutation: the only output is a
 * delivery-only PR against the data repo (propose, never push).
 */

import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { driveReview } from "../review-driver.js";

export default class Review extends EverCommand {
  static override summary = "Run the self-improvement review pass (propose-only, never push).";
  static override description =
    "Runs the Reviewer over the repo signals (traffic/evals/traces) and emits delivery-only " +
    "ImprovementProposals as reviewable PRs against the data repo. No production mutation: it " +
    "proposes, never pushes (FR-016, FR-022).";
  static override examples = ["0 review"];

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // The review's propose pass reaches the model (the offline provider when creds-free, Principle 8).
    if (ctx.agent === null) {
      return this.fail({ error: "no-agent", hint: "run `0 add <provider>` (Principle 8)" }, 2);
    }

    // RUN the runtime Reviewer over the repo's LOCAL signals (traffic/evals/traces) and emit
    // delivery-only ImprovementProposals (write-set ⊆ DeliveryWriteTarget; content is read-only to
    // it). The proposals are reviewable PRs, never a direct production mutation (FR-016). `proposals`
    // is now the REAL list the review produced, not an empty array.
    const run = await driveReview(ctx.cwd, ctx.agent);
    return this.ok({
      phase: "review",
      observed: {
        traffic: run.signals.traffic.length,
        evals: run.signals.evals.length,
        traces: run.signals.traces.length,
      },
      proposals: run.proposals,
      mutated: run.mutated,
    });
  }
}
