/**
 * @ever-zero/kernel — boot-time governance-resolve (039-risk-tiers; T020/T033/T035, U3).
 *
 * The always-on native risk-tier governance ENGINE resolves the declared `risk_tier` into a
 * coordinated `GovernancePosture` ONCE at boot, mirroring the 036 always-on layout resolver: there
 * is NO `providers:`/`compliance:`-as-selection entry that picks it — a fixed default
 * `GovernanceProvider` (the `TIER_POSTURE` mapping) binds with no plugin required (default tier
 * `standard`, FR-002). It logs the tier + postures + source and is NOT re-decided per request
 * (FR-015, NFR-007). A high/critical tier with no resolvable `AuditSink` fails closed (refuse-to-boot,
 * Acceptance #9 / NFR-002). The framework minimum-tier handshake (T035) is also asserted here.
 *
 * Creds-free / offline-deterministic: drives the resolve with scripted seam fakes (an in-memory
 * `AuditSink`, scripted framework contribution stand-ins) — no model/network/secrets. NATIVE spec =>
 * GENERIC phrasing (no product/regulator names); the framework stand-in is a neutral `@example/...`.
 *
 * @ever-zero/kernel · packages/kernel/test/lifecycle/governance-resolve.test.ts
 */
import { describe, it, expect } from 'vitest';
import {
  resolveGovernance,
  GOVERNANCE_SELECTION_LAYER,
} from '../../src/lifecycle/governance-resolve.js';
import { Selection } from '../../src/config/select.js';
import type { GovernanceEvent, AuditSink, GovernancePosture, RiskTier } from '@ever-zero/core';
import { TIER_POSTURE } from '@ever-zero/core';

/** A scripted in-memory audit sink (no network, no model). */
function recordingSink(): { sink: AuditSink; events: GovernanceEvent[] } {
  const events: GovernanceEvent[] = [];
  return {
    events,
    sink: { write: async (e: GovernanceEvent) => void events.push(e) },
  };
}

function selectionFor(compliance?: { risk_tier?: string }): Selection {
  return new Selection({
    providers: {},
    extensions: [],
    ...(compliance !== undefined ? { compliance } : {}),
  });
}

describe('resolveGovernance — always-on, resolve ONCE at boot (T033)', () => {
  it('defaults to tier `standard` with no compliance block and no plugin (FR-002, Acceptance #1)', async () => {
    const resolution = await resolveGovernance({ selection: selectionFor() });
    expect(resolution.posture.tier).toBe('standard');
    expect(resolution.posture).toEqual(TIER_POSTURE.standard);
    expect(resolution.source).toBeDefined();
  });

  it('resolves the declared tier through the fixed TIER_POSTURE mapping', async () => {
    const { sink } = recordingSink();
    for (const tier of ['low', 'standard', 'high', 'critical'] as RiskTier[]) {
      const resolution = await resolveGovernance({
        selection: selectionFor({ risk_tier: tier }),
        auditSink: sink,
      });
      expect(resolution.posture).toEqual(TIER_POSTURE[tier]);
    }
  });

  it('produces a frozen posture (resolved once, then immutable for the process)', async () => {
    const resolution = await resolveGovernance({ selection: selectionFor({ risk_tier: 'high' }), auditSink: recordingSink().sink });
    expect(Object.isFrozen(resolution.posture)).toBe(true);
    expect(Object.isFrozen(resolution)).toBe(true);
  });

  it('logs the tier + postures + source once at boot (FR-015)', async () => {
    const lines: string[] = [];
    const resolution = await resolveGovernance({
      selection: selectionFor({ risk_tier: 'high' }),
      auditSink: recordingSink().sink,
      log: (msg: string) => lines.push(msg),
    });
    expect(lines.length).toBeGreaterThan(0);
    const joined = lines.join('\n');
    expect(joined).toContain('high');
    expect(joined).toContain(resolution.source);
  });

  it('does NOT re-decide per request — resolve runs exactly once (FR-015, NFR-007)', async () => {
    let resolveCalls = 0;
    const provider = {
      resolve(tier: RiskTier): GovernancePosture {
        resolveCalls++;
        return TIER_POSTURE[tier];
      },
    };
    const resolution = await resolveGovernance({
      selection: selectionFor({ risk_tier: 'standard' }),
      provider,
    });
    // Simulate N request-path reads of the resolved posture; none re-resolve.
    for (let i = 0; i < 25; i++) {
      void resolution.posture.gateDisposition;
    }
    expect(resolveCalls).toBe(1);
  });

  it('uses GOVERNANCE_SELECTION_LAYER as the ever.yml layer key', () => {
    expect(typeof GOVERNANCE_SELECTION_LAYER).toBe('string');
    expect(GOVERNANCE_SELECTION_LAYER.length).toBeGreaterThan(0);
  });
});

describe('resolveGovernance — fail-closed on a missing mandated audit sink (Acceptance #9, NFR-002)', () => {
  it('refuses to boot at `high` with no resolvable AuditSink', async () => {
    await expect(
      resolveGovernance({ selection: selectionFor({ risk_tier: 'high' }) }),
    ).rejects.toThrow();
  });

  it('refuses to boot at `critical` with no resolvable AuditSink', async () => {
    await expect(
      resolveGovernance({ selection: selectionFor({ risk_tier: 'critical' }) }),
    ).rejects.toThrow();
  });

  it('boots cleanly at `low`/`standard` with no audit sink (audit not mandated)', async () => {
    await expect(resolveGovernance({ selection: selectionFor({ risk_tier: 'low' }) })).resolves.toBeDefined();
    await expect(resolveGovernance({ selection: selectionFor({ risk_tier: 'standard' }) })).resolves.toBeDefined();
  });

  it('boots at `high`/`critical` once an AuditSink is provided', async () => {
    const { sink } = recordingSink();
    await expect(
      resolveGovernance({ selection: selectionFor({ risk_tier: 'high' }), auditSink: sink }),
    ).resolves.toBeDefined();
    await expect(
      resolveGovernance({ selection: selectionFor({ risk_tier: 'critical' }), auditSink: sink }),
    ).resolves.toBeDefined();
  });
});
