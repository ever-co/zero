/**
 * @ever-zero/kernel — resolve-once-at-boot of the ACTIVE SERVER-SANDBOX seam (054, T007;
 * FR-001/FR-002/FR-005, NFR-003/NFR-008; contract sandbox-provider-seam I2/I3/I5/I12).
 *
 * REAL boots via `bootFromPlugins` (no kernel mocks):
 *   - a plugin binding `SandboxProviderRef` WINS (`ResolvedRuntime.sandbox.source === 'plugin'`);
 *   - no plugin ⇒ `KernelOptions.sandboxProvider` (source `'options'` — the placement chain rung);
 *   - neither ⇒ `createDefaultSandboxProvider()` — byte-compatible with today's LOCKED OSS
 *     `node:vm` default (source `'node-vm-default'`, FR-001, NFR-003);
 *   - the winner is resolved ONCE (the same instance across reads, NFR-008);
 *   - a `sandbox:` selection picks among competitors exactly like `git:` (FR-005);
 *   - the heal loop's cleared-artifact accessor is THREADED into the winning provider (I12): the
 *     `node:vm` floor actually EXECUTES the cleared artifact (not a `() => ''` no-op), and a
 *     plugin winner exposing the structural `withClearedJs` seam receives it.
 */

import { describe, it, expect } from 'vitest';
import { SandboxProviderRef } from '@ever-zero/plugin';
import type { GatePass, SandboxProvider, ServerSandbox } from '@ever-zero/core';
import {
  bootFromPlugins,
  resolveSandbox,
  Registry,
  Selection,
  type EverPlugin,
  type KernelOptions,
} from '../src/index.js';

// A GatePass is normally minted only by the gate; these seam tests synthesize a minimal one.
const PASS = { ok: true, manifest: { generatedAt: '1970-01-01T00:00:00.000Z', deps: [] } } as unknown as GatePass;

function makeProvider(backend: string): SandboxProvider & { label: string } {
  const sandbox: ServerSandbox = {
    backend,
    async run() {
      return { ok: true, terminated: false };
    },
  };
  return { label: backend, backend, create: () => sandbox };
}

function backendPlugin(name: string, provider: SandboxProvider): EverPlugin {
  return { name, provides: [{ ref: SandboxProviderRef, impl: provider }] };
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

describe('the strict chain: plugin winner > options > node:vm floor (FR-002)', () => {
  it('a plugin binding SandboxProviderRef WINS over the host option', async () => {
    const plugin = makeProvider('agentos');
    const option = makeProvider('quickjs-wasm');
    const runtime = await bootFromPlugins(baseOpts({ sandboxProvider: option }), [
      backendPlugin('@ever-zero/plugin-sandbox-agentos', plugin),
    ]);
    expect(runtime.sandbox).toBeDefined();
    expect(runtime.sandbox!.source).toBe('plugin');
    expect(runtime.sandbox!.provider).toBe(plugin);
  });

  it('no plugin ⇒ the host option wins (source "options")', async () => {
    const option = makeProvider('quickjs-wasm');
    const runtime = await bootFromPlugins(baseOpts({ sandboxProvider: option }), []);
    expect(runtime.sandbox!.source).toBe('options');
    expect(runtime.sandbox!.provider).toBe(option);
  });

  it('neither ⇒ the LOCKED OSS node:vm floor — byte-compatible with today (FR-001, NFR-003)', async () => {
    const runtime = await bootFromPlugins(baseOpts(), []);
    expect(runtime.sandbox!.source).toBe('node-vm-default');
    expect(runtime.sandbox!.provider.backend).toBe('node:vm');
    const sandbox = runtime.sandbox!.provider.create();
    expect(sandbox.backend).toBe('node:vm');
    // The default (empty-program) run stays the prior behavior — a real bounded run, ok.
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 500 })).resolves.toEqual({
      ok: true,
      terminated: false,
    });
  });

  it('the winner is resolved ONCE — the same instance across reads (NFR-008)', async () => {
    const provider = makeProvider('agentos');
    const runtime = await bootFromPlugins(baseOpts(), [backendPlugin('@ever-zero/p', provider)]);
    expect(runtime.sandbox!.provider).toBe(runtime.sandbox!.provider);
    expect(runtime.sandbox!.provider).toBe(provider);
  });
});

describe('the sandbox: selection layer (FR-005) — exactly the git:/secrets.provider: precedent', () => {
  it('the selection value picks among two competing backends; the winner carries `selected`', async () => {
    const agentos = makeProvider('agentos');
    const other = makeProvider('quickjs-wasm');
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: { sandbox: 'agentos' }, extensions: [] } }),
      [
        backendPlugin('@ever-zero/plugin-sandbox-quickjs', other),
        backendPlugin('@ever-zero/plugin-sandbox-agentos', agentos),
      ],
    );
    expect(runtime.sandbox!.source).toBe('plugin');
    expect(runtime.sandbox!.provider).toBe(agentos);
    expect(runtime.sandbox!.selected).toBe('agentos');
  });

  it('the sole installed backend binds without any selection (FR-005)', async () => {
    const only = makeProvider('agentos');
    const runtime = await bootFromPlugins(baseOpts(), [
      backendPlugin('@ever-zero/plugin-sandbox-agentos', only),
    ]);
    expect(runtime.sandbox!.provider).toBe(only);
  });
});

describe('the cleared-artifact accessor is threaded, not a no-op floor (I12 — the P2 fix)', () => {
  it('the node:vm floor EXECUTES the cleared artifact: an over-cap export is terminated', async () => {
    // The cleared artifact exports 64 bytes; the honored maxOutputBytes cap is 8. If the accessor
    // were dropped, the floor would run `() => ''` and the cap could never trip — so a
    // `terminated` result PROVES the cleared JS actually executed inside the bounded vm.
    const runtime = await bootFromPlugins(
      baseOpts({ sandboxClearedJs: () => 'module.exports = "x".repeat(64);' }),
      [],
    );
    const sandbox = runtime.sandbox!.provider.create({ maxOutputBytes: 8 });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 500 })).resolves.toEqual({
      ok: false,
      terminated: true,
    });
  });

  it('a plugin winner exposing the structural withClearedJs seam receives the accessor', async () => {
    const received: unknown[] = [];
    const inner = makeProvider('agentos');
    const threadable: SandboxProvider = {
      backend: 'agentos',
      create: inner.create,
      // The OPTIONAL structural threading seam (the AgentOS provider implements it over codeFor).
      withClearedJs(clearedJs: (cleared: GatePass) => string): SandboxProvider {
        received.push(clearedJs);
        return inner;
      },
    } as SandboxProvider;
    const clearedJs = (): string => 'module.exports = 1;';
    const runtime = await bootFromPlugins(baseOpts({ sandboxClearedJs: clearedJs }), [
      backendPlugin('@ever-zero/plugin-sandbox-agentos', threadable),
    ]);
    expect(received).toEqual([clearedJs]);
    expect(runtime.sandbox!.provider).toBe(inner);
  });
});

describe('resolveSandbox — the unit seam (direct callers)', () => {
  it('registry winner > options > node:vm floor, with provenance', () => {
    const registry = new Registry();
    const selection = new Selection({ providers: {}, extensions: [] });
    const option = makeProvider('quickjs-wasm');
    expect(resolveSandbox({ registry, selection }).source).toBe('node-vm-default');
    expect(resolveSandbox({ registry, selection }).provider.backend).toBe('node:vm');
    expect(resolveSandbox({ registry, selection, optionsProvider: option }).provider).toBe(option);
  });
});
