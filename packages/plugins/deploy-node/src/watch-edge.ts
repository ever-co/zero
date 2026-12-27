/**
 * @ever-zero/deploy-node — the Node / VPS / container WATCH-EDGE transport adapter (§15.3 d, feature 031).
 *
 * On a standalone long-running runtime there is no vendor edge to bridge: the runtime's OWN webhook
 * receiver catches the data-repo `push` and invalidates the affected **Redis / disk** cache keys IN
 * PLACE — re-rendering on the next request with NO build (§15.3 d, FR-011). Only a *structural*
 * change re-bakes the Tier-0 head via a Deploy Hook (the host's build-trigger; the URL is a revocable
 * secret resolved BY NAME — FR-006, FR-014). On a self-hosted VPS the "Deploy Hook" is whatever CI /
 * rebuild webhook the operator configured; it is still treated as an opaque revocable token.
 *
 * The DECISION (`decide`) is the shared host-independent policy in `./watch-contract.ts` — IDENTICAL
 * on every target; this module only supplies the Node TRANSPORT (FR-008, NFR-001, §15.3 closing
 * paragraph). It adds NO deploy-vendor SDK dependency: key invalidation rides the unstorage driver
 * the `DeployTarget` already resolves (./cache.ts: `fs` for disk, `redis` for Redis) through an
 * injected store seam, and the Deploy Hook is a plain `POST` (CON-001).
 *
 * Trace: FR-005/006/008/011/014/020, NFR-001/002/006/007; §15.3 d, §15.4 Table 39, §10.
 */

import type { CacheDriverChoice } from "./deploy-target.js";
import { resolveNodeCacheDriver } from "./cache.js";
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

/** The Ever Zero-owned revalidation receiver path the long-running process mounts (revalidate-route.contract.md). */
export const NODE_REVALIDATE_ROUTE = "/__ever/revalidate" as const;

/** The watch secrets this target needs, referenced BY NAME (FR-014, NFR-005). */
export const NODE_WATCH_SECRETS: WatchSecrets = {
  bypassTokenRef: "EVER_REVALIDATE_BYPASS_TOKEN",
  deployHookUrlRef: "EVER_DEPLOY_HOOK_URL",
};

/** Cache drivers the Node receiver can invalidate in place (disk + Redis; never edge KV, §15.3 d). */
export const NODE_INVALIDATION_DRIVERS: readonly CacheDriverChoice[] = ["fs", "redis", "memory"];

/**
 * A minimal key-value cache store the receiver deletes keys from. Backed by the unstorage `fs`
 * (disk) or `redis` driver the runtime's CacheProvider resolves — only the delete surface is needed
 * here, so the adapter stays free of the cache implementation (NFR-001/NFR-003). The CacheProvider
 * (not this plugin) instantiates the real driver.
 */
export interface KeyValueCacheStore {
  /** Remove a single cache key. Deleting an absent key is a harmless no-op (idempotent — NFR-007). */
  removeItem(key: string): Promise<void>;
}

/** Minimal injectable I/O seam so the adapter is testable without a real process/Redis/disk. */
export interface NodeWatchEdgeDeps {
  /** Resolve a secret BY NAME (never a value from ever.yml — FR-014, Principle 1). */
  readonly secrets: { resolve(name: string): Promise<string> };
  /** The resolved Redis/disk cache store (the unstorage driver the CacheProvider mounted). */
  readonly cache: KeyValueCacheStore;
  /** The cache driver in effect on this deploy (disk `fs` default; `redis` when configured). */
  readonly cacheDriver: CacheDriverChoice;
  /** The route→data-key dependency graph recorded at render time (§10); coarse fallback if unknown. */
  readonly deps: RouteDependencyGraph;
  /** Optional key prefix namespacing Ever Zero's cache within the store. */
  readonly keyPrefix?: string;
  /** HTTP POST seam for the Deploy Hook. Defaults to global `fetch` (Node ≥ 24 exposes it). */
  readonly fetch?: typeof fetch;
  /**
   * OPTIONAL, additive tuning of the shared classification policy (a custom `contentRoot` /
   * `structuralPaths` table) applied to every `edge.decide(push)` on this edge. Defaults to the
   * established behavior — omitting it leaves the decision byte-identical to a direct
   * `@ever-zero/runtime` call (NFR-001). A per-call `edge.decide(push, options)` argument still overrides
   * this edge-level default for that one call.
   */
  readonly classifyOptions?: ClassifyOptions;
}

/**
 * Build the Node/VPS watch edge. `decide()` is the shared decision (no fork — NFR-001); a content
 * revalidate is applied IN PLACE via `invalidateKeys` against the resolved Redis/disk store; a
 * structural rebake POSTs the Deploy Hook resolved by name.
 */
export function createNodeWatchEdge(deps: NodeWatchEdgeDeps): WatchEdge {
  const doFetch = deps.fetch ?? globalThis.fetch;

  // Validate the driver is one this standalone runtime can serve (rejects edge KV — §15.3 c/d).
  // Throws loudly here rather than at first invalidate so misconfiguration fails attributably.
  resolveNodeCacheDriver(deps.cacheDriver);

  const edge: WatchEdge = {
    target: "node",
    transport: "process-receiver",

    /**
     * Host-independent decision (shared policy) — same action on every target (FR-008, NFR-001).
     * A per-call `options` overrides the edge-level `classifyOptions` default; both are OPTIONAL and
     * default to the established behavior (the decision is the ONE shared `@ever-zero/runtime` policy).
     */
    decide(push: PushEvent, options?: ClassifyOptions): ReRenderAction {
      return decideShared(push, deps.deps, NODE_WATCH_SECRETS, options ?? deps.classifyOptions ?? {});
    },

    /**
     * Content path (FR-005, FR-011): on a standalone runtime a revalidate is realised by deleting
     * the affected Redis/disk cache keys IN PLACE — the process IS the runtime, there is no external
     * ISR route. The next request regenerates and re-populates the store with NO build (NFR-002).
     * The keys are the precise `data:<key>` tags + `route:<path>` paths the shared decision produced
     * — never a blanket purge (FR-007).
     */
    async revalidate(action: RevalidateAction): Promise<void> {
      assertPrecise(action);
      await edge.invalidateKeys!(keysForAction(action), deps.cacheDriver);
    },

    /**
     * Structural path (FR-006): fire the configured Deploy Hook (CI / rebuild webhook) to re-run the
     * build + re-bake Tier-0. The hook URL is a revocable secret resolved BY NAME — no other auth
     * needed (FR-014). A duplicate in-flight build may be auto-cancelled by the host; the watcher
     * TOLERATES that (NFR-007). Never echo the hook URL (it is a secret — FR-014).
     */
    async triggerRebake(action: RebakeAction): Promise<void> {
      const hookUrl = await deps.secrets.resolve(action.deployHookRef);
      // Fail attributably if the secret resolved to nothing: a bare `fetch("")` would otherwise throw
      // an opaque error. We name the REF (a non-secret), never the resolved value (FR-014).
      if (typeof hookUrl !== "string" || hookUrl.length === 0) {
        throw new Error(
          `[deploy-node] Deploy Hook secret "${action.deployHookRef}" resolved to an empty value; ` +
            `cannot trigger a re-bake for sha ${action.forSha} (FR-014, NFR-005).`,
        );
      }
      const res = await doFetch(hookUrl, { method: "POST" });
      if (!res.ok && !isAutoCancelStatus(res.status)) {
        throw new Error(
          `[deploy-node] Deploy Hook for sha ${action.forSha} responded ${res.status}`,
        );
      }
    },

    /**
     * Transport (VPS): invalidate the affected Redis/disk keys in place (§15.3 d, FR-011). `driver`
     * MUST be a driver this standalone runtime serves (disk/Redis); edge KV is rejected. Idempotent
     * — removing an already-absent key is harmless (NFR-007).
     */
    async invalidateKeys(keys: readonly string[], driver: CacheDriverChoice): Promise<void> {
      if (!NODE_INVALIDATION_DRIVERS.includes(driver)) {
        throw new Error(
          `[deploy-node] invalidateKeys expected a standalone driver ` +
            `(${NODE_INVALIDATION_DRIVERS.join(", ")}) on this target, got "${driver}".`,
        );
      }
      for (const key of keys) {
        await deps.cache.removeItem(prefixed(deps.keyPrefix, key));
      }
    },
  };

  return edge;
}

/** Map a precise revalidate action to the concrete cache keys to delete (data tags + route paths). */
function keysForAction(action: RevalidateAction): string[] {
  return [...action.tags, ...action.paths.map((p) => `route:${p}`)];
}

/** A revalidate MUST be precise (at least one tag/path) — never a blanket purge (FR-007). */
function assertPrecise(action: RevalidateAction): void {
  if (action.tags.length === 0 && action.paths.length === 0) {
    throw new Error(
      "[deploy-node] refusing an empty revalidate: tags+paths are both empty — a content " +
        "edit must yield a precise purge, never a blanket one (FR-007, §15.4).",
    );
  }
}

/** Statuses a host returns when a duplicate in-flight build is auto-cancelled (tolerated, NFR-007). */
function isAutoCancelStatus(status: number): boolean {
  return status === 409 || status === 429;
}

/** Apply the optional cache key prefix, if any. */
function prefixed(prefix: string | undefined, key: string): string {
  return prefix ? `${prefix}:${key}` : key;
}

/**
 * Convenience: run the shared decision and apply it — a content revalidate purges Redis/disk in
 * place, a structural rebake fires the Deploy Hook. Exposed so the runtime watcher can dispatch
 * through the resolved adapter uniformly.
 */
export async function applyNodeAction(edge: WatchEdge, action: ReRenderAction): Promise<void> {
  if (isRevalidate(action)) {
    await edge.revalidate(action);
  } else {
    await edge.triggerRebake(action);
  }
}
