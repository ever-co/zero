/**
 * `0 learn <file|url>` — ingest a doc or site as durable knowledge → content + skills
 * (FR-012, FR-016; §38.1 Table 30).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Learn extends TeachingEverCommand {
  static override summary = "Ingest a doc or site as durable knowledge (→ content + skills).";
  static override description =
    "Ingests a file or site as an INTENT; the model distils it into durable content plus a reusable " +
    "skill via a reviewable diff, and appends one ordered teaching-journal entry (FR-012, FR-016).";
  static override examples = [
    "0 learn ./docs/brand-guidelines.pdf",
    "0 learn https://example.com/help",
  ];
  static override args = {
    source: Args.string({ description: "a file path or URL to learn from", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "content+skills";
  protected readonly verbName = "learn";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Learn);
    // The intent string carries the source; the model ingests it into content + a skill.
    return this.teach(`learn from ${args.source}`, ctx);
  }
}
