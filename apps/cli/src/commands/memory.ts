/**
 * `0 memory <edit>` — edit the durable guidance file `.ever/instructions.md` directly (FR-025; the
 * named memory primitive both vendor CLIs make first-class). The explicit escape hatch: the default
 * path is *teach, the model edits* (NFR-008, Principle 2). It still writes DATA, never code (Principle 1).
 *
 * One-shot + deterministic: exit code + machine-readable output, never a prompt (FR-013, §70.3).
 */

import { Args } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { RepoMemoryOps } from "../memory-ops.js";

export default class Memory extends EverCommand {
  static override summary = "Edit the durable guidance file (.ever/instructions.md) directly.";
  static override description =
    "The explicit escape hatch: edits the durable guidance file directly, bypassing the default " +
    "*teach, the model edits* path (NFR-008, Principle 2). It still writes DATA, never code " +
    "(Principle 1). For the model-mediated path use the teaching verbs (`0 prefer`/`0 always`/...).";
  static override examples = [
    "0 memory \"Always use British spelling.\"",
  ];
  static override strict = false; // accept a free-text edit as the positional.
  static override args = {
    edit: Args.string({ description: "the guidance edit to record", required: true }),
  };

  protected override requiresBoot = false; // a direct guidance edit needs no kernel boot.

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Memory);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const memory = new RepoMemoryOps(ctx.cwd);
    await memory.memory(args.edit);
    return this.ok({ phase: "memory", target: ".ever/instructions.md", edit: args.edit });
  }
}
