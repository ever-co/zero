/**
 * `0 status` — what is live and where (FR-027). Read-only.
 */

import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { assembleStatus } from "../status-ops.js";

export default class Status extends EverCommand {
  static override summary = "What is live and where.";
  static override description =
    "Reports the repo gate, the wired plugins, the resolved providers, the command surface, the " +
    "hosted-project link, the teaching-entry count, and the live deployment + alias. Read-only + " +
    "machine-readable (FR-027).";
  static override examples = ["0 status"];

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const teachingEntries = (await ctx.journal.list()).length;

    // ASSEMBLE the LOCAL status (read-only, creds-free): the repo gate + dir state, the wired plugins
    // and resolved providers (whether the kernel booted + whether an Agent resolved — Principle 8), the
    // command surface (what `0` can do — FR-030), the hosted-project link, and the teaching count. The
    // LIVE deployment + alias (the hosted leg) stays env-gated: no live source is wired here, so it is
    // reported NOT-FETCHED rather than fabricated. A host that wires a DeployTarget surfaces it.
    const report = await assembleStatus({
      isEverRepo: ctx.isEverRepo,
      dirState: ctx.repo.dirState,
      config: ctx.config,
      resolved: ctx.resolved,
      agent: ctx.agent,
      agentOffline: ctx.agentOffline,
      teachingEntries,
    });

    return this.ok(report);
  }
}
