/**
 * @ever-zero/deploy-cloudflare — the Cloudflare WATCH-EDGE transport adapter (§15.3 c, feature 031).
 *
 * On Cloudflare the app runs as a **Worker**, so there is no external Deploy-Hook to bridge for the
 * common content path: the runtime's OWN webhook receiver catches the data-repo `push` and
 * invalidates the affected **Workers KV** keys IN PLACE — re-rendering on the next request with NO
 * vendor build (§15.3 c, FR-011). Only a *structural* change re-bakes the Tier-0 head via a Deploy
 * Hook (the host's build-trigger; the URL is a revocable secret resolved BY NAME — FR-006, FR-014).
 *
 * The DECISION (`decide`) is the shared host-independent policy in `./watch-contract.ts` — IDENTICAL
 * on every target; this module only supplies the Cloudflare TRANSPORT (FR-008, NFR-001, §15.3
 * closing paragraph). It adds NO deploy-vendor SDK dependency: KV invalidation rides the unstorage
 * `cf-kv` driver the `DeployTarget` already resolves (./cache-kv.ts), and the Deploy Hook is a plain
 * `POST` (CON-001).
 *
 * Trace: FR-005/006/008/011/014/020, NFR-001/002/006/007; §15.3 c, §15.4 Table 39, §10.
 */

import type { CacheDriverChoice } from "./contract.js";
import { CLOUDFLARE_CACHE_DRIVER, DEFAULT_KV_BINDING } from "./cache-kv.js";
import {
  decide as decideShared,
  isRevalidate,
  type ClassifyOptions,
  type PushEvent,
  type ReRenderAction,
  type RebakeAction,
  type RevalidateAction,
  type RouteDependencyGraph,
  type WatchEdge,
  type WatchSecrets,
} from "./watch-contract.js";

/** The Ever Zero-owned revalidation receiver path mounted on the Worker (revalidate-route.contract.md). */
export const CLOUDFLARE_REVALIDATE_ROUTE = "/__ever/revalidate" as const;

/** The watch secrets this target needs, referenced BY NAME (FR-014, NFR-005). */
export const CLOUDFLARE_WATCH_SECRETS: WatchSecrets = {
  bypassTokenRef: "EVER_REVALIDATE_BYPASS_TOKEN",
  deployHookUrlRef: "CF_DEPLOY_HOOK_URL",
};

/** The CacheDriverChoice the Cloudflare edge invalidates against — Workers KV (§15.3 c). */
export const CLOUDFLARE_INVALIDATION_DRIVER: CacheDriverChoice = CLOUDFLARE_CACHE_DRIVER; // "cf-kv"

/**
 * The in-Worker KV namespace the edge purges keys from. Modelled as a minimal structural seam so the
 * adapter is testable without a real `KVNamespace` binding; the real binding (`EVER_CACHE`) is wired
 * by the Nitro cloudflare preset (see ./cache-kv.ts). Only the delete surface is needed here.
 */
export interface WorkersKvNamespace {
  delete(key: string): Promise<void>;
}

/** Minimal injectable I/O seam so the adapter is testable without a real Worker runtime/secrets. */
export interface CloudflareWatchEdgeDeps {
  /** Resolve a secret BY NAME (never a value from ever.yml — FR-014, Principle 1). */
  readonly secrets: { resolve(name: string): Promise<string> };
  /** The Workers KV namespace that holds Tier-1 + the semantic cache (the `EVER_CACHE` binding). */
  readonly kv: WorkersKvNamespace;
  /** The route→data-key dependency graph recorded at render time (§10); coarse fallback if unknown. */
  readonly deps: RouteDependencyGraph;
  /** Optional key prefix namespacing Ever Zero's cache within the binding (mirrors kvMount `base`). */
  readonly keyPrefix?: string;
  /** HTTP POST seam for the Deploy Hook. Defaults to global `fetch` (Workers expose it). */
  readonly fetch?: typeof fetch;
  /**
   * OPTIONAL, additive tuning of the shared classification policy (a custom `contentRoot` /
   * `structuralPaths` table) applied to every `edge.decide(push)` on this edge. Defaults to the
   * established behavior — omitting it leaves the decision byte-identical to a direct `@ever-zero/runtime`
   * call (NFR-001). A per-call `edge.decide(push, options)` argument still overrides it for that call.
   */
  readonly classifyOptions?: ClassifyOptions;
}

/**
 * Build the Cloudflare watch edge. `decide()` is the shared decision (no fork — NFR-001); a content
 * revalidate is applied IN PLACE via `invalidateKeys` against Workers KV; a structural rebake POSTs
 * the Deploy Hook resolved by name.
 */
export function createCloudflareWatchEdge(deps: CloudflareWatchEdgeDeps): WatchEdge {
  const doFetch = deps.fetch ?? globalThis.fetch;

  const edge: WatchEdge = {
    target: "cloudflare",
    transport: "worker-receiver",

    /**
     * Host-independent decision (shared policy) — same action on every target (FR-008, NFR-001).
     * A per-call `options` overrides the edge-level `classifyOptions` default; both are OPTIONAL and
     * default to the established behavior (the decision is the ONE shared `@ever-zero/runtime` policy).
     */
    decide(push: PushEvent, options?: ClassifyOptions): ReRenderAction {
      return decideShared(
        push,
        deps.deps,
        CLOUDFLARE_WATCH_SECRETS,
        options ?? deps.classifyOptions ?? {},
      );
    },

    /**
     * Content path (FR-005, FR-011): on Cloudflare a revalidate is realised by invalidating the
     * affected Workers-KV keys IN PLACE — there is no external ISR route to call, the Worker IS the
     * runtime. The next request regenerates and re-populates KV with NO vendor build (NFR-002). The
     * keys are the precise `data:<key>` tags + `route:<path>` paths the shared decision produced —
     * never a blanket purge (FR-007).
     */
    async revalidate(action: RevalidateAction): Promise<void> {
      assertPrecise(action);
      const keys = keysForAction(action);
      await edge.invalidateKeys!(keys, CLOUDFLARE_INVALIDATION_DRIVER);
    },

    /**
     * Structural path (FR-006): fire the Cloudflare Deploy Hook (Pages/Workers build trigger) to
     * re-run the build + re-bake Tier-0. The hook URL is a revocable secret resolved BY NAME — no
     * other auth needed (FR-014). A duplicate in-flight build may be auto-cancelled by the host; the
     * watcher TOLERATES that (NFR-007) — the reconciler is the convergence backstop. Never echo the
     * hook URL (it is a secret — FR-014).
     */
    async triggerRebake(action: RebakeAction): Promise<void> {
      const hookUrl = await deps.secrets.resolve(action.deployHookRef);
      // Fail attributably if the secret resolved to nothing: a bare `fetch("")` would otherwise throw
      // an opaque error. We name the REF (a non-secret), never the resolved value (FR-014).
      if (typeof hookUrl !== "string" || hookUrl.length === 0) {
        throw new Error(
          `[deploy-cloudflare] Deploy Hook secret "${action.deployHookRef}" resolved to an empty ` +
            `value; cannot trigger a re-bake for sha ${action.forSha} (FR-014, NFR-005).`,
        );
      }
      const res = await doFetch(hookUrl, { method: "POST" });
      if (!res.ok && !isAutoCancelStatus(res.status)) {
        throw new Error(
          `[deploy-cloudflare] Deploy Hook for sha ${action.forSha} responded ${res.status}`,
        );
      }
    },

    /**
     * Transport (CF): invalidate the affected KV keys in place (§15.3 c, FR-011). `driver` MUST be
     * the Workers-KV driver on this target; the keys map to the exact+semantic cache entries the
     * affected routes/data keys produced. Idempotent — deleting an already-absent key is harmless
     * (NFR-007).
     */
    async invalidateKeys(keys: readonly string[], driver: CacheDriverChoice): Promise<void> {
      if (driver !== CLOUDFLARE_INVALIDATION_DRIVER) {
        throw new Error(
          `[deploy-cloudflare] invalidateKeys expected the "${CLOUDFLARE_INVALIDATION_DRIVER}" ` +
            `driver (Workers KV) on this target, got "${driver}".`,
        );
      }
      for (const key of keys) {
        await deps.kv.delete(prefixed(deps.keyPrefix, key));
      }
    },
  };

  return edge;
}

/** Map a precise revalidate action to the concrete KV keys to delete (data tags + route paths). */
function keysForAction(action: RevalidateAction): string[] {
  // Tags are already `data:<key>` from the shared decision; paths become `route:<path>` cache keys.
  return [...action.tags, ...action.paths.map((p) => `route:${p}`)];
}

/** A revalidate MUST be precise (at least one tag/path) — never a blanket purge (FR-007). */
function assertPrecise(action: RevalidateAction): void {
  if (action.tags.length === 0 && action.paths.length === 0) {
    throw new Error(
      "[deploy-cloudflare] refusing an empty revalidate: tags+paths are both empty — a content " +
        "edit must yield a precise purge, never a blanket one (FR-007, §15.4).",
    );
  }
}

/** Statuses a host returns when a duplicate in-flight build is auto-cancelled (tolerated, NFR-007). */
function isAutoCancelStatus(status: number): boolean {
  return status === 409 || status === 429;
}

/** Apply the optional KV key prefix (mirrors the `kvMount` `base`), if any. */
function prefixed(prefix: string | undefined, key: string): string {
  return prefix ? `${prefix}:${key}` : key;
}

/**
 * Convenience: run the shared decision and apply it — a content revalidate purges KV in place, a
 * structural rebake fires the Deploy Hook. Exposed so the runtime watcher can dispatch through the
 * resolved adapter uniformly (the revalidate vs rebake branch is the only target-visible difference).
 */
export async function applyCloudflareAction(edge: WatchEdge, action: ReRenderAction): Promise<void> {
  if (isRevalidate(action)) {
    await edge.revalidate(action);
  } else {
    await edge.triggerRebake(action);
  }
}

/** The default KV binding name the Worker's revalidation receiver invalidates against. */
export { DEFAULT_KV_BINDING };
