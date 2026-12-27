/**
 * `0 fact "<text>"` — teach a fact; the model files it where it belongs → content
 * (FR-010, FR-011, FR-016; §38.1 Table 30).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Fact extends TeachingEverCommand {
  static override summary = "Teach a fact — the model files it where it belongs (→ content).";
  static override description =
    "Submits the fact as an INTENT to the resolved model, which proposes a reviewable diff into the " +
    "right content file and appends one ordered teaching-journal entry. It never hand-writes a field " +
    "(intent-not-CRUD, NFR-002).";
  static override examples = [
    '0 fact "We ship to 23 countries."',
    '0 fact "The SF office moved to 500 Howard St."',
  ];
  static override args = {
    text: Args.string({ description: "the fact to teach", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "content";
  protected readonly verbName = "fact";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Fact);
    return this.teach(args.text, ctx);
  }
}
