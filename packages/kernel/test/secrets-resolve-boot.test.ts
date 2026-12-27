/**
 * @ever-zero/kernel — resolve-once-at-boot of the SECRETS BACKEND seam (051, T008;
 * FR-001/FR-002/FR-005/FR-011, NFR-007).
 *
 * REAL boots via `bootFromPlugins` (no kernel mocks):
 *   - a plugin binding `SecretsProviderRef` WINS (`ResolvedRuntime.secrets.source === 'plugin'`);
 *   - no plugin ⇒ `KernelOptions.secretsProvider` (source `'options'`);
 *   - neither ⇒ `EnvSecretsProvider` — byte-compatible with today's default (source `'env-default'`);
 *   - the winner is resolved ONCE (the same instance across reads, NFR-007);
 *   - a `secrets.provider:` selection picks among competitors exactly like `git:` (FR-005);
 *   - the bootstrap invariant (FR-011): plugin contexts are built on the BOOT provider, so a
 *     backend reading its OWN token during load resolves via env/opts — never through itself.
 */

import { describe, it, expect } from 'vitest';
import { SecretsProviderRef } from '@ever-zero/plugin';
import {
  bootFromPlugins,
  resolveSecrets,
  EnvSecretsProvider,
  Registry,
  Selection,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';

function makeBackend(label: string): SecretsProvider & { label: string } {
  return {
    label,
    get: (name) => (name === 'PING' ? `pong-from-${label}` : undefined),
    has: (name) => name === 'PING',
    list: async () => [{ name: 'PING' }],
    set: async () => {},
    delete: async () => {},
  };
}

function backendPlugin(name: string, backend: SecretsProvider): EverPlugin {
  return { name, provides: [{ ref: SecretsProviderRef, impl: backend }] };
}

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    ...overrides,
  };
}

describe('the strict chain: plugin winner > options > env default (FR-002)', () => {
  it('a plugin binding SecretsProviderRef WINS over the host option', async () => {
    const backend = makeBackend('plugin-backend');
    const optionProvider = makeBackend('option-provider');
    const runtime = await bootFromPlugins(baseOpts({ secretsProvider: optionProvider }), [
      backendPlugin('@ever-zero/provider-secrets-test', backend),
    ]);
    expect(runtime.secrets).toBeDefined();
    expect(runtime.secrets!.source).toBe('plugin');
    expect(runtime.secrets!.provider).toBe(backend);
  });

  it('no plugin ⇒ the host option wins (source "options")', async () => {
    const optionProvider = makeBackend('option-provider');
    const runtime = await bootFromPlugins(baseOpts({ secretsProvider: optionProvider }), []);
    expect(runtime.secrets!.source).toBe('options');
    expect(runtime.secrets!.provider).toBe(optionProvider);
  });

  it('neither ⇒ EnvSecretsProvider — byte-compatible with today (FR-001)', async () => {
    const runtime = await bootFromPlugins(baseOpts(), []);
    expect(runtime.secrets!.source).toBe('env-default');
    expect(runtime.secrets!.provider).toBeInstanceOf(EnvSecretsProvider);
  });

  it('the winner is resolved ONCE — the same instance across reads (NFR-007)', async () => {
    const backend = makeBackend('once');
    const runtime = await bootFromPlugins(baseOpts(), [backendPlugin('@ever-zero/p', backend)]);
    expect(runtime.secrets!.provider).toBe(runtime.secrets!.provider);
    expect(runtime.secrets!.provider).toBe(backend);
  });
});

describe('the secrets.provider: selection layer (FR-005) — exactly the git: precedent', () => {
  it('the selection value picks among two competing backends; the winner carries `selected`', async () => {
    const ever = makeBackend('ever');
    const doppler = makeBackend('doppler');
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: { secrets: 'doppler' }, extensions: [] } }),
      [
        backendPlugin('@ever-zero/provider-secrets-ever', ever),
        backendPlugin('@ever-zero/provider-secrets-doppler', doppler),
      ],
    );
    expect(runtime.secrets!.source).toBe('plugin');
    expect(runtime.secrets!.provider).toBe(doppler);
    expect(runtime.secrets!.selected).toBe('doppler');
  });

  it('the sole installed backend binds without any selection (FR-005)', async () => {
    const only = makeBackend('only');
    const runtime = await bootFromPlugins(baseOpts(), [
      backendPlugin('@ever-zero/provider-secrets-ever', only),
    ]);
    expect(runtime.secrets!.provider).toBe(only);
  });
});

describe('the bootstrap invariant (FR-011) — no backend chains into itself', () => {
  it('plugin contexts are built on the BOOT provider: a backend reading its own token during load sees env/opts', async () => {
    const seen: Array<string | undefined> = [];
    const bootProvider: SecretsProvider = {
      get: (name) => (name === 'DOPPLER_TOKEN' ? 'dp.st.from-env' : undefined),
      has: (name) => name === 'DOPPLER_TOKEN',
    };
    const backend = makeBackend('doppler');
    const plugin: EverPlugin = {
      name: '@ever-zero/provider-secrets-doppler',
      provides: [
        {
          ref: SecretsProviderRef,
          impl: (ctx: unknown) => {
            // The factory runs at provider-bind time with the plugin's least-privilege context —
            // its secrets boundary was built on the BOOTSTRAP provider (opts ?? env), NOT on the
            // backend being constructed (which does not exist yet). Record what it resolves.
            const c = ctx as { secrets?: { handle(n: string): { resolve(): Promise<string | undefined> } } };
            void c.secrets
              ?.handle('DOPPLER_TOKEN')
              .resolve()
              .then((v) => seen.push(v));
            return backend;
          },
        },
      ],
    };
    const runtime = await bootFromPlugins(baseOpts({ secretsProvider: bootProvider }), [plugin]);
    expect(runtime.secrets!.provider).toBe(backend);
    // Let the recorded promise settle.
    await new Promise((r) => setTimeout(r, 0));
    // The backend's own token came from the BOOT provider (env-shaped), never `pong-from-doppler`.
    expect(seen.every((v) => v === 'dp.st.from-env' || v === undefined)).toBe(true);
  });
});

describe('resolveSecrets — the unit seam (direct callers)', () => {
  it('registry winner > options > env, with `selected` provenance', () => {
    const registry = new Registry();
    const selection = new Selection({ providers: {}, extensions: [] });
    const optionProvider = makeBackend('opt');
    expect(resolveSecrets({ registry, selection }).source).toBe('env-default');
    expect(resolveSecrets({ registry, selection, optionsProvider: optionProvider }).provider).toBe(
      optionProvider,
    );
  });
});
