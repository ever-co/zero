/**
 * @ever-zero/compliance-sec · framework.ts — the SEC contribution behind the 039 GovernanceProvider seam +
 * the kernel framework-registry ADAPTER + the honest posture report (047-compliance-sec; U2/T006-T010,
 * T018). FR-001 (registers behind the seam, mints no primitive), FR-003 (edits nothing in core/039),
 * FR-004/FR-005/FR-007 (the three families), FR-008 (tighten-only), FR-012 (certifies nothing),
 * NFR-003 (no kernel edit), NFR-006 (no SEC type crosses the seam).
 *
 * The SEC package contributes via a framework-contribution ADAPTER, NOT by winning the governance
 * token: {@link toFrameworkContribution} projects the SEC's `SecFrameworkContribution` onto the kernel's
 * EXISTING placeholder shape `{ name, minTier?, tighten? }` (the kernel's `governance-resolve.ts`
 * placeholder). This honors the always-on engine (no plugin WINS the seam, FR-001/FR-003) and lets the
 * package's integration tests drive the REAL engine handshake (FR-018) + floor-guard (FR-014) offline
 * WITHOUT touching kernel source. The local {@link FrameworkContribution} alias mirrors the kernel
 * placeholder so the package stays decoupled from `@ever-zero/kernel` (a dev-only dep) — additive-later when
 * the kernel threads frameworks from the selection.
 *
 * SEC double-quote house style; pure (no IO).
 *
 * [NEEDS CLARIFICATION] SEC scope granularity — whether SEC scope can be narrowed per-route / per-sub-
 * agent or applies deployment-wide (the proposed default, encoded here: the contribution applies wherever
 * it is SELECTED, deployment-wide; per-scope tightening via the 039 override is deferred to v2). [NEEDS
 * CLARIFICATION] the minimum attributable `actor` on a 17a-4 record inherits 039's same open item.
 */

import { compareRiskTier, TIER_POSTURE } from "@ever-zero/core/governance";
import type {
  GovernancePosture,
  GovernanceProvider,
  GovernanceContext,
  RiskTier,
} from "@ever-zero/core/governance";

import type {
  SecComplianceConfig,
  SecFrameworkContribution,
  SecGovernanceContribution,
} from "./contract.js";
import { SEC_RULES, SEC_DISCLOSURE_REQUIREMENTS } from "./contract.js";
import { SEC_MINIMUM_TIER, meetsSecMinimum, supervisedTighten } from "./supervision/supervision.js";
import { defaultSec17a4Profile, sinkConformsTo17a4 } from "./recordkeeping/audit-profile.js";
import type { Sec17a4Sink } from "./recordkeeping/audit-profile.js";

/**
 * A MINIMAL local mirror of the kernel's framework-contribution placeholder
 * (`@ever-zero/kernel`'s `FrameworkContribution`, `governance-resolve.ts`). Re-derived here so the package
 * does NOT depend on `@ever-zero/kernel` at runtime (the kernel is a dev-only dep used by tests). Kept
 * structurally identical so {@link toFrameworkContribution} is assignable to the real kernel shape.
 * Additive-later: when the kernel threads `frameworks` from the selection it consumes exactly this.
 */
export interface FrameworkContribution {
  /** The opaque framework token (here always the package name). */
  name: string;
  /** The minimum required tier; selecting it under a lower active tier is a config error (FR-018). */
  minTier?: RiskTier;
  /** The tier-conditional posture contribution (tighten-only — folded through the kernel floor-guard). */
  tighten?: Partial<GovernancePosture>;
}

/**
 * Build the SEC framework contribution (the bundle of tightening controls) from optional config. The
 * three families: Supervision (the minimum tier — raise-only from the config, never below the package
 * floor), Recordkeeping (the 17a-4 audit profile over the existing AuditSink), Disclosures (the
 * required-presence set). Pure data, no IO. A config `minTier` may only RAISE the floor (FR-008).
 */
export function buildSecContribution(config?: SecComplianceConfig): SecFrameworkContribution {
  const minimumTier = resolveMinimumTier(config?.minTier);
  return {
    framework: "sec",
    minimumTier,
    auditProfile: defaultSec17a4Profile(config?.audit?.retention),
    disclosures: SEC_DISCLOSURE_REQUIREMENTS,
    rules: SEC_RULES,
  };
}

/** Resolve the effective SEC minimum tier — the package floor, raised (never lowered) by config. */
function resolveMinimumTier(configured: RiskTier | undefined): RiskTier {
  if (configured === undefined) return SEC_MINIMUM_TIER;
  // Raise-only: a configured value below the package floor is rejected (tighten-only, FR-008).
  if (compareRiskTier(configured, SEC_MINIMUM_TIER) < 0) {
    throw new Error(
      `[compliance-sec] minTier '${configured}' is below the SEC supervisory floor ` +
        `'${SEC_MINIMUM_TIER}' (the framework may only RAISE the floor, never lower it — FR-008)`,
    );
  }
  return configured;
}

/**
 * Project a `SecFrameworkContribution` onto the kernel's generic framework placeholder
 * `{ name, minTier?, tighten? }` (FR-001/NFR-006). The ADAPTER is the registration path: it exposes
 * ONLY the generic 039 shape — no SEC rule data, no SEC vocabulary — so nothing SEC-specific crosses
 * the seam. `tighten` is the supervised posture patch (tighten-only); `minTier` is the supervisory
 * floor. The kernel's existing `applyFrameworks`/`floorGuard` consume this unchanged.
 */
export function toFrameworkContribution(
  contribution: SecFrameworkContribution,
): FrameworkContribution {
  return {
    name: "@ever-zero/compliance-sec",
    minTier: contribution.minimumTier,
    tighten: supervisedTighten(),
  };
}

/**
 * Wrap the base 039 `GovernanceProvider` with the SEC tightening (FR-001/FR-008). `resolve` runs the
 * base provider, asserts the active tier meets the SEC minimum (the 039 FR-018 handshake), raises the
 * floor to the supervised posture, and (when an audit sink is present) asserts 17a-4 conformance (fail
 * closed, FR-006). It NEVER sets an axis laxer than the base produced — a loosening is rejected by the
 * 039 kernel floor-guard (this wrapper adds no second guard, NFR-005). Runs ONCE at boot (NFR-007).
 */
export function contributeSec(
  base: GovernanceProvider,
  config?: SecComplianceConfig,
): SecGovernanceContribution {
  const contribution = buildSecContribution(config);
  return {
    base,
    contribution,
    async resolve(tier: RiskTier, ctx: GovernanceContext): Promise<GovernancePosture> {
      if (!meetsSecMinimum(tier, contribution.minimumTier)) {
        throw new Error(
          `[compliance-sec] active tier '${tier}' is below the SEC supervisory minimum ` +
            `'${contribution.minimumTier}' (FR-004/FR-018 — raise risk_tier or remove the framework)`,
        );
      }
      const basePosture = await base.resolve(tier, ctx);
      // Fail closed on a non-conforming/absent 17a-4 sink when the posture mandates audit (FR-006).
      if (basePosture.auditMandated) {
        const caps = (ctx.auditSink as Partial<Sec17a4Sink> | undefined)?.capabilities;
        const verdict = sinkConformsTo17a4(
          typeof caps === "function" ? caps.call(ctx.auditSink) : undefined,
          contribution.auditProfile,
        );
        if (!verdict.conforms) {
          throw new Error(
            `[compliance-sec] the configured AuditSink does not satisfy the Rule 17a-4 profile ` +
              `(failing: ${verdict.failing.join(", ")}) — fail closed (FR-006/NFR-002)`,
          );
        }
      }
      // Tighten-only: take the stricter of base vs the supervised posture (the floor only rises).
      const supervised = supervisedTighten();
      return {
        ...basePosture,
        auditMandated: basePosture.auditMandated || supervised.auditMandated === true,
        toolScopeEnforced: basePosture.toolScopeEnforced || supervised.toolScopeEnforced === true,
      };
    },
  };
}

/**
 * The honest SEC posture report is now homed in `report.ts` (U5/T030 — the canonical by-path module).
 * Re-exported here so the U2 `secPostureReport` binding keeps working (additive — single source of
 * truth, no existing export removed). FR-012 (certifies nothing, fabricates nothing).
 */
export { secPostureReport } from "./report.js";
