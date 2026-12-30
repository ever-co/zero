/**
 * @ever-zero/deploy-vercel — DeployTarget for Vercel: Build Output API + Fluid Compute + ISR (§15.3 b).
 *
 * The site is built on Node and packaged through the Nitro `vercel` preset into a `.vercel/output/`
 * Build Output API tree: prebaked Tier-0 ships as static output, the request pipeline runs on Fluid
 * Compute (full Node, reused instances, low cold-start), and Tier-1 maps to ISR / the data cache.
 * The cache driver is orthogonal (CacheProvider owns semantics); the deploy reads only committed
 * data + committed traffic and never reaches a production DB (FR-004, FR-013, NFR-007).
 *
 * This plugin `provides` the `DeployTargetRef` token and taps the sequential `deploy` lifecycle
 * hook, invoked identically by `0 deploy` and the Ink console's `/deploy` (FR-012).
 *
 * Until the full rich DeployTarget contract migrates into `@ever-zero/core` (today the token selects the
 * loose structural placeholder `DeployTarget`), the provider `impl` is a thin adapter onto the real
 * `VercelDeployTarget`; the rich target stays exported for the lifecycle hook + tests.
 */

import { definePlugin, DeployTargetRef } from "@ever-zero/plugin";
import type { DeployCtx } from "@ever-zero/plugin";

import type {
  BuildArtifact,
  DeployContext,
  DeployResult,
  DeployTargetContract,
} from "./contract.js";
import { vercelTarget } from "./target.js";

/**
 * Narrow the kernel's open structural lifecycle bag (`DeployCtx`, an index-signature record) to the
 * rich, typed `DeployContext` the Vercel target requires, validating the load-bearing `artifact` so
 * a malformed context fails loudly here rather than deep inside packaging (NFR-008). This is the ONE
 * seam where the loose lifecycle ctx becomes typed; centralizing it keeps the `as` out of call sites.
 *
 * M0 (DONE): the provider impl is now the rich `vercelTarget()` directly (its `deploy(ctx)` is fully
 * typed). This helper remains only for the kernel's `deploy` LIFECYCLE hook, whose `DeployCtx` is
 * still the open structural bag (`@ever-zero/core` owns the rich provider socket; the lifecycle-ctx type
 * stays loose by design).
 */
function asDeployContext(ctx: DeployCtx | unknown): DeployContext {
  const bag = ctx as Record<string, unknown> | undefined;
  /* v8 ignore start -- defense-in-depth: this is the ONLY call site of asDeployContext (the deploy
     hook below), and that call is itself guarded by `artifact && artifact.builtFromRepoOnly === true`,
     so a context lacking a valid `artifact` object never reaches here. The throw is an unreachable
     invariant guard kept for the seam's standalone contract; no real input can trigger it. */
  if (!bag || typeof bag.artifact !== "object" || bag.artifact === null) {
    throw new Error(
      "[deploy-vercel] no deploy context: a rich DeployContext (with a built artifact) must be " +
        "supplied to the vercel deploy seam.",
    );
  }
  /* v8 ignore stop */
  return bag as unknown as DeployContext;
}

// --- Re-exports: the real contract + building blocks (named exports kept stable) ---------------
export {
  VercelDeployTarget,
  vercelTarget,
  VERCEL_NEEDS,
  NITRO_VERCEL_PRESET,
  VERCEL_DEPLOY_URL_ENV,
} from "./target.js";
export { VERCEL_TIERS, isVercelStaticTier0 } from "./tiers.js";
export {
  planBuildOutput,
  writeBuildOutput,
  emitBuildOutput,
  staticPathFor,
  renderEntrySource,
  renderRevalidateEntrySource,
  OUTPUT_DIR,
  RENDER_FUNCTION,
  REVALIDATE_FUNCTION,
  REVALIDATE_ROUTE,
  REVALIDATE_BYPASS_TOKEN_ENV,
  NITRO_VERCEL_HANDLER_EXPORT,
  DEFAULT_ISR_REVALIDATE_SECONDS,
} from "./build-output.js";
// --- Data-repo revalidation RECEIVER (CR-3/CR-4, 031 §62): the framework 401/400/200 handler -------
// NOTE: `REVALIDATE_TOKEN_HEADER` is already re-exported from ./watch-edge.js (same constant value);
// the receiver's copy is intentionally NOT re-exported here to avoid a duplicate-identifier clash.
export { handleRevalidateRequest } from "./revalidate-receiver.js";
export type {
  RevalidateStatus,
  RevalidateResponseBody,
  RevalidateDecision,
  HandleRevalidateOptions,
} from "./revalidate-receiver.js";
export type {
  BuildOutputPlan,
  EmittedFile,
  VercelOutputConfig,
  VercelRoute,
  VercelFunctionConfig,
} from "./build-output.js";
// --- In-package Nitro bake (re-audit #6, §15.3 b) ----------------------------------------------
export {
  bakeVercelBundle,
  assertNonEmptyBundle,
  NITRO_VERCEL_PRESET as NITRO_VERCEL_BAKE_PRESET,
  VERCEL_FALLBACK_FUNCTION,
  VERCEL_FUNCTION_ENTRY,
} from "./bake.js";
export type { BakeVercelOptions, BakedVercelBundle } from "./bake.js";
export {
  assertPresetAllowed,
  assertNativeBinaryServable,
  assertKnownTarget,
  vercelGuards,
  DeployGuardError,
  FIRST_PARTY_TARGETS,
  VERCEL_TARGET,
} from "./guard.js";
export {
  vercelAnalyticsIngest,
  normalizeVercelPoint,
  VERCEL_ANALYTICS_HOST,
  VERCEL_TOKEN_SECRET,
} from "./analytics.js";
// --- Data-repo watch edge (031-remote-watch-deploy, §15.3 b) -----------------------------------
export {
  createVercelWatchEdge,
  applyVercelAction,
  VERCEL_REVALIDATE_ROUTE,
  REVALIDATE_TOKEN_HEADER,
  VERCEL_WATCH_SECRETS,
  VERCEL_INVALIDATION_DRIVER,
} from "./watch-edge.js";
export type { VercelWatchEdgeDeps } from "./watch-edge.js";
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
  DeployTargetContract,
  TierMapping,
  CacheDriverChoice,
  DeployPreset,
  HostResourceNeeds,
  BuildArtifact,
  PrebakedRoute,
  TrafficSummary,
  TrafficRow,
  TrafficIngestAdapter,
  SecretsResolver,
  DeployContext,
  DeployResult,
  DeployProvisioning,
  NotProvisionedReason,
  DeployGuards,
} from "./contract.js";

/** The singleton rich target the plugin provides + the lifecycle hook drives (one wins per env — §32). */
const target: DeployTargetContract = vercelTarget();

/** Run the resolved Vercel target from a `deploy` lifecycle context (shared CLI/console path). */
export async function runVercelDeploy(ctx: DeployContext): Promise<DeployResult> {
  return target.deploy(ctx);
}

export default definePlugin({
  name: "@ever-zero/deploy-vercel",
  // Applies only during the deploy mode; develop/build always run on Node (FR-008).
  apply: "deploy",
  provides: [
    {
      ref: DeployTargetRef,
      // M0 (DONE): `DeployTargetRef` is `ProviderRef<DeployTarget>` over the rich @ever-zero/core contract,
      // so the rich `vercelTarget()` IS the provider impl directly — no loose `deploy(artifact, opts)`
      // adapter. One winner per environment, selected by `ever.yml` deploy.target: vercel (§32, §72.6).
      impl: target,
    },
  ],
  hooks: {
    /**
     * Sequential, awaited deploy phase (§31 Listing 14): the resolved target ships the artifact.
     * `DeployCtx` is the loose lifecycle ctx; we narrow to the rich `DeployContext`.
     * (M0/M3) KEPT BY DESIGN (not a deferral): the loose lifecycle `DeployCtx` and the rich
     * `DeployContext` provider socket are genuinely different shapes (the kernel does not pass a value
     * already assignable to the rich socket), so `asDeployContext` is a real runtime narrowing, not a
     * cast a core type change could erase. D8 relocated the loose `DeployCtx` into @ever-zero/core but it
     * stays LOOSE by design (the rich socket already lives in @ever-zero/core separately).
     */
    async deploy(ctx: DeployCtx): Promise<void> {
      // Only ship when a fully-formed artifact is present; otherwise this is a no-op tap so the
      // bus stays well-defined for environments that resolve a different target (§32). When the
      // artifact IS present we narrow through the single validated seam rather than a bare cast.
      const artifact = (ctx as { artifact?: BuildArtifact }).artifact;
      if (artifact && artifact.builtFromRepoOnly === true) {
        await target.deploy(asDeployContext(ctx));
      }
    },
  },
});

export { stageStaticDocuments, vercelImages } from "./static-documents.js";

export { createVercelPageEdge } from "./page-edge.js";
