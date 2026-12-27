/**
 * @ever-zero/kernel — governance posture attached to a full kernel boot (039-risk-tiers; T042, U3).
 *
 * Asserts the always-on governance resolve is WIRED into the kernel lifecycle: every successful boot
 * attaches a frozen `GovernancePosture` to `ResolvedRuntime.posture`, resolved ONCE from the declared
 * `compliance.risk_tier` (default `standard`, FR-002) through the fixed `TIER_POSTURE` mapping. A
 * mandated-audit tier (high/critical) with no resolvable `AuditSink` REFUSES to boot (fail-closed,
 * Acceptance #9). An invalid `risk_tier` is rejected at `Selection` construction (FR-016).
 *
 * Creds-free: no plugins, a mocked secrets provider, no network/model/filesystem writes.
 *
 * @ever-zero/kernel · packages/kernel/test/lifecycle/governance-boot.test.ts
 */
import { describe, it, expect, vi } from 'vitest';
import { bootFromPlugins, type KernelOptions, type SecretsProvider } from '../../src/index.js';
import { TIER_POSTURE } from '@ever-zero/core';

const fakeSecrets: SecretsProvider = {
  get: vi.fn(() => undefined),
  has: () => false,
};

function opts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    secretsProvider: fakeSecrets,
    ...overrides,
  };
}

describe('kernel boot — governance posture wired in (T042)', () => {
  it('attaches the default `standard` posture when no compliance block is declared (FR-002)', async () => {
    const resolved = await bootFromPlugins(opts(), []);
    expect(resolved.posture).toBeDefined();
    expect(resolved.posture?.tier).toBe('standard');
    expect(resolved.posture).toEqual(TIER_POSTURE.standard);
    expect(Object.isFrozen(resolved.posture)).toBe(true);
  });

  it('resolves the declared tier `low` once at boot', async () => {
    const resolved = await bootFromPlugins(
      opts({ selection: { providers: {}, extensions: [], compliance: { risk_tier: 'low' } } }),
      [],
    );
    expect(resolved.posture).toEqual(TIER_POSTURE.low);
  });

  it('REFUSES to boot at `high` with no resolvable AuditSink (fail-closed, Acceptance #9)', async () => {
    await expect(
      bootFromPlugins(
        opts({ selection: { providers: {}, extensions: [], compliance: { risk_tier: 'high' } } }),
        [],
      ),
    ).rejects.toThrow();
  });

  it('REJECTS an invalid risk_tier at construction (FR-016)', () => {
    expect(() =>
      bootFromPlugins(
        opts({
          selection: { providers: {}, extensions: [], compliance: { risk_tier: 'extreme' as never } },
        }),
        [],
      ),
    ).toThrow(/risk_tier/);
  });
});
