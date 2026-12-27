/**
 * `0 check` — diagnostics (FR-027). Read-only. Reports the resolved command surface, the repo
 * gate, and whether an AgentProvider is bound — a machine-readable health snapshot (FR-030).
 */

import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { COMMAND_SURFACE } from "../command-surface.js";

export default class Check extends EverCommand {
  static override summary = "Diagnostics: repo gate, resolved providers, command surface.";
  static override description =
    "Read-only health snapshot: the repo gate + directory state, the resolved AgentProvider + boot " +
    "state, any degraded providers, and the resolved core verb surface. Machine-readable so another " +
    "agent can drive `0` (FR-027, FR-030).";
  static override examples = ["0 check"];
  static override aliases = ["doctor"];

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const diagnostics = {
      isEverRepo: ctx.isEverRepo,
      dirState: ctx.repo.dirState,
      detectedApp: ctx.repo.detectedApp,
      // `agentResolved` means a REAL, model-backed AgentProvider resolved — NOT the creds-free offline
      // floor (which is always available inside a repo). `agentOffline` tells them apart so the operator
      // sees at a glance whether `0` is running model-backed or on the deterministic offline floor
      // (Principle 8): the teaching family works either way, but only a real provider does inference.
      agentResolved: ctx.agent !== null && !ctx.agentOffline,
      agentOffline: ctx.agentOffline,
      booted: ctx.resolved !== null,
      degraded: ctx.resolved?.degraded ?? [],
      coreVerbs: COMMAND_SURFACE.filter((v) => v.register === "verb").map((v) => v.name),
    };
    return this.ok(diagnostics);
  }
}
