/**
 * @ever-zero/deploy-vercel — the rich DeployTarget contract.
 *
 * M0 (DONE): the authoritative shapes now live in `@ever-zero/core` (the vendor-free provider socket,
 * §65.3 Listing 15). This module re-exports them so the Vercel target implements the ONE shared
 * contract — no local fork. `DeployTargetRef` (in `@ever-zero/plugin`) is `ProviderRef<DeployTarget>`
 * over this same shape, so the plugin provides `vercelTarget()` directly behind the token (see
 * ./index.ts) with no loose-placeholder adapter.
 *
 * `DeployTargetContract` is kept as a LOCAL ALIAS of `@ever-zero/core`'s `DeployTarget` so the existing
 * named export (used by `target.ts` + the index re-export) stays stable — only the SOURCE moved.
 *
 * Trace: data-model.md, contracts/deploy-target.ts; §15.3, §37/Table 19, §72.6, §8.1, §N.2.
 */

import type { DeployTarget } from "@ever-zero/core";

/**
 * The provider every deploy-* plugin implements (FR-001). Local alias of the core `DeployTarget`
 * socket, kept so this package's prior `DeployTargetContract` export name is unchanged.
 */
export type DeployTargetContract = DeployTarget;

export type {
  DeployTarget,
  TierMapping,
  CacheDriverChoice,
  DeployPreset,
  HostResourceNeeds,
  PrebakedRoute,
  BuildArtifact,
  TrafficRow,
  TrafficSummary,
  TrafficIngestAdapter,
  SecretsResolver,
  DeployContext,
  DeployResult,
  DeployProvisioning,
  NotProvisionedReason,
  DeployGuards,
} from "@ever-zero/core";
