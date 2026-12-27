/**
 * @ever-zero/kernel — the ADDITIVELY-WIDENED `SecretsProvider` back-compat contract (051, T007;
 * FR-003/FR-004/FR-009/FR-012/FR-013).
 *
 * Every pre-051 impl stays valid UNCHANGED: `EnvSecretsProvider`, `ScopedSecrets` behavior, and a
 * `get`/`has`-only stub all still satisfy the widened interface; a no-scope `get(name)` resolves
 * exactly as pre-051. The widened members are OPTIONAL and value-free by construction
 * (`SecretMeta`/`SecretDescriptor` carry no value field).
 */

import { describe, it, expect } from 'vitest';
import {
  EnvSecretsProvider,
  ScopedSecrets,
  isProvisioned,
  type SecretsProvider,
  type SecretMeta,
  type SecretScope,
  type SecretDescriptor,
} from '../src/index.js';

describe('additive widening — pre-051 impls stay valid UNCHANGED (FR-012)', () => {
  it('EnvSecretsProvider still satisfies the widened interface; no-scope get is byte-compatible', async () => {
    const provider: SecretsProvider = new EnvSecretsProvider({ GITHUB_TOKEN: 'gh-1' });
    expect(provider.get?.('GITHUB_TOKEN')).toBe('gh-1');
    expect(provider.has?.('GITHUB_TOKEN')).toBe(true);
    expect(provider.get?.('ABSENT')).toBeUndefined();
    // the widened members are OPTIONAL — Env does not implement them, and that is valid.
    expect(provider.list).toBeUndefined();
    expect(provider.set).toBeUndefined();
    expect(provider.delete).toBeUndefined();
  });

  it('a get/has-only stub (the historical shape) compiles + behaves against the widened type', async () => {
    const stub: SecretsProvider = {
      get: (name: string) => (name === 'X' ? 'x-value' : undefined),
      has: (name: string) => name === 'X',
    };
    expect(stub.get?.('X')).toBe('x-value');
    // a scope-aware call against a scope-ignorant impl is legal — the scope param is optional.
    const scoped: SecretScope = { project: 'acme', environment: 'production' };
    expect(await stub.get?.('X', scoped)).toBe('x-value');
  });

  it('ScopedSecrets over Env behaves exactly as pre-051 (least privilege intact, FR-013)', async () => {
    const scoped = new ScopedSecrets(new EnvSecretsProvider({ A: '1' }), ['A']);
    const granted = await scoped.handle('A').resolveStatus();
    expect(granted).toEqual({ status: 'provisioned', name: 'A', value: '1' });
    expect(isProvisioned(granted)).toBe(true);
    await expect(scoped.handle('B').resolveStatus()).resolves.toEqual({
      status: 'denied',
      name: 'B',
    });
    await expect(scoped.handle('A').resolve()).resolves.toBe('1');
  });
});

describe('the widened management members (FR-004) — a full-CRUD impl is expressible', () => {
  it('list/set/delete round-trip; SecretMeta is value-free by construction (NFR-002)', async () => {
    const store = new Map<string, string>();
    const full: SecretsProvider = {
      get: (name) => store.get(name),
      has: (name) => store.has(name),
      list: async () => [...store.keys()].map((name): SecretMeta => ({ name })),
      set: async (name, value) => void store.set(name, value),
      delete: async (name) => void store.delete(name),
    };
    await full.set?.('S', 'v');
    const metas = await full.list?.();
    expect(metas).toEqual([{ name: 'S' }]);
    expect(JSON.stringify(metas)).not.toContain('"v"');
    await full.delete?.('S');
    expect(await full.list?.()).toEqual([]);
  });

  it('SecretDescriptor is the value-free form model (FR-008) — shape only', () => {
    const d: SecretDescriptor = {
      name: 'GITHUB_TOKEN',
      label: 'GitHub token',
      required: true,
      group: 'git',
      help: 'a fine-grained PAT with contents scope',
    };
    expect(Object.keys(d)).not.toContain('value');
  });
});
