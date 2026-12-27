/**
 * `0 alias <deployment> <domain>` — attach or move a custom or preview URL onto a deployment
 * (FR-011; §62). Delegates to `DeployTargetOps.alias` (an alias re-point). One-shot, deterministic.
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveDeployOpsWithNodeFallback, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";

export default class Alias extends EverCommand {
  static override summary = "Attach or move a custom/preview URL onto a deployment.";
  static override description =
    "Attaches or moves a custom/preview URL onto a deployment via the resolved DeployTarget — an " +
    "alias re-point (§62). One-shot + deterministic: exit code + machine-readable output (FR-013).";
  static override examples = [
    "0 alias dpl_abc123 staging.example.com",
  ];
  static override args = {
    deployment: Args.string({ description: "the deployment id", required: true }),
    domain: Args.string({ description: "the domain/alias to attach", required: true }),
  };
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Alias);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo" }, 2);
    }
    // Wire the OSS creds-free node fallback so `0 alias` re-points the local deployment OUT-OF-BOX
    // (like `0 deploy`); the fallback is used ONLY when the registry binds no target.
    const ops = await resolveDeployOpsWithNodeFallback(ctx);
    try {
      await ops.alias(args.deployment, args.domain);
      return this.ok({ phase: "alias", deployment: args.deployment, domain: args.domain });
    } catch (err) {
      return this.fail({ error: "alias-failed", message: String(err) }, 1);
    }
  }
}
