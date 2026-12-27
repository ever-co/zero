/**
 * `0 forget "<text>"` — retract stale knowledge → removed from content (FR-010, FR-016).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Forget extends TeachingEverCommand {
  static override summary = "Retract stale knowledge (→ removed from content).";
  static override description =
    "Submits the retraction as an INTENT; the model removes the stale knowledge from content via a " +
    "reviewable diff and appends one ordered teaching-journal entry (FR-010, FR-016).";
  static override examples = [
    '0 forget "the legacy free tier"',
    '0 forget "the discontinued Starter plan"',
  ];
  static override args = {
    text: Args.string({ description: "what to forget", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "content";
  protected readonly verbName = "forget";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Forget);
    return this.teach(args.text, ctx);
  }
}
