/**
 * @ever-zero/deploy-kubernetes — the BYO-Kubernetes DeployTarget plugin (pricing Phase 6, plan §5.1 row 4).
 *
 * Provides the `kubernetes` DeployTarget behind `DeployTargetRef` (exactly one target wins per
 * environment, §32), registers the shared `deploy` CLI command (the SAME entrypoint `/deploy` calls
 * — FR-012), and taps the sequential `deploy` lifecycle hook (§31 Listing 14). Adding this target
 * needs NO core edit — FR-015 of spec 010 licenses new cloud/k8s targets through the `DeployTargetRef`
 * token seam.
 *
 * Host mapping (plan §5.1 row 4): the request pipeline runs as a container in a Deployment behind an
 * Ingress/CDN, built from the committed Nitro `node-server` bundle via the shared
 * `@ever-zero/deploy-container` bake; Tier-1 + cache on an in-cluster PVC-backed Redis. BRING-YOUR-OWN
 * cluster: the customer's cluster is supplied via the `KUBECONFIG` secret (by NAME, Principle 9), so
 * the framework plugin owns no nodes and carries no billing — the Platform charges only the thin
 * control-plane fee (pricing Phase 6, D3). Honesty rule (NFR-006): `provisioning:{status:"pending"}`
 * and the `url` is OMITTED until the env-gated apply actually returns the Ingress host.
 *
 * Trace: FR-001/006/007/012/015, NFR-006/008, §31 Listing 14, §32; pricing plan §5.1 row 4.
 */

import {
  CommandPoint,
  type DeployCtx,
  DeployTargetRef,
  definePlugin,
  type Registrar,
} from "@ever-zero/plugin";
import type { DeployContext, DeployResult } from "@ever-zero/core";

import { KubernetesDeployTarget, kubernetesTarget } from "./target.js";
import { CLOUD_TARGETS } from "./guard.js";

/** Narrow the kernel's open lifecycle `DeployCtx` bag to the rich `DeployContext` (validates artifact). */
function asDeployContext(ctx: DeployCtx | undefined): DeployContext {
  const bag = ctx as Record<string, unknown> | undefined;
  if (!bag || typeof bag.artifact !== "object" || bag.artifact === null) {
    throw new Error(
      "0 deploy: no deploy context. Configure deploy.target in ever.yml " +
        `(cloud/k8s targets: ${CLOUD_TARGETS.join(", ")}).`,
    );
  }
  return bag as unknown as DeployContext;
}

/** The shared deploy entrypoint. BOTH `0 deploy` (CLI) and `/deploy` (console) call this (FR-012). */
export async function runDeploy(
  target: KubernetesDeployTarget,
  ctx: DeployContext,
): Promise<DeployResult> {
  return target.deploy(ctx);
}

/** The default BYO-Kubernetes target instance the plugin provides. */
const kubernetesTargetInstance: KubernetesDeployTarget = kubernetesTarget();

export default definePlugin({
  name: "@ever-zero/deploy-kubernetes",
  apply: "deploy",

  // (1) Provide the `kubernetes` DeployTarget DIRECTLY behind `DeployTargetRef` (§32).
  provides: [{ ref: DeployTargetRef, impl: kubernetesTargetInstance }],

  // (2) Register the shared `deploy` CLI command (also reached by the `/deploy` console action).
  register(reg: Registrar): void {
    reg.get(CommandPoint).add({
      name: "deploy",
      run: (...args: unknown[]): Promise<DeployResult> => {
        const ctx = args[0] as DeployContext | undefined;
        if (!ctx) {
          throw new Error(
            "0 deploy: no deploy context. Configure deploy.target in ever.yml " +
              `(cloud/k8s targets: ${CLOUD_TARGETS.join(", ")}).`,
          );
        }
        return runDeploy(kubernetesTargetInstance, ctx);
      },
    });
  },

  // (3) Tap the sequential `deploy` lifecycle hook (kind: sequential — §31 Listing 14).
  hooks: {
    deploy: async (ctx): Promise<void> => {
      await runDeploy(kubernetesTargetInstance, asDeployContext(ctx));
    },
  },
});

// --- Public re-exports (keep named exports stable for consumers and tests) ---
export {
  KubernetesDeployTarget,
  kubernetesTarget,
  NITRO_KUBERNETES_PRESET,
  KUBERNETES_NEEDS,
  KUBERNETES_TIERS,
  KUBERNETES_CACHE_DRIVER,
  KUBERNETES_DEPLOY_URL_ENV,
  KUBERNETES_SECRET_KUBECONFIG,
} from "./target.js";
export {
  kubernetesGuards,
  DeployGuardError,
  assertKnownTarget,
  assertPresetAllowed,
  KUBERNETES_TARGET,
  CLOUD_TARGETS,
} from "./guard.js";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";
