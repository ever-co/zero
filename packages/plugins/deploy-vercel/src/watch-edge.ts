/**
 * @ever-zero/deploy-vercel — the Vercel WATCH-EDGE transport adapter (§15.3 b, feature 031).
 *
 * On Vercel the deployed project is git-bound to ONE repo, so the SEPARATE data repo is watched via
 * a GitHub `push` webhook that Ever Zero bridges to one of two transports (§15.3 b, FR-010):
 *   - content-only change  → Ever Zero's OWN Build-Output-API ISR revalidation route (`/__ever/revalidate`),
 *                            which marks the precise tags/paths stale; the next request re-renders
 *                            globally with NO build and NO redeploy (FR-005, FR-012, NFR-002).
 *   - structural change    → a Vercel **Deploy Hook** (`POST` to the project hook URL) to re-run the
 *                            build and re-bake the Tier-0 head (FR-006). The hook URL is a revocable
 *                            secret resolved BY NAME, never inlined (FR-014).
 *
 * The DECISION (`decide`) is the shared host-independent policy in `./watch-contract.ts` — IDENTICAL
 * on every target; this module only supplies the Vercel TRANSPORT (FR-008, NFR-001, §15.3 closing
 * paragraph). It adds NO deploy-vendor SDK dependency: the Deploy Hook is a plain `POST`, and the
 * revalidation route is Ever Zero's own endpoint, not a Next.js app (FR-012, §15.4, CON-001).
 *
 * Trace: FR-005/006/008/010/012/014/020, NFR-001/002/006/007; §15.3 b, §15.4 Table 39, §62.
 */

import type { CacheDriverChoice } from "./contract.js";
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

/** The Ever Zero-owned revalidation route path that ships in `ever.output/` (FR-012, §62). */
export const VERCEL_REVALIDATE_ROUTE = "/__ever/revalidate" as const;

/** The header the revalidation route reads the BYPASS_TOKEN from (revalidate-route.contract.md). */
export const REVALIDATE_TOKEN_HEADER = "x-ever-revalidate-token" as const;

/** The watch secrets this target needs, referenced BY NAME (FR-014, NFR-005). */
export const VERCEL_WATCH_SECRETS: WatchSecrets = {
  bypassTokenRef: "EVER_REVALIDATE_BYPASS_TOKEN",
  deployHookUrlRef: "VERCEL_DEPLOY_HOOK_URL",
};

/** Minimal injectable I/O seam so the adapter is testable without real network/secrets. */
export interface VercelWatchEdgeDeps {
  /** Resolve a secret BY NAME (never a value from ever.yml — FR-014, Principle 1). */
  readonly secrets: { resolve(name: string): Promise<string> };
  /** The base URL of the deployed project that hosts the revalidation route. */
  readonly deploymentBaseUrl: string;
  /** The route→data-key dependency graph recorded at render time (§10); coarse fallback if unknown. */
  readonly deps: RouteDependencyGraph;
  /**
   * HTTP POST seam. Defaults to global `fetch` (Node ≥ 24 / Workers / Vercel all expose it). Injected
   * in tests to assert the request without a real network call.
   */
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
 * Build the Vercel watch edge. `decide()` is the shared decision (no fork — NFR-001); `revalidate()`
 * hits Ever Zero's own BO-API ISR route; `triggerRebake()` POSTs the Deploy Hook resolved by name.
 */
export function createVercelWatchEdge(deps: VercelWatchEdgeDeps): WatchEdge {
  const doFetch = deps.fetch ?? globalThis.fetch;

  return {
    target: "vercel",
    transport: "github-push-webhook",

    /**
     * Host-independent decision (shared policy) — same action on every target (FR-008, NFR-001).
     * A per-call `options` overrides the edge-level `classifyOptions` default; both are OPTIONAL and
     * default to the established behavior (the decision is the ONE shared `@ever-zero/runtime` policy).
     */
    decide(push: PushEvent, options?: ClassifyOptions): ReRenderAction {
      return decideShared(
        push,
        deps.deps,
        VERCEL_WATCH_SECRETS,
        options ?? deps.classifyOptions ?? {},
      );
    },

    /**
     * Content path (FR-005, FR-012): POST the precise tags/paths to Ever Zero's OWN Build-Output-API ISR
     * revalidation route, guarded by the BYPASS_TOKEN (resolved BY NAME, sent as a header, never
     * logged — FR-013/FR-014). The route only MARKS stale; the next request regenerates globally,
     * with no build and no redeploy (NFR-002). This is NOT a Next.js app route (FR-012, §15.4).
     */
    async revalidate(action: RevalidateAction): Promise<void> {
      assertPrecise(action);
      const token = await deps.secrets.resolve(VERCEL_WATCH_SECRETS.bypassTokenRef);
      const url = joinUrl(deps.deploymentBaseUrl, VERCEL_REVALIDATE_ROUTE);
      const res = await doFetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [REVALIDATE_TOKEN_HEADER]: token, // never logged/echoed (FR-013)
        },
        body: JSON.stringify(action),
      });
      if (!res.ok) {
        // Surface the status WITHOUT echoing the token (FR-013).
        throw new Error(
          `[deploy-vercel] revalidation route ${VERCEL_REVALIDATE_ROUTE} responded ${res.status}`,
        );
      }
    },

    /**
     * Structural path (FR-006): fire the Vercel Deploy Hook to re-run the build + re-bake Tier-0.
     * The hook URL is a revocable secret resolved BY NAME — no other auth needed (FR-014). Duplicate
     * in-flight triggers may be auto-cancelled by Vercel; the watcher TOLERATES that (NFR-007) — a
     * 409/429/cancel is not an error here; the reconciler is the convergence backstop.
     *
     * TODO(CON-002): the Deploy-Hook budget is 5/project on Hobby/Pro. For multi-environment setups
     * (prod + staging + preview) ever.co may proxy the hook through its own API so it does not
     * consume the user's Vercel hook budget. [NEEDS CLARIFICATION — spec Clarifications / CON-002.]
     */
    async triggerRebake(action: RebakeAction): Promise<void> {
      const hookUrl = await deps.secrets.resolve(action.deployHookRef);
      // Fail attributably if the secret resolved to nothing: a bare `fetch("")` would otherwise throw
      // an opaque error. We name the REF (a non-secret), never the resolved value (FR-014).
      if (typeof hookUrl !== "string" || hookUrl.length === 0) {
        throw new Error(
          `[deploy-vercel] Deploy Hook secret "${action.deployHookRef}" resolved to an empty value; ` +
            `cannot trigger a re-bake for sha ${action.forSha} (FR-014, NFR-005).`,
        );
      }
      const res = await doFetch(hookUrl, { method: "POST" });
      // Vercel auto-cancels a duplicate in-flight build (research D9): treat that as success — the
      // later SHA still converges via the reconciler (NFR-007). Only a hard transport failure throws.
      if (!res.ok && !isAutoCancelStatus(res.status)) {
        // Never echo the hook URL (it is a secret — FR-014).
        throw new Error(
          `[deploy-vercel] Deploy Hook for sha ${action.forSha} responded ${res.status}`,
        );
      }
    },
  };
}

/** A revalidate MUST be precise (at least one tag/path) — never a blanket purge (FR-007). */
function assertPrecise(action: RevalidateAction): void {
  if (action.tags.length === 0 && action.paths.length === 0) {
    throw new Error(
      "[deploy-vercel] refusing an empty revalidate: tags+paths are both empty — a content " +
        "edit must yield a precise purge, never a blanket one (FR-007, §15.4).",
    );
  }
}

/** Statuses Vercel returns when a duplicate in-flight build is auto-cancelled (tolerated, NFR-007). */
function isAutoCancelStatus(status: number): boolean {
  return status === 409 || status === 429;
}

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}${path}`;
}

/**
 * Convenience: run the shared decision and, if it is a content revalidate, apply it via the BO-API
 * ISR route; otherwise fire the Deploy Hook. Exposed so the runtime watcher can dispatch through the
 * resolved adapter uniformly (the revalidate vs rebake branch is the only target-visible difference).
 */
export async function applyVercelAction(edge: WatchEdge, action: ReRenderAction): Promise<void> {
  if (isRevalidate(action)) {
    await edge.revalidate(action);
  } else {
    await edge.triggerRebake(action);
  }
}

/** The CacheDriverChoice the Vercel edge invalidates against — ISR/data-cache, not KV/Redis/disk. */
export const VERCEL_INVALIDATION_DRIVER: CacheDriverChoice = "memory";
