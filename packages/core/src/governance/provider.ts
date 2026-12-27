/**
 * @ever-zero/core · governance/provider.ts — the swappable governance seam + its boot context
 * (039-risk-tiers; native, generic phrasing). FR-019 (the swappable seam; Constitution Principle 8),
 * FR-015 (`resolve` runs ONCE at boot), Principle 9 (named-secret resolver — by name only).
 *
 * VENDORED from the AUTHORITATIVE spec contract `docs/specs/039-risk-tiers/contracts/risk-tier.ts`
 * (the spec copy is authoritative). The DEFAULT impl (U3+) maps the tier through `TIER_POSTURE`; a
 * later 047 framework MAY contribute tier-conditional controls BEHIND this seam but may only TIGHTEN
 * the resulting posture (the floor, FR-014). PURE TYPES only: NO IO, NO vendor import (Principle 8).
 */

import type { RiskTier } from "./risk-tier.js";
import type { GovernancePosture } from "./posture.js";
import type { AuditSink } from "./event.js";

export interface GovernanceContext {
  /** Where the active audit sink lives; absence on a mandated-audit tier fails closed (Acceptance #9). */
  auditSink?: AuditSink;
  /** Named-secret resolver (Principle 9) — for any audit/kill-switch transport secret. */
  resolveSecret?(name: string): Promise<string | undefined>;
}

/**
 * The governance seam (FR-019, Principle 8). The default impl maps the tier through `TIER_POSTURE`;
 * a 047 framework MAY contribute tier-conditional controls behind this seam but may only TIGHTEN
 * the resulting posture (the floor, FR-014). `resolve` runs ONCE at boot (FR-015).
 */
export interface GovernanceProvider {
  resolve(tier: RiskTier, ctx: GovernanceContext): Promise<GovernancePosture> | GovernancePosture;
}
