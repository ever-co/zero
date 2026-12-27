/**
 * Tier-1 · CachedGen (§8, §10): serve a prior generation; revalidate by data-version / TTL.
 *
 * Tier-1 is NOT chosen by `selectTier` — it is a CACHE OUTCOME. A two-layer probe that returns a
 * hit served via projection IS a Tier-1 serve (the prior Tier-3 generation, promoted 3→1 by the
 * stream-and-fill cache write, §10). This module owns the freshness check: a cached plan is only
 * served while its data-version still matches; on a data change the key no longer resolves (the
 * dataVersion is part of the key) and the entry is swept tag-based (invalidate.ts).
 *
 * Grounding: §8 (CachedGen ~ISR), §10 (revalidate on data change / TTL), FR-006. Nothing invented.
 */

import type { CacheProbeResult } from "../cache/two-layer.js";
import type { RenderPlan } from "../types.js";
import { RenderTier } from "../types.js";

/** A Tier-1 serve decision: the cached plan + which layer it came from. */
export interface CachedServe {
  tier: RenderTier.CachedGen;
  plan: RenderPlan;
  via: "l1" | "l2";
}

/**
 * Turn a two-layer probe HIT into a Tier-1 serve. Returns null when the probe missed (the
 * conductor then proceeds to selectTier → Tier-2/3). Correctness note: data-version freshness is
 * enforced UPSTREAM — the dataVersion is a key field (L1) and a scoping filter (L2, FR-023) — so a
 * hit here is, by construction, fresh for the request's data version.
 *
 * This is the CANONICAL probe→serve mapping: the cache stage (`pipeline/cache-probe.ts`) reuses it
 * so the "what is a Tier-1 hit" shape lives in exactly one place (DRY).
 */
export function serveCached(probe: CacheProbeResult): CachedServe | null {
  if (!probe.hit || !probe.plan || !probe.via) return null;
  return { tier: RenderTier.CachedGen, plan: probe.plan, via: probe.via };
}
