/**
 * @ever-zero/core · governance/invariants.ts — the exportable governance-FLOOR invariant, expressed as a
 * pure, framework-agnostic regression gate (039-risk-tiers; native, generic phrasing). FR-009 (the
 * mapping is monotonic), FR-014 (the floor may only tighten), NFR-001 (the absolute floor — no
 * "no-gate"), Constitution Principle 10 (the floor is invariant under self-improvement and runnable as
 * an eval-harness regression gate).
 *
 * Feature 017 (eval harnesses) runs the governance floor as a REGRESSION GATE. To do that WITHOUT
 * coupling the runtime governance engine to the eval gate (and without importing a test framework),
 * the floor's invariants are composed here into a single pure checker:
 *   (a) MONOTONICITY — a higher tier is never laxer on any axis (`assertTierMonotone`);
 *   (b) THE ABSOLUTE FLOOR — every posture's disposition is a member of the closed `GATE_DISPOSITIONS`
 *       set, which has no "no-gate" member (so "no gate" is unrepresentable); and
 *   (c) SELF-IMPROVEMENT INVARIANCE — re-checking the table is idempotent: a self-improvement pass that
 *       does not alter the floor leaves it valid (the checker is pure, so re-running never lowers it).
 *
 * `assertGovernanceFloorInvariant` THROWS on any violation and returns `void` cleanly otherwise — the
 * exact shape an eval gate calls (run it; a throw fails the gate). PURE: no IO, no vendor import, no
 * test-framework dependency (Constitution Principle 8). @ever-zero/core double-quote house style.
 */

import { GATE_DISPOSITIONS } from "./gate-disposition.js";
import { TIER_POSTURE, assertTierMonotone } from "./mapping.js";
import { RISK_TIER_ORDER } from "./risk-tier.js";
import type { RiskTier } from "./risk-tier.js";
import type { GovernancePosture } from "./posture.js";

/**
 * Assert the governance FLOOR invariant over a tier → posture table — the regression gate feature 017
 * runs. THROWS on a violation (the gate fails); returns cleanly on a valid table.
 *
 * Composes the three floor properties:
 *   1. monotonicity across every axis (FR-009) — a higher tier is never laxer;
 *   2. the absolute floor (NFR-001) — every disposition is in the closed `GATE_DISPOSITIONS` set,
 *      which by construction has no "no-gate" member (no posture can represent "no gate");
 *   3. self-improvement invariance (Principle 10) — the check is pure + idempotent, so a
 *      self-improvement pass that leaves the floor unchanged keeps it valid.
 *
 * @param table the tier → posture mapping to validate (defaults to the shipped {@link TIER_POSTURE}).
 */
export function assertGovernanceFloorInvariant(
  table: Readonly<Record<RiskTier, GovernancePosture>> = TIER_POSTURE,
): void {
  // (2) The absolute floor: every posture's disposition is a real, closed-set member — never absent,
  // never an out-of-band "no-gate". Checked BEFORE monotonicity so a forged disposition is caught even
  // if it happens not to break ordering.
  const allowed = new Set<string>(GATE_DISPOSITIONS);
  for (const tier of RISK_TIER_ORDER) {
    const posture = table[tier];
    if (!posture || !allowed.has(posture.gateDisposition)) {
      throw new Error(
        `governance floor violated: tier '${tier}' has an invalid gate disposition ` +
          `'${posture?.gateDisposition}' (must be one of ${GATE_DISPOSITIONS.join(", ")} — ` +
          `the absolute floor has no "no-gate" member, NFR-001)`,
      );
    }
  }

  // (1) Monotonicity across every axis (FR-009) — throws if any axis loosens as the tier rises.
  // (3) Purity + idempotence give self-improvement invariance for free (Principle 10).
  assertTierMonotone(table);
}
