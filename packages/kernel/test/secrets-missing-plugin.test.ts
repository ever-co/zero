/**
 * @ever-zero/kernel — the FR-018 typed selection error (051, T011; clarification: hard-fail).
 *
 * `secrets.provider: doppler` with NO installed backend produces the clear, typed
 * PROVIDER_UNRESOLVED selection error naming the selection — NEVER a silent env fallback
 * (the operator explicitly picked a backend). Both at REAL boot (the generic provider pass)
 * and via the `resolveSecrets` defensive twin.
 */

import { describe, it, expect } from 'vitest';
import {
  bootFromPlugins,
  resolveSecrets,
  Registry,
  Selection,
  type KernelOptions,
} from '../src/index.js';

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: { secrets: 'doppler' }, extensions: [] },
    mode: 'dev',
    ...overrides,
  };
}

describe('selected-but-missing backend (FR-018 — hard fail, routed to Governance)', () => {
  it('boot throws the typed PROVIDER_UNRESOLVED naming the selection — no silent env fallback', async () => {
    await expect(bootFromPlugins(baseOpts(), [])).rejects.toMatchObject({
      code: 'PROVIDER_UNRESOLVED',
    });
    await expect(bootFromPlugins(baseOpts(), [])).rejects.toThrow(/doppler/);
  });

  it('resolveSecrets (the defensive twin for direct callers) throws the same typed error', () => {
    const registry = new Registry();
    const selection = new Selection({ providers: { secrets: 'doppler' }, extensions: [] });
    expect(() => resolveSecrets({ registry, selection })).toThrowError(/doppler/);
    try {
      resolveSecrets({ registry, selection });
      expect.unreachable('resolveSecrets must throw for a selected-but-missing backend');
    } catch (err) {
      expect((err as { code?: string }).code).toBe('PROVIDER_UNRESOLVED');
      // The error names the token so the operator knows WHICH seam is unresolved.
      expect(String((err as Error).message)).toContain('ever.secrets');
    }
  });
});
