/**
 * T037 — the cloudflare tier mapping.
 *
 * Tier-0 (the prebaked hot set) is served from Cloudflare **Static Assets**; Tier-1 plus the
 * semantic cache live in **Workers KV**; the request pipeline runs as a **Worker** (§15.3 c,
 * §37 Table 19, FR-005, data-model TierMapping table). Refs 11 (ISR on CF Workers) & 22
 * (OpenNext · Workers).
 *
 * This is a pure declarative constant — exactly the "the DeployTarget *is* a Nitro preset + a
 * cache driver + a tier mapping" shape (plan Phase 0 #1). No host primitive may make output
 * content probabilistic; KV changes only *how* a Tier-1 response is stored/served, never *what*
 * is projected (NFR-002, Principle 3).
 */

import type { TierMapping } from "./contract.js";

/** The cloudflare host-primitive mapping. One per target (data-model "Tier mapping"). */
export const CLOUDFLARE_TIERS: TierMapping = {
  tier0: { kind: "cf-static-assets" },
  tier1: { kind: "cf-workers-kv", holdsSemanticCache: true },
  pipeline: "cf-worker",
};
