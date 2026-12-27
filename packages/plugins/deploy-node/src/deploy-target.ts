/**
 * @ever-zero/deploy-node — the typed `DeployTarget` domain contract.
 *
 * M3 (DONE): the RICH `DeployTarget` capability + `DeployContext`/`DeployResult` + `TierMapping`
 * now live in `@ever-zero/core` (the vendor-free provider socket, §65.3 Listing 15). This module
 * re-exports them from there so the `node` target implements the ONE shared contract — no local
 * fork. `DeployTargetRef` (in `@ever-zero/plugin`) is `ProviderRef<DeployTarget>` over this same shape,
 * so the plugin provides its rich target directly behind the token (see ./index.ts) with no
 * loose-placeholder adapter.
 *
 * The named exports below are kept identical to the prior local mirror so every internal importer
 * (`target.ts`, `bake.ts`, `cache.ts`, `guard.ts`, `watch-*`, the index re-export, tests) keeps
 * working unchanged — only the SOURCE of these types moved into `@ever-zero/core`.
 *
 * Trace: FR-001..FR-015, NFR-001..NFR-008; §15.3, §37/Table 19, §72.6, §8.1, §N.2,
 * §31 Listing 14, Appendix L.1/L.4/L.5.
 */

export type {
  TierMapping,
  CacheDriverChoice,
  DeployPreset,
  HostResourceNeeds,
  BuildArtifact,
  TrafficSummary,
  TrafficIngestAdapter,
  DeployContext,
  DeployResult,
  DeployTarget,
  DeployGuards,
} from "@ever-zero/core";
