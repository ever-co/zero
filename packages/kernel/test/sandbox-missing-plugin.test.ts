/**
 * @ever-zero/kernel — the FR-006 typed sandbox selection error (054, T009; clarification: hard-fail,
 * routed to Governance).
 *
 * `sandbox: agentos` with NO installed backend produces a clear, typed error naming the missing
 * plugin at BOOT — DISTINCT from the run-time `SandboxNotProvisionedError` (`code`
 * `'sandbox-not-provisioned'`) — NEVER a silent node:vm fallback (the operator explicitly picked
 * a backend). Both at REAL boot (the generic provider pass throws PROVIDER_UNRESOLVED, the 051
 * FR-018 twin) and via the `resolveSandbox` defensive twin (the typed `SandboxSelectionError`).
 */

import { describe, it, expect } from 'vitest';
import {
  bootFromPlugins,
  resolveSandbox,
  SandboxSelectionError,
  Registry,
  Selection,
  type KernelOptions,
} from '../src/index.js';

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: { sandbox: 'agentos' }, extensions: [] },
    mode: 'dev',
    ...overrides,
  };
}

describe('selected-but-missing sandbox backend (FR-006 — hard fail at boot)', () => {
  it('boot throws the typed PROVIDER_UNRESOLVED naming the selection — no silent node:vm fallback', async () => {
    await expect(bootFromPlugins(baseOpts(), [])).rejects.toMatchObject({
      code: 'PROVIDER_UNRESOLVED',
    });
    await expect(bootFromPlugins(baseOpts(), [])).rejects.toThrow(/agentos/);
  });

  it('resolveSandbox (the defensive twin) throws the typed SandboxSelectionError naming the plugin', () => {
    const registry = new Registry();
    const selection = new Selection({ providers: { sandbox: 'agentos' }, extensions: [] });
    try {
      resolveSandbox({ registry, selection });
      expect.unreachable('resolveSandbox must throw for a selected-but-missing backend');
    } catch (err) {
      expect(err).toBeInstanceOf(SandboxSelectionError);
      const e = err as SandboxSelectionError;
      // Typed + boot-distinct: reason names the MISSING-PLUGIN case, not the run-time
      // 'sandbox-not-provisioned' code (contract I8).
      expect(e.reason).toBe('sandbox-plugin-not-installed');
      expect(e.selection).toBe('agentos');
      expect(e.message).toContain('plugin-sandbox-agentos');
      expect((e as { code?: string }).code).not.toBe('sandbox-not-provisioned');
    }
  });

  it('an explicit selection is NEVER silently degraded to the floor by the resolver', () => {
    const registry = new Registry();
    const selection = new Selection({ providers: { sandbox: 'agentos' }, extensions: [] });
    // Even with a host option present, an explicit selection that resolves nothing hard-fails.
    const option = { backend: 'quickjs-wasm', create: () => ({ backend: 'quickjs-wasm', run: async () => ({ ok: true, terminated: false }) }) };
    expect(() =>
      resolveSandbox({ registry, selection, optionsProvider: option as never }),
    ).toThrowError(SandboxSelectionError);
  });
});
