/**
 * @ever-zero/kernel — the governance floor-guard (039-risk-tiers; T019/T034, U3).
 *
 * The declared tier is a FLOOR. A contribution (incl. a future 047 framework control) may only
 * TIGHTEN the resolved posture, never loosen it; a self-improvement-style change cannot lower the
 * floor (FR-014, Acceptance #10/#11). The guard compares an incoming contribution against the
 * active posture via `compareRiskTier` + the per-axis strictness ordering from the contract: a
 * tightening contribution is accepted (and applied as the new, stricter posture); a loosening one
 * on ANY axis throws.
 *
 * Creds-free / offline-deterministic: drives the guard with scripted contribution stand-ins — no
 * model/network/secrets, no real 047 package. NATIVE spec => GENERIC phrasing (no product names).
 *
 * @ever-zero/kernel · packages/kernel/test/lifecycle/floor-guard.test.ts
 */
import { describe, it, expect } from 'vitest';
import { floorGuard } from '../../src/lifecycle/floor-guard.js';
import { TIER_POSTURE } from '@ever-zero/core';
import type { GovernancePosture } from '@ever-zero/core';

const standard: GovernancePosture = TIER_POSTURE.standard;

describe('floorGuard — tighten-only (FR-014, Acceptance #10/#11)', () => {
  it('accepts a contribution that raises the tier floor (low->high tightens)', () => {
    const next = floorGuard(TIER_POSTURE.low, { minTier: 'high' });
    // The result is at least as strict as `high` on every axis.
    expect(next.tier).toBe('high');
    expect(next.auditMandated).toBe(true);
    expect(next.toolScopeEnforced).toBe(true);
  });

  it('accepts a tighten-only `tighten` patch (audit on, scope on)', () => {
    const next = floorGuard(standard, { tighten: { auditMandated: true, toolScopeEnforced: true } });
    expect(next.auditMandated).toBe(true);
    expect(next.toolScopeEnforced).toBe(true);
    // Untouched axes are preserved.
    expect(next.gateDisposition).toBe(standard.gateDisposition);
  });

  it('accepts a no-op contribution (no minTier, no tighten) and returns the same posture', () => {
    const next = floorGuard(standard, {});
    expect(next).toEqual(standard);
  });

  it('treats a `minTier` at/below the active tier as a no-op (minimum already satisfied)', () => {
    // `minTier` is a MINIMUM, not a set — high already exceeds low, so the floor is untouched.
    const next = floorGuard(TIER_POSTURE.high, { minTier: 'low' });
    expect(next).toEqual(TIER_POSTURE.high);
  });

  it('REJECTS a `tighten.tier` that lowers the tier floor (high->low loosens)', () => {
    // An explicit tier SET below the active tier is a loosening contribution => rejected.
    expect(() => floorGuard(TIER_POSTURE.high, { tighten: { tier: 'low' } })).toThrow();
  });

  it('REJECTS a `tighten` patch that loosens the gate disposition', () => {
    // critical is deny-by-default; a patch back to allow-by-default loosens => rejected.
    expect(() =>
      floorGuard(TIER_POSTURE.critical, { tighten: { gateDisposition: 'allow-by-default' } }),
    ).toThrow();
  });

  it('REJECTS a `tighten` patch that turns OFF a mandated axis (audit high->off)', () => {
    expect(() => floorGuard(TIER_POSTURE.high, { tighten: { auditMandated: false } })).toThrow();
  });

  it('REJECTS a `tighten` patch that relaxes the permission-mode default', () => {
    // critical defaults to read-only (strictest); relaxing to bypass loosens => rejected.
    expect(() =>
      floorGuard(TIER_POSTURE.critical, { tighten: { permissionModeDefault: 'bypass' } }),
    ).toThrow();
  });

  it('is invariant under self-improvement — a loosening change throws (Acceptance #11)', () => {
    // A self-improvement contribution that tries to disable the kill-switch at critical loosens.
    expect(() =>
      floorGuard(TIER_POSTURE.critical, { tighten: { killSwitchEnabled: false } }),
    ).toThrow();
  });

  it('never mutates the input posture (returns a new frozen posture)', () => {
    const input = TIER_POSTURE.standard;
    const next = floorGuard(input, { tighten: { auditMandated: true } });
    expect(input.auditMandated).toBe(false); // unchanged
    expect(Object.isFrozen(next)).toBe(true);
  });
});
