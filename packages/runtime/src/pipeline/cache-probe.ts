/**
 * Stage 4 · Cache (§7 step 4, §10, §55 step 2): L1 exact then L2 semantic; HIT → skip to project.
 *
 * THIS is the load-bearing stage (Constitution P4): the cache is consulted BEFORE any large model.
 * On a hit, the conductor short-circuits generate→validate and goes straight to project (the fast
 * path, §7 Listing 2). The composite key (Listing 3) is assembled here from the resolved request +
 * the data version + the model/kit versions, so invalidation is correct-by-construction (§10).
 *
 * INVARIANT: no AgentProvider call may occur after a hit produced here.
 *
 * Grounding: §7 step 4, §10 (Listing 3, two layers), §55 step 2, FR-006, Constitution P4.
 */

import { intentToQuery, type TwoLayerCache } from "../cache/two-layer.js";
import type { PolicyResolver } from "../cache/policy.js";
import { asRuntimeError, RuntimeError } from "../errors.js";
import { serveCached } from "../tiers/tier1-cached.js";
import type { CacheKey } from "../types.js";
import type { PipelineContext } from "./context.js";

/** Assemble the composite cache key (Listing 3) from the accumulated context + versions. */
export function buildCacheKey(
  ctx: PipelineContext,
  modelVersion: string,
  kitVersion: string,
): CacheKey {
  if (!ctx.request || !ctx.snapshot) {
    throw new RuntimeError(
      "cache-failed",
      "Cache key requested before Resolve+Ground completed",
      { stage: "cache" },
    );
  }
  return {
    route: ctx.request.route,
    resolvedIntent: ctx.request.intent,
    audience: ctx.request.audience,
    visitorClass: ctx.request.visitorClass,
    dataVersion: ctx.snapshot.dataVersion,
    modelVersion,
    kitVersion,
  };
}

/**
 * Build the cache stage bound to the two-layer cache + the policy resolver + the current versions.
 * Produces `ctx.key`, the raw `probe`, and — on a hit — `ctx.hit` (Tier-1/0 serve) so the conductor
 * can short-circuit. On a miss, leaves `hit` unset so generate runs.
 */
export function makeCacheProbe(
  cache: TwoLayerCache,
  policies: PolicyResolver,
  versions: { modelVersion: string; kitVersion: string },
) {
  return async function cacheProbe(ctx: PipelineContext): Promise<PipelineContext> {
    if (!ctx.request) {
      throw new RuntimeError("cache-failed", "Cache stage ran before Resolve", { stage: "cache" });
    }
    try {
      const key = buildCacheKey(ctx, versions.modelVersion, versions.kitVersion);
      // Keep versions for validation and provenance. Do not query either cache layer.
      if (ctx.web?.shared === false) return { ...ctx, key };
      const policy = policies.policyFor(ctx.request.route);
      const semanticQuery = intentToQuery(key);

      const probe = await cache.probe(key, policy, semanticQuery);

      const next: PipelineContext = { ...ctx, key, probe };
      // A cached prior generation served via projection IS a Tier-1 serve (3→1 promotion, §10).
      // Reuse the canonical probe→serve mapping (tier1-cached.ts) so the hit shape lives in one place.
      const served = serveCached(probe);
      if (served) {
        next.hit = { tier: served.tier, plan: served.plan, via: served.via };
        next.plan = served.plan;
        next.tier = served.tier;
        next.cacheHit = served.via;
        next.generationCostMs = 0; // a hit costs no generation (§8.1)
      }
      return next;
    } catch (err) {
      throw asRuntimeError(err, "cache-failed", "cache");
    }
  };
}
