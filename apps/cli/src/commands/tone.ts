/**
 * `0 tone "<text>"` — record the rendering voice → .ever/instructions.md (FR-010, FR-016).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Tone extends TeachingEverCommand {
  static override summary = "Record the rendering voice (→ .ever/instructions.md).";
  static override description =
    "Records the rendering VOICE/tone into the durable guidance file as a reviewable diff, plus one " +
    "ordered teaching-journal entry (FR-010, FR-016). It shapes HOW renders read, not WHAT they say.";
  static override examples = [
    '0 tone "warm, plain-spoken, no jargon"',
  ];
  static override args = {
    text: Args.string({ description: "the tone/voice", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "instructions";
  protected readonly verbName = "tone";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Tone);
    return this.teach(args.text, ctx);
  }
}
