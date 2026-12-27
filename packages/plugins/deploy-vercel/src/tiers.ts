/**
 * @ever-zero/deploy-vercel — the Vercel tier mapping (§37 Table 19, §15.3 b, §72.6).
 *
 * Tier-0 (prebaked hot set) ships as Vercel **static output**; Tier-1 (+ semantic cache) maps to
 * **ISR / the data cache**; the request pipeline runs on **Fluid Compute** (full Node, reused
 * instances, low cold-start). This declarative mapping is what the build-output writer reads to
 * place artifacts under `.vercel/output/`. (FR-004, acceptance #2, Ref 23.)
 */

import type { TierMapping } from "./contract.js";

/** The single, fixed Vercel mapping. Frozen so no caller can mutate the contract. */
export const VERCEL_TIERS: TierMapping = Object.freeze({
  tier0: { kind: "vercel-static-output" },
  tier1: { kind: "vercel-isr", usesDataCache: true },
  pipeline: "fluid-compute",
}) as TierMapping;

/** Convenience: does this mapping put Tier-0 on Vercel static output? (used by build-output). */
export function isVercelStaticTier0(tiers: TierMapping): boolean {
  return tiers.tier0.kind === "vercel-static-output";
}
