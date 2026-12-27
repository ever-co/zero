/**
 * `0 build` — snapshot the data repo into deployable artifacts (prebake tiers) (FR-006; §76.5).
 *
 * The CLI is the SURFACE; the runtime/DeployTarget is the engine. The REAL, no-infra half reads the
 * data repo + ever.yml and assembles the deterministic build PLAN — the routes the render WOULD
 * produce (cheap no-model content scan), the resolved deploy target + per-environment model, the
 * env-var references in scope, and any existing immutable render. The LIVE BAKE now runs too (gap
 * #3): the build invokes the real Nitro bake seam (`@ever-zero/deploy-node`'s `bakeNitroBundle` when the
 * target is installed; a dependency-free local bake otherwise) to produce a deployable bundle ON DISK
 * — so `0 build` reports a real `baked: true` artifact creds-free (§15.3 d). `--no-bake` emits the
 * plan only.
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { asEnvironment } from "../ops/environments.js";
import { runBuild, trafficHeadPolicyFromConfig } from "../ops/build-op.js";

export default class Build extends EverCommand {
  static override summary = "Snapshot the data repo into deployable artifacts (prebake tiers).";
  static override description =
    "Assembles the deterministic build PLAN (routes the render would produce, resolved target + " +
    "per-environment model, env-var references in scope, any existing render) from the data repo + " +
    "ever.yml — creds-free. The live bake into ever.output/ runs every plugin build hook and needs " +
    "the render engine.";
  static override examples = [
    "0 build                 # plan/bake for the default environment",
    "0 build --target preview",
    "0 build --local-bake    # force the dependency-free standalone bundle (skip the Nitro bake)",
  ];
  static override flags = {
    target: Flags.string({ description: "environment to plan the build for", options: ["production", "preview", "development"] }),
    "no-bake": Flags.boolean({ description: "emit the build plan only; skip the live bake", default: false }),
    "local-bake": Flags.boolean({
      description:
        "force the dependency-free local bake (a standalone web-standard fetch bundle) instead of the " +
        "Nitro bake, even when @ever-zero/deploy-node is installed",
      default: false,
    }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const { flags } = await this.parse(Build);
    const env = asEnvironment(flags.target);
    // REAL: assemble the deterministic plan AND invoke the live bake seam (Nitro when the deploy
    // target is installed; a dependency-free local bake otherwise) so the build produces a deployable
    // bundle ON DISK (gap #3, §15.3 d, FR-006). `--no-bake` emits the plan only. The bake is creds-
    // free + local: a Rollup/fs build over the committed Tier-0 heads — no DB, no network (FR-013).
    // `--local-bake` (or `EVER_BAKE_LOCAL=1`) forces the dependency-free standalone bundle, so an
    // operator can deterministically produce the creds-free fetch bundle even with the Nitro
    // toolchain installed (ADDITIVE — the default chain still prefers the Nitro bake otherwise).
    const localBake = flags["local-bake"] || process.env["EVER_BAKE_LOCAL"] === "1";
    // FR-012/FR-016: honor the operator-configured `traffic:` head policy from ever.yml so a declared
    // `traffic.policy.coverageTarget` / `maxRoutes` / `bakeBudgetMs` / `seed` actually bounds the baked
    // Tier-0 head. `undefined` (no `traffic:` block, or a malformed one) ⇒ the runtime's fixed default
    // head — the build path stays byte-identical unless the operator opts in (never fails on config).
    const headPolicy = trafficHeadPolicyFromConfig(ctx.config);
    const result = await runBuild(ctx.cwd, env, {
      bake: !flags["no-bake"],
      localBake,
      ...(headPolicy !== undefined ? { headPolicy } : {}),
    });
    return this.ok(result);
  }
}
