/**
 * `0 always "<text>"` — record a hard rule → .ever/instructions.md (FR-010, FR-016).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Always extends TeachingEverCommand {
  static override summary = "Record a hard rule (→ .ever/instructions.md).";
  static override description =
    "Records a HARD rule (always honoured) into the durable guidance file as a reviewable diff, plus " +
    "one ordered teaching-journal entry (FR-010, FR-016). Use `0 prefer` for a soft default and " +
    "`0 never` for the prohibition form.";
  static override examples = [
    '0 always "cite the source doc when stating a price"',
  ];
  static override args = {
    text: Args.string({ description: "the rule", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "instructions";
  protected readonly verbName = "always";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Always);
    return this.teach(args.text, ctx);
  }
}
