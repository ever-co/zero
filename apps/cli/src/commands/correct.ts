/**
 * `0 correct "<text>"` — fix a wrong belief → the relevant content (FR-010, FR-016).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Correct extends TeachingEverCommand {
  static override summary = "Fix a wrong belief (→ the relevant content).";
  static override description =
    "Submits the correction as an INTENT; the model locates the wrong belief, proposes a reviewable " +
    "diff that fixes it, and appends one ordered teaching-journal entry (FR-010, FR-016).";
  static override examples = [
    '0 correct "Pricing is per-seat, not per-org."',
    '0 correct "Support is 24/7, not business hours."',
  ];
  static override args = {
    text: Args.string({ description: "the correction", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "content";
  protected readonly verbName = "correct";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Correct);
    return this.teach(args.text, ctx);
  }
}
