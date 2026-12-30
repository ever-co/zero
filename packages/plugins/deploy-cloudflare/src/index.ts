/**
 * @ever-zero/deploy-cloudflare — the first-party DeployTarget for Cloudflare Workers.
 *
 * Runs the app as a **Worker**: Tier-0 from **Static Assets**, Tier-1 + the semantic cache in
 * **Workers KV**, packaged via the Nitro v3 cloudflare preset (the OpenNext/Workers approach,
 * §15.3 c, §37 Table 19, Refs 11/22). Optional CF zone-analytics ingest enriches the in-repo
 * traffic summary on a custom domain and falls back to the committed log on `*.workers.dev`
 * (FR-011, §8.1). A WASM fallback covers any NAPI-only dependency on Workers (NFR-008, L.5).
 *
 * The plugin `provides` the `DeployTargetRef` token (exactly one wins per environment, §32) and
 * taps the sequential `deploy` lifecycle hook (Listing 14) so `0 deploy` and the Ink console's
 * `/deploy` share one code path (FR-012). The vendor edge (Nitro CF preset, Wrangler-class
 * tooling, KV) lives ONLY here; the core stays vendor-free (NFR-007, §65.3 Listing 15).
 */

import { definePlugin, DeployTargetRef } from "@ever-zero/plugin";
import type { DeployCtx } from "@ever-zero/plugin";

import { cloudflareTarget, CLOUDFLARE_TARGET_NAME } from "./target.js";
import type { DeployContext, DeployResult } from "./contract.js";

/**
 * Narrow the kernel's open structural lifecycle bag (`DeployCtx`, an index-signature record) to the
 * rich, typed `DeployContext` the cloudflare target requires, validating the load-bearing `artifact`
 * so a malformed context fails loudly here rather than deep inside packaging (NFR-008). Centralizing
 * the narrowing keeps the `as` out of the call sites.
 *
 * M0 (DONE): the provider impl is now the rich `cloudflareTarget` directly (its `deploy(ctx)` is
 * fully typed). This helper remains only for the kernel's `deploy` LIFECYCLE hook, whose `DeployCtx`
 * is still the open structural bag (`@ever-zero/core` owns the rich provider socket; the lifecycle-ctx
 * type stays loose by design).
 */
function asDeployContext(ctx: DeployCtx | unknown): DeployContext {
  const bag = ctx as Record<string, unknown> | undefined;
  if (!bag || typeof bag.artifact !== "object" || bag.artifact === null) {
    throw new Error(
      `[deploy-cloudflare] no deploy context: a rich DeployContext (with a built artifact) must be ` +
        `supplied to the ${CLOUDFLARE_TARGET_NAME} deploy seam.`,
    );
  }
  return bag as unknown as DeployContext;
}

// --- Re-exports: the named surface this package owns (keep existing consumers working) -------
export {
  cloudflareTarget,
  createCloudflareDeployTarget,
  CLOUDFLARE_TARGET_NAME,
  CLOUDFLARE_NEEDS,
  CLOUDFLARE_NITRO_PRESET,
  CLOUDFLARE_OUTPUT_DIR,
  CLOUDFLARE_API_HOST,
  CLOUDFLARE_API_TOKEN_ENV,
  CLOUDFLARE_DEPLOY_URL_ENV,
  packageWorker,
  resolveDeployUrl,
  resolveProvisioning,
} from "./target.js";
export type {
  WorkerPackage,
  WorkerPublishOutcome,
  CloudflareDeployTarget,
  CloudflareDeployTargetOptions,
} from "./target.js";
// --- The REAL Worker artifact EMIT seam (creds-free Nitro cloudflare-module bake) -------------
export {
  bakeWorkerArtifact,
  staticPathFor as workerStaticPathFor,
  writeCloudflareDeployManifest,
  CLOUDFLARE_DEPLOY_MANIFEST,
} from "./bake-worker.js";
export type {
  BakedWorker,
  WorkerBakeOptions,
  CloudflareDeployManifest,
  CloudflareDeployPlan,
} from "./bake-worker.js";
export { CLOUDFLARE_TIERS } from "./tiers.js";
export { CLOUDFLARE_CACHE_DRIVER, kvMount, DEFAULT_KV_BINDING } from "./cache-kv.js";
export {
  assertNativeBinaryServable,
  selectWasmFallbacks,
  wasmFallbackFor,
  NoWasmFallbackError,
  WASM_FALLBACKS,
} from "./wasm-fallback.js";
export {
  cloudflareTrafficIngest,
  isWorkersDevDomain,
  normalizeZoneRow,
  adaptiveGroupToRow,
  // M3 (DONE): the row→artifact merge delegated to the runtime-owned `normalizeHostAnalytics` (FR-013).
  mergeZoneRowsIntoArtifact,
  ZONE_ANALYTICS_SECRET,
  ZONE_ANALYTICS_QUERY,
  CF_GRAPHQL_ENDPOINT,
  CF_ZONE_ID_ENV,
  ZONE_ANALYTICS_LOOKBACK_DAYS,
  ZONE_ANALYTICS_ROW_LIMIT,
} from "./zone-analytics.js";
export type { CfZoneAnalyticsRow } from "./zone-analytics.js";
// --- Data-repo watch edge (031-remote-watch-deploy, §15.3 c) -----------------------------------
export {
  createCloudflareWatchEdge,
  applyCloudflareAction,
  CLOUDFLARE_REVALIDATE_ROUTE,
  CLOUDFLARE_WATCH_SECRETS,
  CLOUDFLARE_INVALIDATION_DRIVER,
  DEFAULT_KV_BINDING as CLOUDFLARE_WATCH_KV_BINDING,
} from "./watch-edge.js";
export type { CloudflareWatchEdgeDeps, WorkersKvNamespace } from "./watch-edge.js";
// --- Data-repo revalidation RECEIVER (CR-4, 031 §15.3 c): the Worker-mounted HTTP endpoint ---------
export {
  handleRevalidateRequest,
  createCloudflareRevalidateReceiver,
  routeRevalidateRequest,
  keysForAction as revalidateKeysForAction,
  REVALIDATE_TOKEN_HEADER,
} from "./revalidate-receiver.js";
export type {
  RevalidateStatus,
  RevalidateResponseBody,
  RevalidateDecision,
  HandleRevalidateOptions,
  CloudflareRevalidateReceiver,
  CloudflareRevalidateReceiverDeps,
} from "./revalidate-receiver.js";
export {
  classify as classifyWatchDiff,
  decide as decideWatchAction,
  decideAction as decideWatchActionFromClassification,
  isRevalidate,
  isRebake,
  DEFAULT_STRUCTURAL_PATHS,
} from "./watch-contract.js";
export type {
  PushEvent,
  DiffClass,
  StructuralReason,
  DiffClassification,
  RevalidateAction,
  RebakeAction,
  ReRenderAction,
  WatchTarget,
  WatchTransport,
  WatchEdge,
  WatchSecrets,
  RouteDependencyGraph,
  ClassifyOptions,
  StructuralPathRule,
} from "./watch-contract.js";
export type {
  DeployTarget,
  DeployContext,
  DeployResult,
  DeployProvisioning,
  NotProvisionedReason,
  TierMapping,
  CacheDriverChoice,
  HostResourceNeeds,
  BuildArtifact,
  TrafficSummary,
  TrafficIngestAdapter,
} from "./contract.js";

/**
 * The plugin. `apply: "deploy"` scopes it to the deploy mode; it provides the DeployTarget and
 * taps the sequential `deploy` hook with the same single entrypoint both surfaces invoke (FR-012).
 *
 * M0 (DONE): `DeployTargetRef` is `ProviderRef<DeployTarget>` over the rich @ever-zero/core contract, so
 * the rich `cloudflareTarget` IS the provider impl directly — no loose `deploy(artifact, opts)`
 * adapter. The `deploy` lifecycle hook below drives the SAME target through the validated narrowing.
 */
const plugin = definePlugin({
  name: "@ever-zero/deploy-cloudflare",
  apply: "deploy",
  provides: [
    {
      ref: DeployTargetRef,
      impl: cloudflareTarget,
      lifetime: "singleton",
    },
  ],
  hooks: {
    /**
     * Sequential `deploy` hook — the resolved DeployTarget ships the artifact (Listing 14, §N.2).
     * The kernel-supplied `DeployCtx` is the rich `DeployContext` at runtime; we narrow + delegate.
     */
    async deploy(ctx): Promise<void> {
      const result: DeployResult = await cloudflareTarget.deploy(asDeployContext(ctx));
      // The result (host URL + tier mapping) is surfaced by the CLI/console caller (FR-012).
      void result;
    },
  },
});

export default plugin;

export { cloudflareImages } from "./images.js";
export { createCloudflarePageEdge, type CloudflarePageEdgeOptions } from "./page-edge.js";
