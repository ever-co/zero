/**
 * @ever-zero/deploy-node — the standalone-runtime DeployTarget plugin.
 *
 * Provides the `node` DeployTarget behind `DeployTargetRef` (one target wins per environment,
 * §32), registers the shared `deploy` CLI command (the SAME entrypoint the `/deploy` console
 * action calls — FR-012), and taps the sequential `deploy` lifecycle hook (§31 Listing 14).
 *
 * Bun/Deno ship as Nitro PRESETS surfaced here — there is NO `deploy-bun` / `deploy-deno`
 * package (FR-007, §72.6). Develop on Node; ship on any of node-server / bun / deno-server /
 * deno-deploy (Appendix L.5).
 *
 * Trace: FR-001/006/007/012, §31 Listing 14, §32, §72.6, Appendix L.5.
 */

import {
  CommandPoint,
  type DeployCtx,
  DeployTargetRef,
  definePlugin,
  type Registrar,
} from "@ever-zero/plugin";

import type { DeployContext, DeployResult } from "./deploy-target.js";
import { assertKnownTarget, deployGuards, FIRST_PARTY_TARGETS } from "./guard.js";
import { createNodeDeployTarget, type NodeDeployTarget } from "./target.js";
import {
  createNodeDeployTargetOps,
  DeployTargetOpsRef,
  type NodeDeployTargetOps,
} from "./ops-target.js";

/**
 * Narrow the kernel's open structural lifecycle bag (`DeployCtx`, an index-signature record today)
 * to the rich, typed `DeployContext` this target requires, validating the load-bearing fields so a
 * malformed context fails loudly here rather than deep inside packaging (NFR-008). This is the ONE
 * seam where the loose kernel payload becomes typed; centralizing it keeps the `as` out of call
 * sites.
 *
 * (M3) KEPT BY DESIGN (not a deferral): the lifecycle `DeployCtx` (the open `{ … }` bag the
 * `deploy` hook receives, owned by @ever-zero/kernel/@ever-zero/core lifecycle) and the rich `DeployContext`
 * (the provider socket, §65.3 — `artifact`/`env`/`preset`/`cache`/`secrets`/`grants`/`traffic`/
 * `source`, all required) are GENUINELY different shapes: the kernel does NOT pass a value already
 * assignable to the rich socket, so this is a real runtime NARROWING (it throws on a missing
 * `artifact`), not a cast that a core type change could erase. D8 moved the loose lifecycle `DeployCtx`
 * into @ever-zero/core, but it stays LOOSE by design — typing it as the rich `DeployContext` would be a
 * behavior change (a different decision), so this helper is permanent, not pending.
 */
function asDeployContext(ctx: DeployCtx | undefined): DeployContext {
  const bag = ctx as Record<string, unknown> | undefined;
  if (!bag || typeof bag.artifact !== "object" || bag.artifact === null) {
    throw new Error(
      "0 deploy: no deploy context. Configure deploy.target in ever.yml " +
        `(first-party targets: ${FIRST_PARTY_TARGETS.join(", ")}).`,
    );
  }
  // Validated above; the kernel supplies the concrete rich values. The `unknown` bridge is needed
  // only because `DeployCtx` is an open index-signature record, not because the shapes diverge.
  return bag as unknown as DeployContext;
}

/**
 * The shared deploy entrypoint. BOTH `0 deploy` (CLI) and `/deploy` (Ink console) call this, so
 * the two surfaces can never drift (contract "one shared entrypoint", FR-012). `source` selects
 * which surface invoked it; resolution + packaging are identical.
 */
export async function runDeploy(
  target: NodeDeployTarget,
  ctx: DeployContext,
): Promise<DeployResult> {
  assertKnownTarget(target.name);
  // The bun-preset-on-vercel guard is a no-op for node, but we run the shared guard surface so
  // the rule is enforced uniformly across every deploy-* plugin (NFR-008).
  deployGuards.assertPresetAllowed(target.name, ctx.preset);
  return target.deploy(ctx);
}

/** The default Node target instance the plugin provides (fs cache, .output, localhost). */
const nodeTarget: NodeDeployTarget = createNodeDeployTarget();

/**
 * The creds-free node `DeployTargetOps` bridge the plugin ALSO provides — bound behind the CLI's
 * verb-facing `DeployTargetOpsRef` so `0 deploy` / `0 promote` / `0 rollback` work OUT-OF-BOX with no
 * credential (the REF-MISMATCH fix). The rich `DeployTargetRef` binding above is the deploy LIFECYCLE
 * impl; THIS is the CLI ops-VERB impl. Both are creds-free node primitives (bake + local serve); they
 * coexist (one provider per ref) so installing `@ever-zero/deploy-node` makes the OSS node target both
 * lifecycle- and verb-resolvable (OSS-only defaults; vercel/cloudflare/aws stay opt-in).
 */
const nodeOps: NodeDeployTargetOps = createNodeDeployTargetOps();

export default definePlugin({
  name: "@ever-zero/deploy-node",
  // This plugin contributes capability during the deploy mode (Vite-style applicability, §31).
  apply: "deploy",

  // (1) Provide the `node` DeployTarget DIRECTLY behind `DeployTargetRef` — the registry binds
  // exactly one winner per ref (§32). M3 (DONE): `DeployTargetRef` is `ProviderRef<DeployTarget>`
  // over the rich `@ever-zero/core` contract, so the rich `NodeDeployTarget` IS the provider impl with
  // no loose `toSocket(deploy(artifact, opts))` placeholder adapter — `runDeploy` + the `deploy`
  // hook below drive the same target.
  provides: [
    {
      ref: DeployTargetRef,
      impl: nodeTarget,
    },
    // (1b) ALSO bind the CLI's verb-facing `DeployTargetOpsRef` (`@ever-zero/cli:deploy-target-ops`) to the
    // creds-free node ops bridge. This is the REF-MISMATCH fix: the CLI deploy/promote/rollback family
    // resolves THIS token (not `DeployTargetRef`), so without this binding `0 deploy` threw
    // `DeployTargetNotProvisionedError` even with deploy-node installed. The ref is the SAME token the
    // CLI mints (resolved by id), so structural typing lines them up with no ever-zero-cli dependency.
    {
      ref: DeployTargetOpsRef,
      impl: nodeOps,
    },
  ],

  // (2) Register the shared `deploy` CLI command (also reached by the `/deploy` console action).
  register(reg: Registrar): void {
    reg.get(CommandPoint).add({
      name: "deploy",
      run: (...args: unknown[]): Promise<DeployResult> => {
        // The kernel supplies the resolved DeployContext as the command's single argument.
        const ctx = args[0] as DeployContext | undefined;
        if (!ctx) {
          throw new Error(
            `0 deploy: no deploy context. Configure deploy.target in ever.yml ` +
              `(first-party targets: ${FIRST_PARTY_TARGETS.join(", ")}).`,
          );
        }
        return runDeploy(nodeTarget, ctx);
      },
    });
  },

  // (3) Tap the sequential `deploy` lifecycle hook (kind: sequential — §31 Listing 14).
  hooks: {
    deploy: async (ctx): Promise<void> => {
      // The kernel's DeployCtx is an open structural bag today; narrow it through the single typed
      // seam (validates the load-bearing `artifact`) rather than a bare double-cast at the call site.
      await runDeploy(nodeTarget, asDeployContext(ctx));
    },
  },
});

// --- Public re-exports (keep named exports stable for consumers and tests) ---
export {
  createNodeDeployTarget,
  NodeDeployTarget,
  buildNitroConfig,
  staticPathFor,
  projectTier0StaticHeads,
} from "./target.js";
export type { NodeDeployTargetOptions, PackagedBundle } from "./target.js";
export type { Tier0Head } from "./target.js";
// --- Real Nitro BAKE seam (re-audit gap #4): produce a deployable bundle on disk -----------------
export { bakeNitroBundle, assertNonEmptyBundle } from "./bake.js";
export type { BakeOptions, BakedBundle, NodeApplication } from "./bake.js";
// --- Real LOCAL START seam (re-audit gap #6): spawn the baked bundle + serve it ------------------
export { startLocalNitroServer, findFreePort, parseListeningUrl } from "./serve.js";
export type { LocalServerHandle, StartLocalServerOptions } from "./serve.js";
// --- Data-repo revalidation RECEIVER (CR-4, 031 §15.3 d): the opt-in HTTP endpoint -----------------
export { startRevalidateReceiverServer } from "./serve.js";
export type {
  RevalidateReceiverServerHandle,
  StartRevalidateReceiverOptions,
} from "./serve.js";
export {
  handleRevalidateRequest,
  createNodeRevalidateReceiver,
  keysForAction as revalidateKeysForAction,
  REVALIDATE_TOKEN_HEADER,
} from "./revalidate-receiver.js";
export type {
  RevalidateStatus,
  RevalidateResponseBody,
  RevalidateDecision,
  HandleRevalidateOptions,
  NodeRevalidateReceiver,
  NodeRevalidateReceiverDeps,
} from "./revalidate-receiver.js";
export {
  deployGuards,
  DeployGuardError,
  assertKnownTarget,
  FIRST_PARTY_TARGETS,
  NODE_PRESETS,
  DEFAULT_WASM_FALLBACK_DEPS,
  deriveWasmFallbackDeps,
  manifestAdvertisesWasmFallback,
} from "./guard.js";
export type {
  FirstPartyTarget,
  DependencyManifest,
  DependencyManifestReader,
} from "./guard.js";
export { resolveNodeCacheDriver } from "./cache.js";
export type { ResolvedCacheDriver } from "./cache.js";
// --- OSS creds-free DeployTargetOps bridge (REF-MISMATCH fix): `0 deploy` works out-of-box ----------
export {
  createNodeDeployTargetOps,
  NodeDeployTargetOpsImpl,
  DeployTargetOpsRef,
} from "./ops-target.js";
export type {
  NodeDeployTargetOps,
  NodeDeployTargetOpsOptions,
  OpsEnvironment,
  OpsImmutableRender,
  OpsDeployFlags,
  OpsRenderTrace,
  OpsInspectReport,
} from "./ops-target.js";
// --- Data-repo watch edge (031-remote-watch-deploy, §15.3 d) -----------------------------------
export {
  createNodeWatchEdge,
  applyNodeAction,
  NODE_REVALIDATE_ROUTE,
  NODE_WATCH_SECRETS,
  NODE_INVALIDATION_DRIVERS,
} from "./watch-edge.js";
export type { NodeWatchEdgeDeps, KeyValueCacheStore } from "./watch-edge.js";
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
export { nodeServerPreset, nodeTierMapping } from "./presets/node.js";
export type { NitroBuildConfig } from "./presets/node.js";
export { bunPreset } from "./presets/bun.js";
export { denoServerPreset, denoDeployPreset } from "./presets/deno.js";
export type {
  DeployTarget,
  DeployContext,
  DeployResult,
  DeployPreset,
  TierMapping,
  CacheDriverChoice,
  HostResourceNeeds,
  BuildArtifact,
  TrafficSummary,
  TrafficIngestAdapter,
  DeployGuards,
} from "./deploy-target.js";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";

export { stageStaticDocuments } from "./static-documents.js";
