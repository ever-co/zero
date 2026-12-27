/**
 * `0 never "<text>"` — record a prohibition → .ever/instructions.md (FR-010, FR-016).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Never extends TeachingEverCommand {
  static override summary = "Record a prohibition (→ .ever/instructions.md).";
  static override description =
    "Records a PROHIBITION (never do this) into the durable guidance file as a reviewable diff, plus " +
    "one ordered teaching-journal entry (FR-010, FR-016). The hard-rule counterpart is `0 always`.";
  static override examples = [
    '0 never "promise a delivery date we have not confirmed"',
  ];
  static override args = {
    text: Args.string({ description: "the prohibition", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "instructions";
  protected readonly verbName = "never";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Never);
    return this.teach(args.text, ctx);
  }
}
