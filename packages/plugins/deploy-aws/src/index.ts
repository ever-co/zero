/**
 * @ever-zero/deploy-aws — the AWS DeployTarget plugin (pricing Phase 5, plan §5.1).
 *
 * Provides the `aws` DeployTarget behind `DeployTargetRef` (exactly one target wins per environment,
 * §32), registers the shared `deploy` CLI command (the SAME entrypoint `/deploy` calls — FR-012),
 * and taps the sequential `deploy` lifecycle hook (§31 Listing 14). Adding this target needs NO core
 * edit — FR-015 of spec 010 licenses new cloud targets through the `DeployTargetRef` token seam.
 *
 * Host mapping (plan §5.1): Tier-0 → S3/CloudFront; Tier-1 → DynamoDB/ElastiCache; pipeline →
 * Lambda-container/ECS, built from the committed Nitro `node-server` bundle via the shared
 * `@ever-zero/deploy-container` bake. Honesty rule (NFR-006): `provisioning:{status:"pending"}` and the
 * `url` is OMITTED until the env-gated push actually returns it.
 *
 * Trace: FR-001/006/007/012/015, NFR-006/008, §31 Listing 14, §32; pricing plan §5.1.
 */

import {
  CommandPoint,
  type DeployCtx,
  DeployTargetRef,
  definePlugin,
  type Registrar,
} from "@ever-zero/plugin";
import type { DeployContext, DeployResult } from "@ever-zero/core";

import { AwsDeployTarget, awsTarget } from "./target.js";
import { CLOUD_TARGETS } from "./guard.js";

/**
 * Narrow the kernel's open lifecycle `DeployCtx` bag to the rich `DeployContext` this target needs,
 * validating the load-bearing `artifact` so a malformed context fails loudly here (NFR-008). Same
 * single-seam narrowing the standalone target uses; centralises the one `as` out of call sites.
 */
function asDeployContext(ctx: DeployCtx | undefined): DeployContext {
  const bag = ctx as Record<string, unknown> | undefined;
  if (!bag || typeof bag.artifact !== "object" || bag.artifact === null) {
    throw new Error(
      "0 deploy: no deploy context. Configure deploy.target in ever.yml " +
        `(cloud targets: ${CLOUD_TARGETS.join(", ")}).`,
    );
  }
  return bag as unknown as DeployContext;
}

/** The shared deploy entrypoint. BOTH `0 deploy` (CLI) and `/deploy` (console) call this (FR-012). */
export async function runDeploy(
  target: AwsDeployTarget,
  ctx: DeployContext,
): Promise<DeployResult> {
  return target.deploy(ctx);
}

/** The default AWS target instance the plugin provides. */
const awsTargetInstance: AwsDeployTarget = awsTarget();

export default definePlugin({
  name: "@ever-zero/deploy-aws",
  apply: "deploy",

  // (1) Provide the `aws` DeployTarget DIRECTLY behind `DeployTargetRef` (§32).
  provides: [{ ref: DeployTargetRef, impl: awsTargetInstance }],

  // (2) Register the shared `deploy` CLI command (also reached by the `/deploy` console action).
  register(reg: Registrar): void {
    reg.get(CommandPoint).add({
      name: "deploy",
      run: (...args: unknown[]): Promise<DeployResult> => {
        const ctx = args[0] as DeployContext | undefined;
        if (!ctx) {
          throw new Error(
            "0 deploy: no deploy context. Configure deploy.target in ever.yml " +
              `(cloud targets: ${CLOUD_TARGETS.join(", ")}).`,
          );
        }
        return runDeploy(awsTargetInstance, ctx);
      },
    });
  },

  // (3) Tap the sequential `deploy` lifecycle hook (kind: sequential — §31 Listing 14).
  hooks: {
    deploy: async (ctx): Promise<void> => {
      await runDeploy(awsTargetInstance, asDeployContext(ctx));
    },
  },
});

// --- Public re-exports (keep named exports stable for consumers and tests) ---
export {
  AwsDeployTarget,
  awsTarget,
  NITRO_AWS_PRESET,
  AWS_NEEDS,
  AWS_TIERS,
  AWS_CACHE_DRIVER,
  AWS_DEPLOY_URL_ENV,
  AWS_SECRET_ACCESS_KEY_ID,
  AWS_SECRET_SECRET_ACCESS_KEY,
} from "./target.js";
export {
  awsGuards,
  DeployGuardError,
  assertKnownTarget,
  assertPresetAllowed,
  AWS_TARGET,
  CLOUD_TARGETS,
} from "./guard.js";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";
