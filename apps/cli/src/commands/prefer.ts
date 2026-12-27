/**
 * `0 prefer "<text>"` — record a soft preference → .ever/instructions.md (FR-010, FR-016).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Prefer extends TeachingEverCommand {
  static override summary = "Record a soft preference (→ .ever/instructions.md).";
  static override description =
    "Records a SOFT preference (a default the model may override with reason) into the durable " +
    "guidance file as a reviewable diff, plus one ordered teaching-journal entry (FR-010, FR-016). " +
    "Use `0 always` for a hard rule.";
  static override examples = [
    '0 prefer "lead with the customer benefit, then the feature"',
  ];
  static override args = {
    text: Args.string({ description: "the preference", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "instructions";
  protected readonly verbName = "prefer";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Prefer);
    return this.teach(args.text, ctx);
  }
}
