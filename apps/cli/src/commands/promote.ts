/**
 * `0 promote <deployment|status>` — re-point the production alias at an EXISTING immutable render,
 * with NO rebuild (FR-002; §62: promote/rollback are alias re-points). Undoing a rollback IS a
 * promote. `0 promote status` reports the pending re-point op.
 *
 * One-shot + deterministic: exits with a status code, prints machine-readable output, never opens a
 * prompt (FR-013, §70.3).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveDeployOpsWithNodeFallback, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { RenderNotFoundError, DeployTargetNotProvisionedError } from "../ops/deploy-ops.js";
import { isEverOneNotFound } from "../ops/ever-one-session.js";

export default class Promote extends EverCommand {
  static override summary = "Re-point production at an existing render without rebuilding.";
  static override description =
    "Re-points the production alias at an EXISTING immutable render, with NO rebuild (§62). Undoing " +
    "a `0 rollback` is a promote. `0 promote status` reports the pending re-point op. One-shot + " +
    "deterministic: exit code + machine-readable output, never a prompt (FR-013, §70.3).";
  static override examples = [
    "0 promote rnd_abc123   # re-point production at this render",
    "0 promote status       # report the pending re-point",
  ];
  static override args = {
    deployment: Args.string({ description: "the render id to promote, or 'status'", required: true }),
  };
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Promote);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo" }, 2);
    }

    try {
      // Resolve the deploy ops + run the status/re-point INSIDE the guard so a missing deploy provider
      // (the creds-free default: no DeployTarget bound) surfaces a TYPED `deploy-target-not-provisioned`
      // result + a clean exit, exactly like the sibling ops verbs (`alias`/`domains`/`logs`/`inspect`) —
      // never a bare stack trace leaking out of `oneShot` (one-shot honesty, §70.3, FR-013). The OSS
      // creds-free node fallback is wired in so `0 promote <id>` reaches the real render-not-found
      // guard (exit 4 on a pruned id) / the re-point OUT-OF-BOX — like `0 deploy` (additive: the
      // fallback is used ONLY when the registry binds no target).
      const ops = await resolveDeployOpsWithNodeFallback(ctx);

      if (args.deployment === "status") {
        const status = await ops.repointStatus();
        return this.ok({ phase: "promote", action: "status", ...status, rebuilt: false });
      }

      // Re-point ONLY — no rebuild entry point on this path (FR-002, FR-004).
      await ops.promote(args.deployment);
      return this.ok({
        phase: "promote",
        deployment: args.deployment,
        rebuilt: false,
        prodDomainReassigned: true, // promote re-enables production-domain auto-assignment (FR-002).
      });
    } catch (err) {
      if (err instanceof RenderNotFoundError) {
        return this.fail({ error: err.code, renderId: err.renderId, message: err.message }, 4);
      }
      if (err instanceof DeployTargetNotProvisionedError) {
        return this.fail({ error: err.code, message: err.message }, 1);
      }
      // Ever One: an unknown deployment id is the not-found exit (4), like a pruned local render.
      if (isEverOneNotFound(err, args.deployment)) {
        return this.fail({ error: "deployment-not-found", deployment: args.deployment, message: String(err) }, 4);
      }
      return this.fail({ error: "promote-failed", message: String(err) }, 1);
    }
  }
}
