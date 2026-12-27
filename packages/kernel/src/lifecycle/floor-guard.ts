/**
 * The kernel governance FLOOR-GUARD (039-risk-tiers; T034, U3).
 *
 * The declared `risk_tier` is a FLOOR resolved once at boot and MONOTONIC across every axis. A
 * contribution to the resolved `GovernancePosture` — a future 047 framework control, a per-route
 * tightening, or a self-improvement commit — may only TIGHTEN it, never loosen it (FR-014,
 * Acceptance #10/#11; Constitution Principle 10: self-improvement may never lower the tier floor).
 * This guard is the seam those contributions pass through:
 *
 *   - a `minTier` raises the posture to AT LEAST that tier (via `TIER_POSTURE` + the per-axis
 *     strictness order — `compareRiskTier` for the tier axis, the closed `GATE_DISPOSITIONS` /
 *     `PERMISSION_MODE_STRICTNESS_ORDER` lists + the boolean axes for the rest);
 *   - a `tighten` patch may raise any axis to a STRICTER value; a patch that LOWERS any axis throws.
 *
 * A tightening contribution is ACCEPTED and returned as the new, stricter, FROZEN posture; a
 * loosening one on ANY axis throws — never silently ignored, never applied (fail-closed). The input
 * posture is never mutated (additive — CON-001).
 *
 * NOT-YET-BUILT DEP (047 framework registry): the contribution shape is a MINIMAL local placeholder
 * ({ minTier?, tighten? }) — no real registry, no 047 package, no regulator named. 047 contributes
 * BEHIND this guard later (additive).
 *
 * Vendor-free: imports only the structural governance seam types + the pure strictness orderings
 * from `@ever-zero/core`. No IO, no model, no network. @ever-zero/kernel SINGLE-quote house style.
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/floor-guard.ts
 */

import {
  TIER_POSTURE,
  GATE_DISPOSITIONS,
  PERMISSION_MODE_STRICTNESS_ORDER,
  compareRiskTier,
} from '@ever-zero/core';
import type {
  GovernancePosture,
  RiskTier,
  GateDisposition,
  PermissionModeDefault,
} from '@ever-zero/core';

/**
 * A MINIMAL local placeholder for a posture contribution (a stand-in 047 framework control, a
 * per-route override, or a self-improvement change). 047 owns the real registry/shape; this is the
 * SEAM it passes through. Both fields are optional — an empty contribution is a no-op.
 */
export interface PostureContribution {
  /** Raise the posture to AT LEAST this tier (the FLOOR can only go up, FR-014). */
  minTier?: RiskTier;
  /** A per-axis tightening patch; each provided axis may only become STRICTER, never laxer. */
  tighten?: Partial<GovernancePosture>;
}

/**
 * Apply a contribution to the active posture under the tighten-only floor invariant (FR-014). Returns
 * a new FROZEN posture at least as strict as the input on every axis; THROWS if the contribution
 * loosens any axis. The input is never mutated.
 *
 * Order of application: a `minTier` RAISES the posture to AT LEAST that tier's `TIER_POSTURE` (a
 * minimum — a `minTier` at or below the active tier is a no-op raise, never a violation, since the
 * floor is already satisfied), then the `tighten` patch is folded in (each provided axis taking the
 * stricter of current/patch). A `tighten` patch value that is STRICTLY LAXER than the current value
 * — including a `tighten.tier` BELOW the active tier — is a violation and throws (fail-closed).
 */
export function floorGuard(
  active: GovernancePosture,
  contribution: PostureContribution,
): GovernancePosture {
  let next: GovernancePosture = active;

  // 1) minTier — a MINIMUM: raise the floor to at least the named tier. A minTier at/below the active
  // tier leaves the floor untouched (already satisfied); it is never a violation by itself, because a
  // minimum requirement that is already met cannot loosen anything (tighten-only floor, FR-014).
  if (contribution.minTier !== undefined && compareRiskTier(contribution.minTier, next.tier) > 0) {
    next = mergeStricter(next, TIER_POSTURE[contribution.minTier]);
  }

  // 2) tighten patch — each provided axis may only become STRICTER, never laxer (throws on a loosen).
  if (contribution.tighten !== undefined) {
    next = applyTighten(next, contribution.tighten);
  }

  return Object.freeze({ ...next });
}

/**
 * Take the stricter of each axis between `current` and `candidate`, producing a posture at least as
 * strict as both. Used when raising the floor to a `minTier`'s `TIER_POSTURE`. Never loosens —
 * `TIER_POSTURE` is monotone, so a higher tier is at-least-as-strict on every axis. The tier label
 * is the stricter of the two tiers.
 */
function mergeStricter(
  current: GovernancePosture,
  candidate: GovernancePosture,
): GovernancePosture {
  const tier = compareRiskTier(candidate.tier, current.tier) >= 0 ? candidate.tier : current.tier;
  return {
    tier,
    permissionModeDefault: stricterMode(current.permissionModeDefault, candidate.permissionModeDefault),
    gateDisposition: stricterDisposition(current.gateDisposition, candidate.gateDisposition),
    auditMandated: current.auditMandated || candidate.auditMandated,
    toolScopeEnforced: current.toolScopeEnforced || candidate.toolScopeEnforced,
    killSwitchEnabled: current.killSwitchEnabled || candidate.killSwitchEnabled,
  };
}

/**
 * Fold a `tighten` patch into the posture, axis by axis. Each provided axis must be AT LEAST as
 * strict as the current value; a strictly-laxer value throws (fail-closed, FR-014). Absent axes are
 * preserved unchanged. The `tier` axis (if patched) is treated like `minTier` — it may only rise.
 */
function applyTighten(
  current: GovernancePosture,
  patch: Partial<GovernancePosture>,
): GovernancePosture {
  const out: GovernancePosture = { ...current };

  if (patch.tier !== undefined) {
    if (compareRiskTier(patch.tier, current.tier) < 0) {
      throw floorViolation(
        `a contribution would LOWER the tier floor from '${current.tier}' to '${patch.tier}'`,
      );
    }
    out.tier = patch.tier;
  }
  if (patch.permissionModeDefault !== undefined) {
    assertNotLaxer(
      PERMISSION_MODE_STRICTNESS_ORDER.indexOf(patch.permissionModeDefault),
      PERMISSION_MODE_STRICTNESS_ORDER.indexOf(current.permissionModeDefault),
      'permission-mode default',
      current.permissionModeDefault,
      patch.permissionModeDefault,
    );
    out.permissionModeDefault = patch.permissionModeDefault;
  }
  if (patch.gateDisposition !== undefined) {
    assertNotLaxer(
      GATE_DISPOSITIONS.indexOf(patch.gateDisposition),
      GATE_DISPOSITIONS.indexOf(current.gateDisposition),
      'gate disposition',
      current.gateDisposition,
      patch.gateDisposition,
    );
    out.gateDisposition = patch.gateDisposition;
  }
  if (patch.auditMandated !== undefined) {
    assertBoolNotLaxer(patch.auditMandated, current.auditMandated, 'auditMandated');
    out.auditMandated = patch.auditMandated;
  }
  if (patch.toolScopeEnforced !== undefined) {
    assertBoolNotLaxer(patch.toolScopeEnforced, current.toolScopeEnforced, 'toolScopeEnforced');
    out.toolScopeEnforced = patch.toolScopeEnforced;
  }
  if (patch.killSwitchEnabled !== undefined) {
    assertBoolNotLaxer(patch.killSwitchEnabled, current.killSwitchEnabled, 'killSwitchEnabled');
    out.killSwitchEnabled = patch.killSwitchEnabled;
  }
  return out;
}

/** The stricter of two permission-mode defaults under `PERMISSION_MODE_STRICTNESS_ORDER`. */
function stricterMode(a: PermissionModeDefault, b: PermissionModeDefault): PermissionModeDefault {
  return PERMISSION_MODE_STRICTNESS_ORDER.indexOf(a) >= PERMISSION_MODE_STRICTNESS_ORDER.indexOf(b)
    ? a
    : b;
}

/** The stricter of two gate dispositions under `GATE_DISPOSITIONS` (allow < ask < deny). */
function stricterDisposition(a: GateDisposition, b: GateDisposition): GateDisposition {
  return GATE_DISPOSITIONS.indexOf(a) >= GATE_DISPOSITIONS.indexOf(b) ? a : b;
}

/** Throw when a patched ordinal axis is strictly laxer than the current value. */
function assertNotLaxer(
  patchIndex: number,
  currentIndex: number,
  axis: string,
  current: string,
  patched: string,
): void {
  if (patchIndex < currentIndex) {
    throw floorViolation(
      `a contribution would LOOSEN the ${axis} from '${current}' to '${patched}'`,
    );
  }
}

/** Throw when a boolean axis is turned OFF after being on (true is the strict state for every axis). */
function assertBoolNotLaxer(patched: boolean, current: boolean, axis: string): void {
  if (current && !patched) {
    throw floorViolation(`a contribution would turn OFF the mandated '${axis}' axis`);
  }
}

/** A floor-violation error — a loosening contribution is a hard governance failure (fail-closed). */
function floorViolation(detail: string): Error {
  return new Error(`risk-tier floor violated: ${detail} (FR-014; the floor may only TIGHTEN)`);
}
