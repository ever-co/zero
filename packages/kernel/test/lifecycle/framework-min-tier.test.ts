/**
 * @ever-zero/kernel — the framework minimum-tier handshake (039-risk-tiers; T021/T035, U3).
 *
 * Engine-side handshake ONLY (FR-018): a stand-in framework declaring a minimum required tier ABOVE
 * the active `risk_tier` is a configuration error (never a silent enable under an insufficient tier);
 * a framework whose minimum is met enables cleanly and TIGHTENS the floor. The registry + the
 * framework packages themselves are owned by 047 — NOT built here. This drives the handshake with
 * SCRIPTED framework contribution stand-ins (no real registry, no 047 package, no regulator named).
 *
 * Creds-free / offline-deterministic; NATIVE spec => GENERIC phrasing; the framework stand-in uses a
 * neutral `@example/framework-x` token.
 *
 * @ever-zero/kernel · packages/kernel/test/lifecycle/framework-min-tier.test.ts
 */
import { describe, it, expect } from 'vitest';
import { resolveGovernance } from '../../src/lifecycle/governance-resolve.js';
import { Selection } from '../../src/config/select.js';
import type { AuditSink, GovernanceEvent } from '@ever-zero/core';

function recordingSink(): AuditSink {
  const events: GovernanceEvent[] = [];
  return { write: async (e: GovernanceEvent) => void events.push(e) };
}

function selectionFor(risk_tier: string): Selection {
  return new Selection({ providers: {}, extensions: [], compliance: { risk_tier } });
}

describe('framework minimum-tier handshake (T035, FR-018)', () => {
  it('rejects a framework requiring a tier ABOVE the active risk_tier (config error)', async () => {
    await expect(
      resolveGovernance({
        selection: selectionFor('standard'),
        frameworks: [{ name: '@example/framework-x', minTier: 'critical' }],
      }),
    ).rejects.toThrow(/@example\/framework-x|tier/i);
  });

  it('enables cleanly when the framework minimum is MET by the active tier', async () => {
    const resolution = await resolveGovernance({
      selection: selectionFor('critical'),
      auditSink: recordingSink(),
      frameworks: [{ name: '@example/framework-x', minTier: 'high' }],
    });
    expect(resolution.posture.tier).toBe('critical');
  });

  it('a framework that TIGHTENS the posture applies its contribution (floor stays monotone)', async () => {
    // standard does not mandate audit; a framework whose minimum (high) is MET by the active tier
    // RAISES the floor to high, which DOES mandate audit — so an audit sink must be present for the
    // tightened posture to boot.
    const resolution = await resolveGovernance({
      selection: selectionFor('high'),
      auditSink: recordingSink(),
      frameworks: [{ name: '@example/framework-x', minTier: 'high', tighten: { toolScopeEnforced: true } }],
    });
    // Floor stayed at least `high`-strict: audit mandated + tool scope enforced.
    expect(resolution.posture.auditMandated).toBe(true);
    expect(resolution.posture.toolScopeEnforced).toBe(true);
  });

  it('a framework that tries to LOOSEN the floor is rejected', async () => {
    await expect(
      resolveGovernance({
        selection: selectionFor('high'),
        auditSink: recordingSink(),
        frameworks: [{ name: '@example/framework-x', tighten: { auditMandated: false } }],
      }),
    ).rejects.toThrow();
  });
});
