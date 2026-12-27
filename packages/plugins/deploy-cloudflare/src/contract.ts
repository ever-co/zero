/**
 * @ever-zero/deploy-cloudflare — the DeployTarget provider socket (the rich, core-owned contract).
 *
 * M0 (DONE): the RICH `DeployTarget` capability + `TierMapping` + `DeployContext`/`DeployResult`
 * now live in `@ever-zero/core` (the vendor-free provider socket, §65.3 Listing 15). This module
 * re-exports them so the cloudflare target implements the ONE shared contract — no local fork.
 * `DeployTargetRef` (in `@ever-zero/plugin`) is `ProviderRef<DeployTarget>` over this same shape, so the
 * plugin provides `cloudflareTarget` directly behind the token (see ./index.ts) with no
 * loose-placeholder adapter.
 *
 * The named exports below (including the `TrafficRoute` alias) are kept identical to the prior local
 * mirror so every internal importer (`target.ts`, `bake-worker.ts`, `cache-kv.ts`, `tiers.ts`,
 * `zone-analytics.ts`, `watch-*`, the index re-export) keeps working unchanged — only the SOURCE
 * of these types moved into `@ever-zero/core`.
 *
 * Trace: FR-001..FR-015, NFR-001..NFR-008; §15.3, §37/Table 19, §72.6, §8.1, §N.2,
 * §31 Listing 14, Appendix L.1/L.4/L.5, Refs 11/22/23.
 */

import type { TrafficRow } from "@ever-zero/core";

/**
 * One normalised demand row produced by a host-analytics ingest (a partial summary route).
 * Kept as a LOCAL ALIAS of `@ever-zero/core`'s `TrafficRow` so this package's prior `TrafficRoute`
 * export name (consumed by `zone-analytics.ts`) is unchanged — only the source moved.
 */
export type TrafficRoute = TrafficRow;

export type {
  DeployTarget,
  DeployContext,
  DeployResult,
  DeployProvisioning,
  NotProvisionedReason,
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
  DeployGuards,
} from "@ever-zero/core";
