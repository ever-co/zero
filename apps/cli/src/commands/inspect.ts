/**
 * `0 inspect <deployment> [--logs]` — one deployment's metadata: the immutable render, routes, tier
 * mix, resolved providers, source commit (FR-010; §70.1). `--logs` includes the render/build log.
 * Read-only.
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveDeployOpsWithNodeFallback, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";

export default class Inspect extends EverCommand {
  static override summary = "Show one deployment's metadata: render, routes, tier mix, providers.";
  static override description =
    "Reports one deployment's metadata — the immutable render, routes, tier mix, resolved providers, " +
    "and source commit (§70.1). `--logs` includes the render/build log. Read-only.";
  static override examples = [
    "0 inspect dpl_abc123",
    "0 inspect dpl_abc123 --logs",
  ];
  static override args = {
    deployment: Args.string({ description: "the deployment id", required: true }),
  };
  static override flags = {
    logs: Flags.boolean({ description: "include the render/build log", default: false }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Inspect);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo" }, 2);
    }
    // Wire the OSS creds-free node fallback so `0 inspect` returns the local deploy's report
    // OUT-OF-BOX (like `0 deploy`); the fallback is used ONLY when the registry binds no target.
    const ops = await resolveDeployOpsWithNodeFallback(ctx);
    try {
      const report = await ops.inspect(args.deployment, { logs: flags.logs });
      return this.ok({ phase: "inspect", deployment: args.deployment, report });
    } catch (err) {
      return this.fail({ error: "inspect-failed", message: String(err) }, 1);
    }
  }
}
