/**
 * `0 rollback [<deployment>|status]` — instant revert: re-point production at a prior immutable
 * render, with NO rebuild (FR-003; §62: an alias re-point). Bare `rollback` reverts to the previous
 * production render; "nothing to roll back to" on first deploy. `0 rollback status` reports the
 * pending re-point op. Undoing a rollback is `0 promote`.
 *
 * One-shot + deterministic: exit code + machine-readable output, never a prompt (FR-013, §70.3).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveDeployOpsWithNodeFallback, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { RenderNotFoundError, DeployTargetNotProvisionedError } from "../ops/deploy-ops.js";
import { isEverOneNotFound } from "../ops/ever-one-session.js";

export default class Rollback extends EverCommand {
  static override summary = "Re-point production at a previous render instantly (no rebuild).";
  static override description =
    "Instant revert: re-points production at a prior immutable render, with NO rebuild (§62). Bare " +
    "`0 rollback` reverts to the previous production render; an explicit id reverts to that render. " +
    "`0 rollback status` reports the pending re-point. Undoing a rollback is `0 promote`. One-shot + " +
    "deterministic: exit code + machine-readable output, never a prompt (FR-013, §70.3).";
  static override examples = [
    "0 rollback             # revert to the previous production render",
    "0 rollback rnd_abc123  # revert to a specific render",
    "0 rollback status      # report the pending re-point",
  ];
  static override args = {
    deployment: Args.string({ description: "the render id (default: previous), or 'status'", required: false }),
  };
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Rollback);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo" }, 2);
    }

    try {
      // Resolve the deploy ops + run the status/re-point INSIDE the guard so a missing deploy provider
      // (the creds-free default: no DeployTarget bound) surfaces a TYPED `deploy-target-not-provisioned`
      // result + a clean exit, exactly like the sibling ops verbs (`alias`/`domains`/`logs`/`inspect`) —
      // never a bare stack trace leaking out of `oneShot` (one-shot honesty, §70.3, FR-013). The OSS
      // creds-free node fallback is wired in so a bare rollback reaches the real "nothing to roll back
      // to" (exit 3) / an explicit pruned id reaches render-not-found (exit 4) OUT-OF-BOX — exactly
      // like `0 deploy` (the fallback is used ONLY when the registry binds no target — additive).
      const ops = await resolveDeployOpsWithNodeFallback(ctx);

      if (args.deployment === "status") {
        const status = await ops.repointStatus();
        return this.ok({ phase: "rollback", action: "status", ...status, rebuilt: false });
      }

      // Bare → previous production render; explicit → that render. Re-point ONLY (FR-003, FR-004).
      await ops.rollback(args.deployment);
      return this.ok({
        phase: "rollback",
        deployment: args.deployment ?? "previous",
        rebuilt: false,
      });
    } catch (err) {
      if (err instanceof RenderNotFoundError) {
        return this.fail({ error: err.code, renderId: err.renderId, message: err.message }, 4);
      }
      if (err instanceof DeployTargetNotProvisionedError) {
        return this.fail({ error: err.code, message: err.message }, 1);
      }
      // Local "nothing to roll back to" — or Ever One's "no earlier ready deployment" (a hosted target).
      if (err instanceof Error && (err.message.startsWith("nothing to roll back to") || /no earlier ready deployment/i.test(err.message))) {
        return this.fail({ error: "nothing-to-roll-back-to", message: err.message }, 3);
      }
      // Ever One: an unknown deployment id is the not-found exit (4), like a pruned local render.
      if (args.deployment !== undefined && isEverOneNotFound(err, args.deployment)) {
        return this.fail({ error: "deployment-not-found", deployment: args.deployment, message: String(err) }, 4);
      }
      return this.fail({ error: "rollback-failed", message: String(err) }, 1);
    }
  }
}
